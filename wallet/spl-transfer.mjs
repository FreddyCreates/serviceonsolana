import { join } from 'node:path';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getMint,
  getAccount,
} from '@solana/spl-token';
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
  parseNonNegativeBigInt,
} from './deploy-policy.mjs';
import { authorizeAgentSpend, recordAgentSpend } from './agent-budget.mjs';
import { buildLaunchReceipt, writeLaunchReceipt } from './launch-receipt.mjs';

function splJournalPath(vaultRoot, network, id, operationId) {
  validateIdentity(network, id);
  validateOperationId(operationId);
  return join(privateDir(join(vaultRoot, 'spl-transfers')), `${network}--${id}--${operationId}.json`);
}

function makeConnection(network, rpcOverride) {
  const rpc = validateRpcUrl(rpcOverride || networks[network].rpc, network);
  return new Connection(rpc, 'confirmed');
}

export async function reconcileSplTransfer({
  vault,
  network,
  id,
  operationId,
  rpc,
  expectedGenesis,
}) {
  const wallet = vault.get(network, id);
  const record = readPrivate(splJournalPath(vault.root, network, id, operationId));
  if (record.network !== network || record.wallet !== wallet.address) {
    throw new Error('SPL journal wallet/network mismatch');
  }
  const conn = makeConnection(network, rpc);
  const genesisHash = await verifyNetwork(conn, network, { expectedGenesis: expectedGenesis || record.genesisHash });
  const status = (await conn.getSignatureStatuses([record.signature], { searchTransactionHistory: true })).value[0];
  const finalizedHeight = await conn.getBlockHeight('finalized');
  return {
    operationId,
    network,
    genesisHash,
    action: 'spl-transfer',
    wallet: wallet.address,
    mint: record.mint,
    recipient: record.recipient,
    tokenAmount: record.tokenAmount,
    decimals: record.decimals,
    signature: record.signature,
    state: classify(status, finalizedHeight, record.lastValidBlockHeight),
    slot: status?.slot ?? null,
    confirmationStatus: status?.confirmationStatus ?? null,
    err: status?.err ?? null,
  };
}

export async function transferSplToken({
  vault,
  network,
  id,
  operationId,
  mint,
  recipient,
  amount,
  decimals,
  createDestinationAta = false,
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
  if (!isValidPubkey(mint)) {
    pass?.fill(0);
    throw new Error('Invalid SPL mint address');
  }
  if (!isValidPubkey(recipient)) {
    pass?.fill(0);
    throw new Error('Invalid recipient address');
  }
  const tokenAmount = parseNonNegativeBigInt(amount, 'amount');
  if (tokenAmount <= 0n) {
    pass?.fill(0);
    throw new Error('SPL transfer amount must be positive');
  }
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    pass?.fill(0);
    throw new Error('Invalid token decimals');
  }

  const wallet = vault.get(network, id);
  const ownerPubkey = new PublicKey(wallet.address);
  const recipientPubkey = new PublicKey(recipient);
  const mintPubkey = new PublicKey(mint);
  if (recipientPubkey.equals(ownerPubkey)) {
    pass?.fill(0);
    throw new Error('Refusing self-transfer');
  }

  const jPath = splJournalPath(vault.root, network, id, operationId);
  try {
    const existing = readPrivate(jPath);
    if (existing) {
      pass?.fill(0);
      return await reconcileSplTransfer({ vault, network, id, operationId, rpc, expectedGenesis });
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
    // Detect token program (Tokenkeg vs Token-2022) and verify on-chain decimals
    const mintAccountInfo = await conn.getAccountInfo(mintPubkey, commitment);
    if (!mintAccountInfo) throw new Error('Mint account not found on-chain');
    let tokenProgramId;
    if (mintAccountInfo.owner.equals(TOKEN_PROGRAM_ID)) {
      tokenProgramId = TOKEN_PROGRAM_ID;
    } else if (mintAccountInfo.owner.equals(TOKEN_2022_PROGRAM_ID)) {
      tokenProgramId = TOKEN_2022_PROGRAM_ID;
    } else {
      throw new Error('Mint account is not owned by SPL Token or Token-2022 program');
    }

    const mintInfo = await getMint(conn, mintPubkey, commitment, tokenProgramId);
    if (mintInfo.decimals !== decimals) {
      throw new Error(`Mint decimals mismatch: expected ${decimals}, on-chain is ${mintInfo.decimals}`);
    }

    const sourceAta = getAssociatedTokenAddressSync(mintPubkey, ownerPubkey, false, tokenProgramId);
    const destAta = getAssociatedTokenAddressSync(mintPubkey, recipientPubkey, true, tokenProgramId);

    const sourceAccount = await getAccount(conn, sourceAta, commitment, tokenProgramId);
    if (!sourceAccount.owner.equals(ownerPubkey) || !sourceAccount.mint.equals(mintPubkey)) {
      throw new Error('Source ATA ownership or mint mismatch');
    }
    if (sourceAccount.amount < tokenAmount) {
      throw new Error(`Insufficient SPL token balance: have ${sourceAccount.amount}, need ${tokenAmount}`);
    }

    const destAccountInfo = await conn.getAccountInfo(destAta, commitment);
    let ataRentLamports = 0n;
    if (!destAccountInfo) {
      if (!createDestinationAta) {
        throw new Error('Destination ATA does not exist (pass createDestinationAta=true to create)');
      }
      ataRentLamports = BigInt(await conn.getMinimumBalanceForRentExemption(165));
    } else {
      const destAccount = await getAccount(conn, destAta, commitment, tokenProgramId);
      if (!destAccount.mint.equals(mintPubkey)) {
        throw new Error('Destination ATA mint mismatch');
      }
    }

    const estimatedLamports = ataRentLamports + 10000n;
    const intent = {
      operationId,
      network,
      action: 'spl-transfer',
      mint,
      recipient,
      tokenAmount,
      lamports: estimatedLamports,
    };

    let policyDecision;
    try {
      requireMainnetGuard({ network, operationId, wallet: wallet.address, policy, env });
      requireConfirmation({
        env,
        envKey: 'SERVICES_CONFIRM_SPL_TRANSFER',
        expected: `${network}:${mint}:${recipient}:${tokenAmount.toString()}`,
        label: 'SPL transfer',
      });
      policyDecision = evaluateOwnerPolicy(policy, intent, { wallet: wallet.address });
      if (budgetId) {
        authorizeAgentSpend(vault.root, budgetId, intent, { wallet: wallet.address });
      }
    } catch (err) {
      appendAuditEntry(vault.root, {
        event: 'spl-transfer-denied',
        operationId,
        network,
        wallet: wallet.address,
        mint,
        recipient,
        tokenAmount: tokenAmount.toString(),
        reason: String(err.message).slice(0, 240),
      });
      throw err;
    }

    const latest = await conn.getLatestBlockhash(commitment);
    const tx = new Transaction({
      feePayer: ownerPubkey,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
    });
    if (!destAccountInfo && createDestinationAta) {
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(
          ownerPubkey,
          destAta,
          recipientPubkey,
          mintPubkey,
          tokenProgramId
        )
      );
    }
    tx.add(
      createTransferCheckedInstruction(
        sourceAta,
        mintPubkey,
        destAta,
        ownerPubkey,
        tokenAmount,
        decimals,
        [],
        tokenProgramId
      )
    );

    const balanceBefore = BigInt(await conn.getBalance(ownerPubkey, commitment));
    let seed;
    let keypair;
    try {
      seed = vault.verifiedSeed(network, id, pass, backup);
      keypair = Keypair.fromSeed(seed);
      if (!keypair.publicKey.equals(ownerPubkey)) throw new Error('Signer mismatch');
      tx.sign(keypair);
    } finally {
      seed?.fill(0);
      keypair?.secretKey.fill(0);
      pass?.fill(0);
    }

    // Simulate exact signed transaction before journaling or broadcast
    const sim = await conn.simulateTransaction(tx);
    if (sim.value.err) {
      appendAuditEntry(vault.root, {
        event: 'spl-transfer-simulation-failed',
        operationId,
        network,
        wallet: wallet.address,
        mint,
        recipient,
        err: JSON.stringify(sim.value.err),
      });
      throw new Error(`SPL transfer simulation failed: ${JSON.stringify(sim.value.err)}`);
    }

    const signature = base58(tx.signature);
    const raw = tx.serialize();

    // Journal before broadcast
    createOnce(jPath, {
      schema: 'coffer/spl-transfer-journal/v1',
      operationId,
      network,
      genesisHash,
      wallet: wallet.address,
      mint,
      recipient,
      sourceAta: sourceAta.toBase58(),
      destAta: destAta.toBase58(),
      tokenAmount: tokenAmount.toString(),
      decimals,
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

    // Wait for confirmation
    let confirmedStatus = null;
    const start = Date.now();
    while (Date.now() - start < 90000) {
      const s = (await conn.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
      if (s) {
        if (s.err) throw new Error(`SPL transfer failed on-chain: ${JSON.stringify(s.err)}`);
        if (s.confirmationStatus === 'finalized' || (commitment === 'confirmed' && s.confirmationStatus === 'confirmed')) {
          confirmedStatus = s;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!confirmedStatus) throw new Error(`Timed out waiting for SPL transfer ${signature}`);

    const balanceAfter = BigInt(await conn.getBalance(ownerPubkey, commitment));
    const netCostLamports = balanceBefore >= balanceAfter ? balanceBefore - balanceAfter : 0n;

    if (budgetId) {
      recordAgentSpend(vault.root, budgetId, {
        operationId,
        action: 'spl-transfer',
        lamports: netCostLamports,
        mint,
        tokenAmount,
        signature,
      });
    }

    appendAuditEntry(vault.root, {
      event: 'spl-transfer-confirmed',
      operationId,
      network,
      genesisHash,
      wallet: wallet.address,
      mint,
      recipient,
      tokenAmount: tokenAmount.toString(),
      decimals,
      signature,
      slot: confirmedStatus.slot,
      netCostLamports: netCostLamports.toString(),
      policyId: policyDecision.policyId,
      budgetId,
    });

    const receipt = buildLaunchReceipt({
      operationId,
      network,
      genesisHash,
      action: 'spl-transfer',
      wallet: wallet.address,
      mint,
      recipient,
      tokenAmount: tokenAmount.toString(),
      signature,
      slot: confirmedStatus.slot,
      confirmationStatus: confirmedStatus.confirmationStatus,
      costs: {
        balanceBeforeLamports: balanceBefore.toString(),
        balanceAfterLamports: balanceAfter.toString(),
        netCostLamports: netCostLamports.toString(),
        ataRentLamports: ataRentLamports.toString(),
      },
      policyId: policyDecision.policyId,
      budgetId,
    });

    if (receiptPath) writeLaunchReceipt(receiptPath, receipt);
    return receipt;
  } finally {
    pass?.fill(0);
  }
}
