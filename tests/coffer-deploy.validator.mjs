import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { WalletVault } from '../wallet/vault.mjs';
import { verifyAuditLog } from '../wallet/audit-log.mjs';
import { createBudget, getBudget } from '../wallet/agent-budget.mjs';
import { programDataAddress } from '../wallet/bpf-loader.mjs';
import {
  estimateProgramDeploy,
  deployProgram,
  upgradeProgram,
  setUpgradeAuthority,
  createBuffer,
  closeBuffer,
  reconcileDeployOperation,
} from '../wallet/deploy-signer.mjs';
import { transferSplToken, reconcileSplTransfer } from '../wallet/spl-transfer.mjs';
import { createCofferDeployServer } from '../wallet/deploy-api.mjs';

const SO_PATH = process.env.COFFER_TEST_SO || '/workspace/kiln-escrow/solana/target/deploy/kiln_escrow.so';
const RPC_PORT = 18899;
const FAUCET_PORT = 19900;
const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;

async function waitForRpc(conn, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const h = await conn.getGenesisHash();
      if (h) return h;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('solana-test-validator did not become ready in time');
}

function readProgramDataAuthority(accountData) {
  // ProgramData layout: 4 bytes enum tag (3) + 8 bytes slot + 1 byte Option tag + 32 bytes authority
  assert.equal(accountData.readUInt32LE(0), 3, 'Expected UpgradeableLoaderState::ProgramData');
  const hasAuth = accountData[12];
  if (!hasAuth) return null;
  return new PublicKey(accountData.subarray(13, 45)).toBase58();
}

test('local solana-test-validator: deploy kiln_escrow.so from vault, upgrade, transfer authority, close buffer, SPL TransferChecked, and HTTP API', async () => {
  assert.ok(existsSync(SO_PATH), `Missing test .so at ${SO_PATH}`);
  const elfBytes = readFileSync(SO_PATH);
  const elfSha256 = createHash('sha256').update(elfBytes).digest('hex');

  const workDir = mkdtempSync(join(tmpdir(), 'coffer-val-'));
  const ledgerDir = join(workDir, 'ledger');
  const vaultRoot = join(workDir, 'vault');
  const backupDir = join(workDir, 'backup');
  const receiptsDir = join(workDir, 'receipts');
  mkdirSync(backupDir, { mode: 0o700 });
  mkdirSync(receiptsDir, { mode: 0o700 });

  const validator = spawn(
    'solana-test-validator',
    [
      '--reset',
      '--quiet',
      '--ledger', ledgerDir,
      '--rpc-port', String(RPC_PORT),
      '--faucet-port', String(FAUCET_PORT),
      '--bind-address', '127.0.0.1',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const pass = Buffer.from('localnet-validator-test-passphrase');
  let apiServer;

  try {
    const conn = new Connection(RPC_URL, 'confirmed');
    const genesisHash = await waitForRpc(conn);

    // 1. Provision localnet vault wallet + independent backup
    const vault = new WalletVault(vaultRoot);
    const wallet = vault.provision('localnet', 'kiln-deploy', pass);
    const backupPath = join(backupDir, 'kiln-deploy.json');
    vault.backup('localnet', 'kiln-deploy', pass, backupPath);

    // Fund wallet on localnet
    const airdropSig = await conn.requestAirdrop(new PublicKey(wallet.address), 25 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(airdropSig, 'confirmed');

    // 2. Dry-run estimate
    const est = await estimateProgramDeploy({
      network: 'localnet',
      soPath: SO_PATH,
      maxDataLen: elfBytes.length + 16384,
      mode: 'deploy',
      rpc: RPC_URL,
      expectedGenesis: genesisHash,
    });
    assert.equal(est.elfSha256, elfSha256);
    assert.ok(BigInt(est.peakRequiredLamports) > 0n);

    // Create owner policy & agent budget
    const now = Math.floor(Date.now() / 1000);
    const coldMultisig = Keypair.generate().publicKey.toBase58();
    const policy = {
      schema: 'coffer/owner-policy/v1',
      policyId: 'pol-localnet-test',
      wallet: wallet.address,
      allowedNetworks: ['localnet'],
      allowedActions: ['deploy', 'upgrade', 'set-authority', 'close-buffer', 'spl-transfer'],
      maxSolPerOpLamports: String(15 * LAMPORTS_PER_SOL),
      programAllowlist: [],
      allowNewPrograms: true,
      allowRevokeAuthority: false,
      expires: now + 3600,
    };

    createBudget(vaultRoot, {
      budgetId: 'bud-localnet-launch',
      agentId: 'agent-kiln-launcher',
      wallet: wallet.address,
      network: 'localnet',
      allowedActions: ['deploy', 'upgrade', 'set-authority', 'close-buffer', 'spl-transfer'],
      maxTotalLamports: String(15 * LAMPORTS_PER_SOL),
      maxPerOpLamports: String(10 * LAMPORTS_PER_SOL),
      maxOps: 10,
      allowNewPrograms: true,
      expires: now + 3600,
    });

    // 3. Deploy kiln_escrow.so from vault (in-process, zero plaintext keypair files!)
    const deployReceipt = await deployProgram({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      operationId: 'op_deploy_kiln_01',
      soPath: SO_PATH,
      maxDataLen: elfBytes.length + 16384,
      policy,
      budgetId: 'bud-localnet-launch',
      backup: backupPath,
      pass: Buffer.from(pass),
      rpc: RPC_URL,
      expectedGenesis: genesisHash,
      receiptPath: join(receiptsDir, 'deploy-receipt.json'),
      env: { SERVICES_CONFIRM_DEPLOY: `localnet:deploy:${elfSha256}` },
    });
    assert.ok(deployReceipt.programId);
    assert.ok(deployReceipt.signature);
    const programId = deployReceipt.programId;

    // Verify executable on-chain and authority == vault wallet
    const progAcc = await conn.getAccountInfo(new PublicKey(programId), 'confirmed');
    assert.ok(progAcc && progAcc.executable, 'Deployed program must be executable');
    const progDataPubkey = programDataAddress(programId);
    const pdAcc1 = await conn.getAccountInfo(progDataPubkey, 'confirmed');
    assert.equal(readProgramDataAuthority(pdAcc1.data), wallet.address);

    // Reconcile by operationId
    const reconDeploy = await reconcileDeployOperation({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      operationId: 'op_deploy_kiln_01',
      rpc: RPC_URL,
    });
    assert.equal(reconDeploy.signature, deployReceipt.signature);

    // Update policy & budget allowlists with deployed programId for upgrade & authority transfer
    const progPolicy = { ...policy, programAllowlist: [programId] };

    // 4. Upgrade program from vault
    const upgradeReceipt = await upgradeProgram({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      operationId: 'op_upgrade_kiln_01',
      programId,
      soPath: SO_PATH,
      policy: progPolicy,
      backup: backupPath,
      pass: Buffer.from(pass),
      rpc: RPC_URL,
      expectedGenesis: genesisHash,
      receiptPath: join(receiptsDir, 'upgrade-receipt.json'),
      env: { SERVICES_CONFIRM_DEPLOY: `localnet:upgrade:${programId}:${elfSha256}` },
    });
    assert.ok(upgradeReceipt.signature);

    // 5. Transfer upgrade authority to coldMultisig via HTTP Deploy API!
    const apiKey = 'coffer-validator-api-key-9876543210';
    apiServer = createCofferDeployServer({
      vault,
      apiKey,
      getCredentials: () => ({ pass: Buffer.from(pass), backup: backupPath, policy: progPolicy }),
      receiptsDir,
      rpcByNetwork: { localnet: RPC_URL },
      commitment: 'confirmed',
    });
    await new Promise((r) => apiServer.listen(0, '127.0.0.1', r));
    const apiBase = `http://127.0.0.1:${apiServer.address().port}`;

    const authResp = await fetch(`${apiBase}/v1/wallets/kiln-deploy/authority`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': 'op_authority_kiln_01',
      },
      body: JSON.stringify({
        network: 'localnet',
        operationId: 'op_authority_kiln_01',
        programId,
        newAuthority: coldMultisig,
        confirmDeploy: `localnet:set-authority:${programId}:${coldMultisig}`,
      }),
    });
    assert.equal(authResp.status, 200, await authResp.clone().text());
    const authReceipt = await authResp.json();
    assert.ok(authReceipt.signature);

    const pdAcc2 = await conn.getAccountInfo(progDataPubkey, 'confirmed');
    assert.equal(readProgramDataAuthority(pdAcc2.data), coldMultisig);

    // 6. Create an abandoned buffer & close it to reclaim rent
    const bufCreated = await createBuffer({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      soPath: SO_PATH,
      backup: backupPath,
      pass: Buffer.from(pass),
      rpc: RPC_URL,
      expectedGenesis: genesisHash,
    });
    assert.ok(await conn.getAccountInfo(new PublicKey(bufCreated.bufferAddress), 'confirmed'));

    const closeReceipt = await closeBuffer({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      operationId: 'op_close_buf_01',
      bufferAddress: bufCreated.bufferAddress,
      policy: progPolicy,
      backup: backupPath,
      pass: Buffer.from(pass),
      rpc: RPC_URL,
      expectedGenesis: genesisHash,
      receiptPath: join(receiptsDir, 'close-buffer-receipt.json'),
      env: { SERVICES_CONFIRM_DEPLOY: `localnet:close-buffer:${bufCreated.bufferAddress}` },
    });
    assert.ok(closeReceipt.signature);
    assert.equal(await conn.getAccountInfo(new PublicKey(bufCreated.bufferAddress), 'confirmed'), null);
    assert.ok(BigInt(closeReceipt.costs.reclaimedLamports) > 0n);

    // 7. SPL Token TransferChecked with ATA creation + simulation
    const mintAuthority = Keypair.generate();
    const mintFundSig = await conn.requestAirdrop(mintAuthority.publicKey, 2 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(mintFundSig, 'confirmed');
    const mintPubkey = await createMint(conn, mintAuthority, mintAuthority.publicKey, null, 6);
    const vaultAta = await getOrCreateAssociatedTokenAccount(conn, mintAuthority, mintPubkey, new PublicKey(wallet.address));
    await mintTo(conn, mintAuthority, mintPubkey, vaultAta.address, mintAuthority, 1_000_000n);

    const splRecipient = Keypair.generate().publicKey.toBase58();
    const splReceipt = await transferSplToken({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      operationId: 'op_spl_transfer_01',
      mint: mintPubkey.toBase58(),
      recipient: splRecipient,
      amount: '250000',
      decimals: 6,
      createDestinationAta: true,
      policy: progPolicy,
      backup: backupPath,
      pass: Buffer.from(pass),
      rpc: RPC_URL,
      expectedGenesis: genesisHash,
      receiptPath: join(receiptsDir, 'spl-receipt.json'),
      env: { SERVICES_CONFIRM_SPL_TRANSFER: `localnet:${mintPubkey.toBase58()}:${splRecipient}:250000` },
    });
    assert.ok(splReceipt.signature);
    const destAtaAddr = getAssociatedTokenAddressSync(mintPubkey, new PublicKey(splRecipient), true);
    const destAcc = await getAccount(conn, destAtaAddr, 'confirmed');
    assert.equal(destAcc.amount, 250000n);

    const reconSpl = await reconcileSplTransfer({
      vault,
      network: 'localnet',
      id: 'kiln-deploy',
      operationId: 'op_spl_transfer_01',
      rpc: RPC_URL,
    });
    assert.equal(reconSpl.signature, splReceipt.signature);

    // 8. Verify hash-chained audit log and budget tracking
    const auditCheck = verifyAuditLog(vaultRoot);
    assert.equal(auditCheck.valid, true);
    assert.ok(auditCheck.count >= 6);
    const budState = getBudget(vaultRoot, 'bud-localnet-launch');
    assert.equal(budState.opCount, 1);
    assert.ok(BigInt(budState.spentLamports) > 0n);

    console.log(JSON.stringify({
      validatorEvidence: {
        genesisHash,
        vaultAddress: wallet.address,
        programId,
        coldMultisig,
        deploySignature: deployReceipt.signature,
        deploySlot: deployReceipt.slot,
        deployNetCostLamports: deployReceipt.costs.netCostLamports,
        upgradeSignature: upgradeReceipt.signature,
        upgradeSlot: upgradeReceipt.slot,
        authoritySignature: authReceipt.signature,
        authoritySlot: authReceipt.slot,
        closeBufferSignature: closeReceipt.signature,
        closeBufferReclaimedLamports: closeReceipt.costs.reclaimedLamports,
        splMint: mintPubkey.toBase58(),
        splTransferSignature: splReceipt.signature,
        auditEntries: auditCheck.count,
      },
    }, null, 2));
  } finally {
    pass.fill(0);
    if (apiServer) await new Promise((r) => apiServer.close(r));
    validator.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 500));
    rmSync(workDir, { recursive: true, force: true });
  }
});
