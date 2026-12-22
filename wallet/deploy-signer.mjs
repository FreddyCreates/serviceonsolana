import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from '@solana/web3.js';
import { privateDir, createOnce, readPrivate, validateIdentity } from './vault.mjs';
import { networks, validateRpcUrl, verifyNetwork, classify } from './network.mjs';
import { base58 } from '../runtime/contract.mjs';
import { appendAuditEntry } from './audit-log.mjs';
import {
  evaluateOwnerPolicy,
  requireConfirmation,
  requireMainnetGuard,
  validateOperationId,
  isValidPubkey,
} from './deploy-policy.mjs';
import { authorizeAgentSpend, recordAgentSpend } from './agent-budget.mjs';
import { buildLaunchReceipt, writeLaunchReceipt } from './launch-receipt.mjs';
import {
  BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
  DEFAULT_WRITE_CHUNK_SIZE,
  SIZE_OF_PROGRAM,
  sizeOfBuffer,
  programDataAddress,
  validateElf,
  initializeBufferIx,
  writeBufferIx,
  deployWithMaxDataLenIx,
  upgradeIx,
  setAuthorityIx,
  closeIx,
  estimateDeployCost,
} from './bpf-loader.mjs';

function deployJournalDir(vaultRoot) {
  return privateDir(join(vaultRoot, 'deploys'));
}

export function deployJournalPath(vaultRoot, network, id, operationId) {
  validateIdentity(network, id);
  validateOperationId(operationId);
  return join(deployJournalDir(vaultRoot), `${network}--${id}--${operationId}.json`);
}

function makeConnection(network, rpcOverride) {
  const rpc = validateRpcUrl(rpcOverride || networks[network].rpc, network);
  return new Connection(rpc, 'confirmed');
}

async function withVaultSigner(vault, { network, id, pass, backup, expectedAddress }, fn) {
  let seed;
  let keypair;
  try {
    seed = vault.verifiedSeed(network, id, pass, backup);
    keypair = Keypair.fromSeed(seed);
    if (keypair.publicKey.toBase58() !== expectedAddress) {
      throw new Error('Vault signer public key mismatch');
    }
    return await fn(keypair);
  } finally {
    seed?.fill(0);
    keypair?.secretKey.fill(0);
    pass?.fill(0);
  }
}

async function confirmTransactionFinal(conn, signature, lastValidBlockHeight, commitment = 'confirmed') {
  const start = Date.now();
  const timeoutMs = 120000;
  while (Date.now() - start < timeoutMs) {
    const res = await conn.getSignatureStatuses([signature], { searchTransactionHistory: true });
    const status = res.value[0];
    if (status) {
      if (status.err) {
        throw new Error(`Transaction ${signature} failed on-chain: ${JSON.stringify(status.err)}`);
      }
      if (
        status.confirmationStatus === 'finalized' ||
        (commitment === 'confirmed' && status.confirmationStatus === 'confirmed')
      ) {
        return status;
      }
    }
    const height = await conn.getBlockHeight(commitment);
    if (height > lastValidBlockHeight) {
      throw new Error(`Transaction ${signature} expired before confirmation`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for transaction ${signature}`);
}

async function writeElfToBuffer(conn, payerKeypair, elfBuf, {
  chunkSize = DEFAULT_WRITE_CHUNK_SIZE,
  concurrency = 16,
  commitment = 'confirmed',
  bufferKeypair = Keypair.generate(),
} = {}) {
  const bufferSpace = sizeOfBuffer(elfBuf.length);
  const bufferRent = await conn.getMinimumBalanceForRentExemption(bufferSpace);

  const latest = await conn.getLatestBlockhash(commitment);
  const initTx = new Transaction({
    feePayer: payerKeypair.publicKey,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  })
    .add(
      SystemProgram.createAccount({
        fromPubkey: payerKeypair.publicKey,
        newAccountPubkey: bufferKeypair.publicKey,
        lamports: bufferRent,
        space: bufferSpace,
        programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
      })
    )
    .add(initializeBufferIx(bufferKeypair.publicKey, payerKeypair.publicKey));
  initTx.sign(payerKeypair, bufferKeypair);

  const initSig = await conn.sendRawTransaction(initTx.serialize(), {
    skipPreflight: false,
    preflightCommitment: commitment,
    maxRetries: 3,
  });
  await confirmTransactionFinal(conn, initSig, latest.lastValidBlockHeight, commitment);

  const chunks = [];
  for (let offset = 0; offset < elfBuf.length; offset += chunkSize) {
    chunks.push({ offset, data: elfBuf.subarray(offset, Math.min(offset + chunkSize, elfBuf.length)) });
  }

  let writeFirstSig = null;
  let writeLastSig = null;
  let blockhashInfo = await conn.getLatestBlockhash(commitment);
  let blockhashFetchedAt = Date.now();

  for (let i = 0; i < chunks.length; i += concurrency) {
    if (Date.now() - blockhashFetchedAt > 20000) {
      blockhashInfo = await conn.getLatestBlockhash(commitment);
      blockhashFetchedAt = Date.now();
    }
    const batch = chunks.slice(i, i + concurrency);
    const sent = await Promise.all(
      batch.map(async ({ offset, data }) => {
        const tx = new Transaction({
          feePayer: payerKeypair.publicKey,
          blockhash: blockhashInfo.blockhash,
          lastValidBlockHeight: blockhashInfo.lastValidBlockHeight,
        }).add(writeBufferIx(bufferKeypair.publicKey, payerKeypair.publicKey, offset, data));
        tx.sign(payerKeypair);
        const sig = await conn.sendRawTransaction(tx.serialize(), {
          skipPreflight: false,
          preflightCommitment: commitment,
          maxRetries: 3,
        });
        return sig;
      })
    );
    if (!writeFirstSig && sent.length > 0) writeFirstSig = sent[0];
    if (sent.length > 0) writeLastSig = sent[sent.length - 1];
    await Promise.all(
      sent.map((sig) =>
        confirmTransactionFinal(conn, sig, blockhashInfo.lastValidBlockHeight, commitment)
      )
    );
  }

  const bufferAddress = bufferKeypair.publicKey.toBase58();
  bufferKeypair.secretKey.fill(0);

  return {
    bufferAddress,
    bufferPubkey: new PublicKey(bufferAddress),
    bufferRentLamports: BigInt(bufferRent),
    initSig,
    writeTxsCount: chunks.length,
    writeFirstSig,
    writeLastSig,
  };
}

export async function reconcileDeployOperation({
  vault,
  network,
  id,
  operationId,
  rpc,
  expectedGenesis,
}) {
  const wallet = vault.get(network, id);
  const path = deployJournalPath(vault.root, network, id, operationId);
  const record = readPrivate(path);
  if (record.network !== network || record.wallet !== wallet.address) {
    throw new Error('Journal wallet/network mismatch');
  }
  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis: expectedGenesis || record.genesisHash });
  const status = (await conn.getSignatureStatuses([record.signature], { searchTransactionHistory: true })).value[0];
  const finalizedHeight = await conn.getBlockHeight('finalized');
  return {
    operationId,
    network,
    genesisHash,
    action: record.action,
    wallet: wallet.address,
    programId: record.programId ?? null,
    bufferAddress: record.bufferAddress ?? null,
    signature: record.signature,
    state: classify(status, finalizedHeight, record.lastValidBlockHeight),
    slot: status?.slot ?? null,
    confirmationStatus: status?.confirmationStatus ?? null,
    err: status?.err ?? null,
  };
}

export async function estimateProgramDeploy({
  network,
  soPath,
  maxDataLen,
  mode = 'deploy',
  rpc,
  expectedGenesis,
}) {
  const elf = validateElf(readFileSync(soPath));
  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis });
  const cost = await estimateDeployCost(conn, {
    elfBytes: elf.length,
    maxDataLen,
    mode,
  });
  return {
    network,
    genesisHash,
    soPath,
    elfSha256: elf.sha256,
    ...cost,
  };
}

function authorizeAndAudit({
  vaultRoot,
  walletAddress,
  policy,
  budgetId,
  intent,
  now,
  env,
  confirmEnvKey,
  confirmExpected,
  confirmLabel,
}) {
  try {
    requireMainnetGuard({
      network: intent.network,
      operationId: intent.operationId,
      wallet: walletAddress,
      policy,
      env,
    });
    requireConfirmation({
      env,
      envKey: confirmEnvKey,
      expected: confirmExpected,
      label: confirmLabel,
    });
    const policyDecision = evaluateOwnerPolicy(policy, intent, { wallet: walletAddress, now });
    let budgetDecision = null;
    if (budgetId) {
      budgetDecision = authorizeAgentSpend(vaultRoot, budgetId, intent, { wallet: walletAddress, now });
    }
    appendAuditEntry(vaultRoot, {
      event: 'operation-authorized',
      operationId: intent.operationId,
      network: intent.network,
      wallet: walletAddress,
      action: intent.action,
      programId: intent.programId ?? null,
      bufferAddress: intent.bufferAddress ?? null,
      lamports: String(intent.lamports ?? '0'),
      policyId: policyDecision.policyId,
      budgetId: budgetDecision?.budgetId ?? null,
    });
    return { policyDecision, budgetDecision };
  } catch (err) {
    appendAuditEntry(vaultRoot, {
      event: 'operation-denied',
      operationId: intent.operationId,
      network: intent.network,
      wallet: walletAddress,
      action: intent.action,
      programId: intent.programId ?? null,
      reason: String(err.message).slice(0, 240),
    });
    throw err;
  }
}

export async function deployProgram({
  vault,
  network,
  id,
  operationId,
  soPath,
  maxDataLen,
  programKeypair = null,
  policy,
  budgetId = null,
  backup,
  pass,
  rpc,
  expectedGenesis,
  receiptPath = null,
  commitment = 'confirmed',
  env = process.env,
}) {
  validateIdentity(network, id);
  validateOperationId(operationId);
  const wallet = vault.get(network, id);
  const jPath = deployJournalPath(vault.root, network, id, operationId);
  try {
    const existing = readPrivate(jPath);
    if (existing) {
      pass?.fill(0);
      return await reconcileDeployOperation({ vault, network, id, operationId, rpc, expectedGenesis });
    }
  } catch (e) {
    if (e.code !== 'ENOENT') {
      pass?.fill(0);
      throw e;
    }
  }

  const elf = validateElf(readFileSync(soPath));
  const effectiveMaxLen = maxDataLen ?? elf.length;
  if (!Number.isSafeInteger(effectiveMaxLen) || effectiveMaxLen < elf.length) {
    pass?.fill(0);
    throw new Error('maxDataLen must be an integer >= program size');
  }

  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis });
  const estimate = await estimateDeployCost(conn, {
    elfBytes: elf.length,
    maxDataLen: effectiveMaxLen,
    mode: 'deploy',
  });

  const targetProgramKeypair = programKeypair || Keypair.generate();
  const targetProgramId = targetProgramKeypair.publicKey.toBase58();
  const progDataPubkey = programDataAddress(targetProgramKeypair.publicKey);

  const intent = {
    operationId,
    network,
    action: 'deploy',
    programId: programKeypair ? targetProgramId : undefined,
    lamports: BigInt(estimate.peakRequiredLamports),
  };

  try {
    const { policyDecision } = authorizeAndAudit({
      vaultRoot: vault.root,
      walletAddress: wallet.address,
      policy,
      budgetId,
      intent,
      env,
      confirmEnvKey: 'SERVICES_CONFIRM_DEPLOY',
      confirmExpected: `${network}:deploy:${elf.sha256}`,
      confirmLabel: 'program deploy',
    });

    const balanceBefore = BigInt(await conn.getBalance(new PublicKey(wallet.address), commitment));
    if (balanceBefore < BigInt(estimate.peakRequiredLamports)) {
      throw new Error(
        `Insufficient balance: have ${balanceBefore} lamports, need at least ${estimate.peakRequiredLamports} lamports`
      );
    }

    return await withVaultSigner(
      vault,
      { network, id, pass, backup, expectedAddress: wallet.address },
      async (payerKeypair) => {
        const bufRes = await writeElfToBuffer(conn, payerKeypair, elf.buf, { commitment });
        const programRent = await conn.getMinimumBalanceForRentExemption(SIZE_OF_PROGRAM);
        const latest = await conn.getLatestBlockhash(commitment);
        const deployTx = new Transaction({
          feePayer: payerKeypair.publicKey,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        })
          .add(
            SystemProgram.createAccount({
              fromPubkey: payerKeypair.publicKey,
              newAccountPubkey: targetProgramKeypair.publicKey,
              lamports: programRent,
              space: SIZE_OF_PROGRAM,
              programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
            })
          )
          .add(
            deployWithMaxDataLenIx({
              payer: payerKeypair.publicKey,
              programData: progDataPubkey,
              programId: targetProgramKeypair.publicKey,
              buffer: bufRes.bufferPubkey,
              authority: payerKeypair.publicKey,
              maxDataLen: effectiveMaxLen,
            })
          );
        deployTx.sign(payerKeypair, targetProgramKeypair);

        const signature = base58(deployTx.signature);
        const raw = deployTx.serialize();

        // Journal before broadcast
        const journalRecord = {
          schema: 'coffer/deploy-journal/v1',
          operationId,
          network,
          genesisHash,
          action: 'deploy',
          wallet: wallet.address,
          programId: targetProgramId,
          programDataAddress: progDataPubkey.toBase58(),
          bufferAddress: bufRes.bufferAddress,
          elfSha256: elf.sha256,
          elfBytes: elf.length,
          maxDataLen: effectiveMaxLen,
          signature,
          initBufferSignature: bufRes.initSig,
          writeTxsCount: bufRes.writeTxsCount,
          lastValidBlockHeight: latest.lastValidBlockHeight,
          policyId: policyDecision.policyId,
          budgetId,
        };
        createOnce(jPath, journalRecord);

        const sent = await conn.sendRawTransaction(raw, {
          skipPreflight: false,
          preflightCommitment: commitment,
          maxRetries: 3,
        });
        if (sent !== signature) throw new Error('RPC signature mismatch');
        const status = await confirmTransactionFinal(conn, signature, latest.lastValidBlockHeight, commitment);

        const balanceAfter = BigInt(await conn.getBalance(payerKeypair.publicKey, commitment));
        const netCostLamports = balanceBefore >= balanceAfter ? balanceBefore - balanceAfter : 0n;

        if (budgetId) {
          recordAgentSpend(vault.root, budgetId, {
            operationId,
            action: 'deploy',
            lamports: netCostLamports,
            signature,
          });
        }

        appendAuditEntry(vault.root, {
          event: 'deploy-confirmed',
          operationId,
          network,
          genesisHash,
          wallet: wallet.address,
          programId: targetProgramId,
          programDataAddress: progDataPubkey.toBase58(),
          signature,
          slot: status.slot,
          netCostLamports: netCostLamports.toString(),
          policyId: policyDecision.policyId,
          budgetId,
        });

        const receipt = buildLaunchReceipt({
          operationId,
          network,
          genesisHash,
          action: 'deploy',
          wallet: wallet.address,
          programId: targetProgramId,
          programDataAddress: progDataPubkey.toBase58(),
          bufferAddress: bufRes.bufferAddress,
          upgradeAuthority: wallet.address,
          elfSha256: elf.sha256,
          elfBytes: elf.length,
          maxDataLen: effectiveMaxLen,
          signature,
          signatures: {
            initBuffer: bufRes.initSig,
            writeTxsCount: bufRes.writeTxsCount,
            writeFirst: bufRes.writeFirstSig,
            writeLast: bufRes.writeLastSig,
            final: signature,
          },
          slot: status.slot,
          confirmationStatus: status.confirmationStatus,
          costs: {
            balanceBeforeLamports: balanceBefore.toString(),
            balanceAfterLamports: balanceAfter.toString(),
            netCostLamports: netCostLamports.toString(),
            programRentLamports: estimate.programRentLamports,
            programDataRentLamports: estimate.programDataRentLamports,
          },
          policyId: policyDecision.policyId,
          budgetId,
        });

        if (receiptPath) {
          writeLaunchReceipt(receiptPath, receipt);
        }
        return receipt;
      }
    );
  } finally {
    if (!programKeypair) targetProgramKeypair.secretKey.fill(0);
    pass?.fill(0);
  }
}

export async function upgradeProgram({
  vault,
  network,
  id,
  operationId,
  programId,
  soPath,
  policy,
  budgetId = null,
  backup,
  pass,
  rpc,
  expectedGenesis,
  receiptPath = null,
  commitment = 'confirmed',
  env = process.env,
}) {
  validateIdentity(network, id);
  validateOperationId(operationId);
  if (!isValidPubkey(programId)) {
    pass?.fill(0);
    throw new Error('Invalid programId');
  }
  const wallet = vault.get(network, id);
  const jPath = deployJournalPath(vault.root, network, id, operationId);
  try {
    const existing = readPrivate(jPath);
    if (existing) {
      pass?.fill(0);
      return await reconcileDeployOperation({ vault, network, id, operationId, rpc, expectedGenesis });
    }
  } catch (e) {
    if (e.code !== 'ENOENT') {
      pass?.fill(0);
      throw e;
    }
  }

  const elf = validateElf(readFileSync(soPath));
  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis });
  const estimate = await estimateDeployCost(conn, {
    elfBytes: elf.length,
    mode: 'upgrade',
  });

  const programPubkey = new PublicKey(programId);
  const progDataPubkey = programDataAddress(programPubkey);

  const intent = {
    operationId,
    network,
    action: 'upgrade',
    programId,
    lamports: BigInt(estimate.peakRequiredLamports),
  };

  try {
    const { policyDecision } = authorizeAndAudit({
      vaultRoot: vault.root,
      walletAddress: wallet.address,
      policy,
      budgetId,
      intent,
      env,
      confirmEnvKey: 'SERVICES_CONFIRM_DEPLOY',
      confirmExpected: `${network}:upgrade:${programId}:${elf.sha256}`,
      confirmLabel: 'program upgrade',
    });

    const balanceBefore = BigInt(await conn.getBalance(new PublicKey(wallet.address), commitment));
    if (balanceBefore < BigInt(estimate.peakRequiredLamports)) {
      throw new Error(
        `Insufficient balance for upgrade buffer: have ${balanceBefore}, need ${estimate.peakRequiredLamports}`
      );
    }

    return await withVaultSigner(
      vault,
      { network, id, pass, backup, expectedAddress: wallet.address },
      async (payerKeypair) => {
        const bufRes = await writeElfToBuffer(conn, payerKeypair, elf.buf, { commitment });
        const latest = await conn.getLatestBlockhash(commitment);
        const tx = new Transaction({
          feePayer: payerKeypair.publicKey,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        }).add(
          upgradeIx({
            programData: progDataPubkey,
            programId: programPubkey,
            buffer: bufRes.bufferPubkey,
            spill: payerKeypair.publicKey,
            authority: payerKeypair.publicKey,
          })
        );
        tx.sign(payerKeypair);

        const signature = base58(tx.signature);
        const raw = tx.serialize();

        createOnce(jPath, {
          schema: 'coffer/deploy-journal/v1',
          operationId,
          network,
          genesisHash,
          action: 'upgrade',
          wallet: wallet.address,
          programId,
          programDataAddress: progDataPubkey.toBase58(),
          bufferAddress: bufRes.bufferAddress,
          elfSha256: elf.sha256,
          elfBytes: elf.length,
          signature,
          initBufferSignature: bufRes.initSig,
          writeTxsCount: bufRes.writeTxsCount,
          lastValidBlockHeight: latest.lastValidBlockHeight,
          policyId: policyDecision.policyId,
          budgetId,
        });

        const sent = await conn.sendRawTransaction(raw, {
          skipPreflight: false,
          preflightCommitment: commitment,
          maxRetries: 3,
        });
        if (sent !== signature) throw new Error('RPC signature mismatch');
        const status = await confirmTransactionFinal(conn, signature, latest.lastValidBlockHeight, commitment);

        const balanceAfter = BigInt(await conn.getBalance(payerKeypair.publicKey, commitment));
        const netCostLamports = balanceBefore >= balanceAfter ? balanceBefore - balanceAfter : 0n;

        if (budgetId) {
          recordAgentSpend(vault.root, budgetId, {
            operationId,
            action: 'upgrade',
            lamports: netCostLamports,
            signature,
          });
        }

        appendAuditEntry(vault.root, {
          event: 'upgrade-confirmed',
          operationId,
          network,
          genesisHash,
          wallet: wallet.address,
          programId,
          signature,
          slot: status.slot,
          netCostLamports: netCostLamports.toString(),
          policyId: policyDecision.policyId,
          budgetId,
        });

        const receipt = buildLaunchReceipt({
          operationId,
          network,
          genesisHash,
          action: 'upgrade',
          wallet: wallet.address,
          programId,
          programDataAddress: progDataPubkey.toBase58(),
          bufferAddress: bufRes.bufferAddress,
          upgradeAuthority: wallet.address,
          elfSha256: elf.sha256,
          elfBytes: elf.length,
          signature,
          signatures: {
            initBuffer: bufRes.initSig,
            writeTxsCount: bufRes.writeTxsCount,
            writeFirst: bufRes.writeFirstSig,
            writeLast: bufRes.writeLastSig,
            final: signature,
          },
          slot: status.slot,
          confirmationStatus: status.confirmationStatus,
          costs: {
            balanceBeforeLamports: balanceBefore.toString(),
            balanceAfterLamports: balanceAfter.toString(),
            netCostLamports: netCostLamports.toString(),
          },
          policyId: policyDecision.policyId,
          budgetId,
        });

        if (receiptPath) writeLaunchReceipt(receiptPath, receipt);
        return receipt;
      }
    );
  } finally {
    pass?.fill(0);
  }
}

export async function setUpgradeAuthority({
  vault,
  network,
  id,
  operationId,
  programId,
  newAuthority = null,
  policy,
  budgetId = null,
  backup,
  pass,
  rpc,
  expectedGenesis,
  receiptPath = null,
  commitment = 'confirmed',
  env = process.env,
}) {
  validateIdentity(network, id);
  validateOperationId(operationId);
  if (!isValidPubkey(programId)) {
    pass?.fill(0);
    throw new Error('Invalid programId');
  }
  if (newAuthority !== null && !isValidPubkey(newAuthority)) {
    pass?.fill(0);
    throw new Error('Invalid newAuthority pubkey');
  }
  const wallet = vault.get(network, id);
  const jPath = deployJournalPath(vault.root, network, id, operationId);
  try {
    const existing = readPrivate(jPath);
    if (existing) {
      pass?.fill(0);
      return await reconcileDeployOperation({ vault, network, id, operationId, rpc, expectedGenesis });
    }
  } catch (e) {
    if (e.code !== 'ENOENT') {
      pass?.fill(0);
      throw e;
    }
  }

  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis });
  const progDataPubkey = programDataAddress(new PublicKey(programId));
  const targetLabel = newAuthority ?? 'IMMUTABLE';

  try {
    const { policyDecision } = authorizeAndAudit({
      vaultRoot: vault.root,
      walletAddress: wallet.address,
      policy,
      budgetId,
      intent: {
        operationId,
        network,
        action: 'set-authority',
        programId,
        newAuthority,
        lamports: 10000n,
      },
      env,
      confirmEnvKey: 'SERVICES_CONFIRM_DEPLOY',
      confirmExpected: `${network}:set-authority:${programId}:${targetLabel}`,
      confirmLabel: 'set upgrade authority',
    });

    const balanceBefore = BigInt(await conn.getBalance(new PublicKey(wallet.address), commitment));

    return await withVaultSigner(
      vault,
      { network, id, pass, backup, expectedAddress: wallet.address },
      async (payerKeypair) => {
        const latest = await conn.getLatestBlockhash(commitment);
        const tx = new Transaction({
          feePayer: payerKeypair.publicKey,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        }).add(
          setAuthorityIx({
            account: progDataPubkey,
            currentAuthority: payerKeypair.publicKey,
            newAuthority: newAuthority ? new PublicKey(newAuthority) : null,
          })
        );
        tx.sign(payerKeypair);

        const signature = base58(tx.signature);
        const raw = tx.serialize();

        createOnce(jPath, {
          schema: 'coffer/deploy-journal/v1',
          operationId,
          network,
          genesisHash,
          action: 'set-authority',
          wallet: wallet.address,
          programId,
          programDataAddress: progDataPubkey.toBase58(),
          newAuthority,
          signature,
          lastValidBlockHeight: latest.lastValidBlockHeight,
          policyId: policyDecision.policyId,
          budgetId,
        });

        const sent = await conn.sendRawTransaction(raw, {
          skipPreflight: false,
          preflightCommitment: commitment,
          maxRetries: 3,
        });
        if (sent !== signature) throw new Error('RPC signature mismatch');
        const status = await confirmTransactionFinal(conn, signature, latest.lastValidBlockHeight, commitment);

        const balanceAfter = BigInt(await conn.getBalance(payerKeypair.publicKey, commitment));
        const netCostLamports = balanceBefore >= balanceAfter ? balanceBefore - balanceAfter : 0n;

        if (budgetId) {
          recordAgentSpend(vault.root, budgetId, {
            operationId,
            action: 'set-authority',
            lamports: netCostLamports,
            signature,
          });
        }

        appendAuditEntry(vault.root, {
          event: 'authority-updated',
          operationId,
          network,
          genesisHash,
          wallet: wallet.address,
          programId,
          newAuthority,
          signature,
          slot: status.slot,
          policyId: policyDecision.policyId,
          budgetId,
        });

        const receipt = buildLaunchReceipt({
          operationId,
          network,
          genesisHash,
          action: 'set-authority',
          wallet: wallet.address,
          programId,
          programDataAddress: progDataPubkey.toBase58(),
          upgradeAuthority: newAuthority,
          signature,
          slot: status.slot,
          confirmationStatus: status.confirmationStatus,
          costs: {
            balanceBeforeLamports: balanceBefore.toString(),
            balanceAfterLamports: balanceAfter.toString(),
            netCostLamports: netCostLamports.toString(),
          },
          policyId: policyDecision.policyId,
          budgetId,
        });

        if (receiptPath) writeLaunchReceipt(receiptPath, receipt);
        return receipt;
      }
    );
  } finally {
    pass?.fill(0);
  }
}

export async function createBuffer({
  vault,
  network,
  id,
  soPath,
  backup,
  pass,
  rpc,
  expectedGenesis,
  commitment = 'confirmed',
}) {
  validateIdentity(network, id);
  const wallet = vault.get(network, id);
  const elf = validateElf(readFileSync(soPath));
  const conn = makeConnection(network, rpc);
  await verifyNetwork(conn, network, { expectedGenesis });
  return await withVaultSigner(
    vault,
    { network, id, pass, backup, expectedAddress: wallet.address },
    async (payerKeypair) => {
      const bufRes = await writeElfToBuffer(conn, payerKeypair, elf.buf, { commitment });
      return {
        bufferAddress: bufRes.bufferAddress,
        bufferRentLamports: bufRes.bufferRentLamports.toString(),
        initSig: bufRes.initSig,
        writeTxsCount: bufRes.writeTxsCount,
      };
    }
  );
}

export async function closeBuffer({
  vault,
  network,
  id,
  operationId,
  bufferAddress,
  recipient = null,
  policy,
  budgetId = null,
  backup,
  pass,
  rpc,
  expectedGenesis,
  receiptPath = null,
  commitment = 'confirmed',
  env = process.env,
}) {
  validateIdentity(network, id);
  validateOperationId(operationId);
  if (!isValidPubkey(bufferAddress)) {
    pass?.fill(0);
    throw new Error('Invalid bufferAddress');
  }
  const wallet = vault.get(network, id);
  const targetRecipient = recipient || wallet.address;
  if (!isValidPubkey(targetRecipient)) {
    pass?.fill(0);
    throw new Error('Invalid recipient address');
  }

  const jPath = deployJournalPath(vault.root, network, id, operationId);
  try {
    const existing = readPrivate(jPath);
    if (existing) {
      pass?.fill(0);
      return await reconcileDeployOperation({ vault, network, id, operationId, rpc, expectedGenesis });
    }
  } catch (e) {
    if (e.code !== 'ENOENT') {
      pass?.fill(0);
      throw e;
    }
  }

  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis });

  try {
    const { policyDecision } = authorizeAndAudit({
      vaultRoot: vault.root,
      walletAddress: wallet.address,
      policy,
      budgetId,
      intent: {
        operationId,
        network,
        action: 'close-buffer',
        bufferAddress,
        lamports: 10000n,
      },
      env,
      confirmEnvKey: 'SERVICES_CONFIRM_DEPLOY',
      confirmExpected: `${network}:close-buffer:${bufferAddress}`,
      confirmLabel: 'close buffer',
    });

    const balanceBefore = BigInt(await conn.getBalance(new PublicKey(wallet.address), commitment));

    return await withVaultSigner(
      vault,
      { network, id, pass, backup, expectedAddress: wallet.address },
      async (payerKeypair) => {
        const latest = await conn.getLatestBlockhash(commitment);
        const tx = new Transaction({
          feePayer: payerKeypair.publicKey,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        }).add(
          closeIx({
            closeAccount: new PublicKey(bufferAddress),
            recipient: new PublicKey(targetRecipient),
            authority: payerKeypair.publicKey,
          })
        );
        tx.sign(payerKeypair);

        const signature = base58(tx.signature);
        const raw = tx.serialize();

        createOnce(jPath, {
          schema: 'coffer/deploy-journal/v1',
          operationId,
          network,
          genesisHash,
          action: 'close-buffer',
          wallet: wallet.address,
          bufferAddress,
          recipient: targetRecipient,
          signature,
          lastValidBlockHeight: latest.lastValidBlockHeight,
          policyId: policyDecision.policyId,
          budgetId,
        });

        const sent = await conn.sendRawTransaction(raw, {
          skipPreflight: false,
          preflightCommitment: commitment,
          maxRetries: 3,
        });
        if (sent !== signature) throw new Error('RPC signature mismatch');
        const status = await confirmTransactionFinal(conn, signature, latest.lastValidBlockHeight, commitment);

        const balanceAfter = BigInt(await conn.getBalance(payerKeypair.publicKey, commitment));
        const reclaimedLamports = balanceAfter > balanceBefore ? balanceAfter - balanceBefore : 0n;

        if (budgetId) {
          recordAgentSpend(vault.root, budgetId, {
            operationId,
            action: 'close-buffer',
            lamports: 0n,
            signature,
          });
        }

        appendAuditEntry(vault.root, {
          event: 'buffer-closed',
          operationId,
          network,
          genesisHash,
          wallet: wallet.address,
          bufferAddress,
          recipient: targetRecipient,
          reclaimedLamports: reclaimedLamports.toString(),
          signature,
          slot: status.slot,
          policyId: policyDecision.policyId,
          budgetId,
        });

        const receipt = buildLaunchReceipt({
          operationId,
          network,
          genesisHash,
          action: 'close-buffer',
          wallet: wallet.address,
          bufferAddress,
          recipient: targetRecipient,
          signature,
          slot: status.slot,
          confirmationStatus: status.confirmationStatus,
          costs: {
            balanceBeforeLamports: balanceBefore.toString(),
            balanceAfterLamports: balanceAfter.toString(),
            reclaimedLamports: reclaimedLamports.toString(),
          },
          policyId: policyDecision.policyId,
          budgetId,
        });

        if (receiptPath) writeLaunchReceipt(receiptPath, receipt);
        return receipt;
      }
    );
  } finally {
    pass?.fill(0);
  }
}
