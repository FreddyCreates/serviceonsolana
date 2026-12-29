import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { WalletVault } from '../wallet/vault.mjs';
import { validateRpcUrl, verifyNetwork, networks } from '../wallet/network.mjs';
import { appendAuditEntry, verifyAuditLog, auditLogPath, assertNoSecretFields } from '../wallet/audit-log.mjs';
import { evaluateOwnerPolicy, requireConfirmation, requireMainnetGuard } from '../wallet/deploy-policy.mjs';
import { createBudget, getBudget, revokeBudget, authorizeAgentSpend, recordAgentSpend } from '../wallet/agent-budget.mjs';
import { buildLaunchReceipt, writeLaunchReceipt } from '../wallet/launch-receipt.mjs';
import {
  BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
  SIZE_OF_PROGRAM,
  sizeOfBuffer,
  sizeOfProgramData,
  programDataAddress,
  validateElf,
  initializeBufferIx,
  writeBufferIx,
  deployWithMaxDataLenIx,
  upgradeIx,
  setAuthorityIx,
  closeIx,
  estimateDeployCost,
} from '../wallet/bpf-loader.mjs';
import { createCofferDeployServer } from '../wallet/deploy-api.mjs';

test('network RPC validation and localnet genesis safety', async () => {
  assert.equal(validateRpcUrl('https://api.devnet.solana.com', 'devnet'), 'https://api.devnet.solana.com/');
  assert.throws(() => validateRpcUrl('http://api.devnet.solana.com', 'devnet'), /HTTPS/);
  assert.throws(() => validateRpcUrl('https://user:pass@api.devnet.solana.com', 'devnet'), /credentials/);
  assert.equal(validateRpcUrl('http://127.0.0.1:8899', 'localnet'), 'http://127.0.0.1:8899/');
  assert.throws(() => validateRpcUrl('http://10.0.0.5:8899', 'localnet'), /loopback/);

  // localnet must refuse mainnet or devnet genesis hashes
  await assert.rejects(
    verifyNetwork({ getGenesisHash: async () => networks['mainnet-beta'].genesis }, 'localnet'),
    /Refusing localnet/
  );
  await assert.rejects(
    verifyNetwork({ getGenesisHash: async () => networks.devnet.genesis }, 'localnet'),
    /Refusing localnet/
  );
  const localGen = await verifyNetwork({ getGenesisHash: async () => 'LocalGenesis1111111111111111111111111111111' }, 'localnet');
  assert.equal(localGen, 'LocalGenesis1111111111111111111111111111111');
});

test('hash-chained append-only audit log verifies chain, detects tampering, rejects secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-audit-'));
  try {
    const v = new WalletVault(join(dir, 'vault'));
    appendAuditEntry(v.root, { event: 'test-1', action: 'deploy', lamports: '1000' });
    appendAuditEntry(v.root, { event: 'test-2', action: 'upgrade', lamports: '2000' });
    const ok = verifyAuditLog(v.root);
    assert.equal(ok.valid, true);
    assert.equal(ok.count, 2);

    // Reject secret fields
    assert.throws(() => appendAuditEntry(v.root, { event: 'leak', passphrase: 'secret' }), /forbidden secret/);
    assert.throws(() => appendAuditEntry(v.root, { event: 'leak', seed: Buffer.alloc(32) }), /forbidden secret/);
    assert.throws(() => assertNoSecretFields({ nested: { secretKey: [1, 2, 3] } }), /forbidden secret/);

    // Detect tampering
    const logFile = auditLogPath(v.root);
    const tampered = readFileSync(logFile, 'utf8').replace('"1000"', '"9999"');
    writeFileSync(logFile, tampered, { mode: 0o600 });
    const bad = verifyAuditLog(v.root);
    assert.equal(bad.valid, false);
    assert.equal(bad.brokenAt, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('owner policy enforces networks, caps, allowlists, expiry, and dual mainnet guard', () => {
  const wallet = Keypair.generate().publicKey.toBase58();
  const progA = Keypair.generate().publicKey.toBase58();
  const progB = Keypair.generate().publicKey.toBase58();
  const mintA = Keypair.generate().publicKey.toBase58();
  const recipientA = Keypair.generate().publicKey.toBase58();
  const now = 1700000000;

  const policy = {
    schema: 'coffer/owner-policy/v1',
    policyId: 'pol-kiln-dev',
    wallet,
    allowedNetworks: ['devnet'],
    allowedActions: ['deploy', 'upgrade', 'set-authority', 'close-buffer', 'spl-transfer'],
    maxSolPerOpLamports: '6000000000',
    programAllowlist: [progA],
    allowNewPrograms: true,
    allowRevokeAuthority: false,
    mintAllowlist: [mintA],
    recipientAllowlist: [recipientA],
    expires: now + 3600,
  };

  // Valid deploy
  const dec = evaluateOwnerPolicy(policy, { network: 'devnet', action: 'deploy', lamports: 5000000000n }, { wallet, now });
  assert.equal(dec.policyId, 'pol-kiln-dev');

  // Exceeds cap
  assert.throws(
    () => evaluateOwnerPolicy(policy, { network: 'devnet', action: 'deploy', lamports: 7000000000n }, { wallet, now }),
    /exceeds maxSolPerOpLamports/
  );
  // Expired
  assert.throws(
    () => evaluateOwnerPolicy(policy, { network: 'devnet', action: 'deploy', lamports: 1000n }, { wallet, now: now + 3601 }),
    /expired/
  );
  // Program not in allowlist
  assert.throws(
    () => evaluateOwnerPolicy(policy, { network: 'devnet', action: 'upgrade', programId: progB, lamports: 1000n }, { wallet, now }),
    /programAllowlist/
  );
  // Revoking authority refused unless allowRevokeAuthority=true
  assert.throws(
    () => evaluateOwnerPolicy(policy, { network: 'devnet', action: 'set-authority', programId: progA, newAuthority: null, lamports: 5000n }, { wallet, now }),
    /allowRevokeAuthority/
  );
  // Mainnet refused when not in allowedNetworks
  assert.throws(
    () => requireMainnetGuard({ network: 'mainnet-beta', operationId: 'op_12345678', wallet, policy, env: {} }),
    /policy does not allow mainnet-beta/
  );
  // Mainnet refused even if in allowedNetworks without explicit SERVICES_CONFIRM_MAINNET_DEPLOY
  const mainPolicy = { ...policy, allowedNetworks: ['mainnet-beta'] };
  assert.throws(
    () => requireMainnetGuard({ network: 'mainnet-beta', operationId: 'op_12345678', wallet, policy: mainPolicy, env: {} }),
    /SERVICES_CONFIRM_MAINNET_DEPLOY/
  );
  // Mainnet passes only when BOTH policy and explicit confirmation match
  requireMainnetGuard({
    network: 'mainnet-beta',
    operationId: 'op_12345678',
    wallet,
    policy: mainPolicy,
    env: { SERVICES_CONFIRM_MAINNET_DEPLOY: `mainnet-beta:op_12345678:${wallet}` },
  });
  // Explicit confirmation check
  assert.throws(
    () => requireConfirmation({ env: {}, envKey: 'SERVICES_CONFIRM_DEPLOY', expected: 'devnet:deploy:abc', label: 'deploy' }),
    /Explicit confirmation required/
  );
});

test('agent-scoped budgets enforce limits, expiry, revocation, and cumulative spend', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-budget-'));
  try {
    const v = new WalletVault(join(dir, 'vault'));
    const wallet = Keypair.generate().publicKey.toBase58();
    const mint = Keypair.generate().publicKey.toBase58();
    const now = 1700000000;

    createBudget(v.root, {
      budgetId: 'bud-kiln-agent',
      agentId: 'agent-kiln',
      wallet,
      network: 'devnet',
      allowedActions: ['deploy', 'spl-transfer'],
      maxTotalLamports: '3000000000',
      maxPerOpLamports: '2000000000',
      maxOps: 2,
      allowNewPrograms: true,
      mintLimits: { [mint]: { maxTotalAmount: '1000000', maxPerOpAmount: '600000' } },
      expires: now + 3600,
    });

    // Op 1 authorized & recorded
    const auth1 = authorizeAgentSpend(
      v.root,
      'bud-kiln-agent',
      { operationId: 'op_deploy_01', network: 'devnet', action: 'deploy', lamports: 1800000000n },
      { wallet, now }
    );
    assert.equal(auth1.remainingOps, 1);
    recordAgentSpend(v.root, 'bud-kiln-agent', { operationId: 'op_deploy_01', action: 'deploy', lamports: 1800000000n, signature: 'sig1' });

    // Cumulative cap rejects second 1.8 SOL op
    assert.throws(
      () => authorizeAgentSpend(v.root, 'bud-kiln-agent', { operationId: 'op_deploy_02', network: 'devnet', action: 'deploy', lamports: 1800000000n }, { wallet, now }),
      /cumulative spend/
    );

    // SPL per-op limit rejects 700k, allows 500k
    assert.throws(
      () => authorizeAgentSpend(v.root, 'bud-kiln-agent', { operationId: 'op_spl_01', network: 'devnet', action: 'spl-transfer', mint, tokenAmount: 700000n, lamports: 10000n }, { wallet, now }),
      /maxPerOpAmount/
    );
    authorizeAgentSpend(v.root, 'bud-kiln-agent', { operationId: 'op_spl_01', network: 'devnet', action: 'spl-transfer', mint, tokenAmount: 500000n, lamports: 10000n }, { wallet, now });

    // Revocation immediately blocks further ops
    revokeBudget(v.root, 'bud-kiln-agent', 'done');
    assert.equal(getBudget(v.root, 'bud-kiln-agent').revoked, true);
    assert.throws(
      () => authorizeAgentSpend(v.root, 'bud-kiln-agent', { operationId: 'op_spl_02', network: 'devnet', action: 'spl-transfer', mint, tokenAmount: 100n, lamports: 5000n }, { wallet, now }),
      /revoked/
    );

    assert.equal(verifyAuditLog(v.root).valid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bpf-loader instructions, ELF validation, dry-run estimate, and secret-free receipts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-bpf-'));
  try {
    // Reject non-ELF
    assert.throws(() => validateElf(Buffer.from('not-an-elf-binary-at-all-12345678901234567890123456789012345678901234567890')), /not a valid ELF/);
    const fakeElf = Buffer.alloc(2048);
    fakeElf[0] = 0x7f; fakeElf[1] = 0x45; fakeElf[2] = 0x4c; fakeElf[3] = 0x46;
    const elf = validateElf(fakeElf);
    assert.equal(elf.length, 2048);
    assert.equal(elf.sha256.length, 64);

    const payer = Keypair.generate().publicKey;
    const prog = Keypair.generate().publicKey;
    const buf = Keypair.generate().publicKey;
    const pd = programDataAddress(prog);
    assert.ok(pd instanceof PublicKey);

    assert.equal(initializeBufferIx(buf, payer).data.readUInt32LE(0), 0);
    const wIx = writeBufferIx(buf, payer, 900, Buffer.from([1, 2, 3, 4]));
    assert.equal(wIx.data.readUInt32LE(0), 1);
    assert.equal(wIx.data.readUInt32LE(4), 900);
    assert.equal(wIx.data.readBigUInt64LE(8), 4n);
    const dIx = deployWithMaxDataLenIx({ payer, programData: pd, programId: prog, buffer: buf, authority: payer, maxDataLen: 4096 });
    assert.equal(dIx.data.readUInt32LE(0), 2);
    assert.equal(dIx.data.readBigUInt64LE(4), 4096n);
    assert.equal(upgradeIx({ programData: pd, programId: prog, buffer: buf, spill: payer, authority: payer }).data.readUInt32LE(0), 3);
    assert.equal(setAuthorityIx({ account: pd, currentAuthority: payer, newAuthority: null }).data.readUInt32LE(0), 4);
    assert.equal(closeIx({ closeAccount: buf, recipient: payer, authority: payer }).data.readUInt32LE(0), 5);
    assert.equal(dIx.programId.toBase58(), BPF_LOADER_UPGRADEABLE_PROGRAM_ID.toBase58());

    // Dry-run cost estimate with mock RPC
    const mockConn = { getMinimumBalanceForRentExemption: async (bytes) => bytes * 6960 + 890880 };
    const est = await estimateDeployCost(mockConn, { elfBytes: 368464, maxDataLen: 400000, mode: 'deploy' });
    assert.equal(est.chunkCount, Math.ceil(368464 / 900));
    assert.equal(BigInt(est.programRentLamports), BigInt(SIZE_OF_PROGRAM * 6960 + 890880));
    assert.equal(BigInt(est.programDataRentLamports), BigInt(sizeOfProgramData(400000) * 6960 + 890880));
    assert.equal(BigInt(est.bufferRentLamports), BigInt(sizeOfBuffer(368464) * 6960 + 890880));
    assert.ok(BigInt(est.peakRequiredLamports) > BigInt(est.netCostLamports));

    // Secret-free receipt
    const rcpt = buildLaunchReceipt({
      operationId: 'op_test_001',
      network: 'devnet',
      genesisHash: networks.devnet.genesis,
      action: 'deploy',
      wallet: payer.toBase58(),
      programId: prog.toBase58(),
      signature: '5FakeSig1111111111111111111111111111111111111',
      slot: 12345,
      confirmationStatus: 'finalized',
    });
    const outPath = writeLaunchReceipt(join(dir, 'receipt.json'), rcpt);
    assert.equal(JSON.parse(readFileSync(outPath, 'utf8')).programId, prog.toBase58());
    assert.throws(() => buildLaunchReceipt({ operationId: 'op_bad', passphrase: 'nope' }), /forbidden secret/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coffer deploy HTTP API enforces Bearer auth, health, wallet lookup, and audit verify', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-api-'));
  const pass = Buffer.from('unit-test-passphrase-not-real');
  const apiKey = 'coffer-test-api-key-0123456789';
  let server;
  try {
    const v = new WalletVault(join(dir, 'vault'));
    const w = v.provision('localnet', 'kiln-deploy', pass);
    server = createCofferDeployServer({
      vault: v,
      apiKey,
      getCredentials: () => ({ pass: Buffer.from(pass), backup: join(dir, 'backup.json'), policy: {} }),
      receiptsDir: join(dir, 'receipts'),
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    const health = await fetch(`${base}/v1/health`);
    assert.equal(health.status, 200);

    // Unauthenticated rejected
    const unauth = await fetch(`${base}/v1/wallets/kiln-deploy?network=localnet`);
    assert.equal(unauth.status, 401);

    // Authenticated wallet lookup returns public identity only (no secret)
    const authed = await fetch(`${base}/v1/wallets/kiln-deploy?network=localnet`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    assert.equal(authed.status, 200);
    const body = await authed.json();
    assert.equal(body.address, w.address);
    assert.equal(body.ciphertext, undefined);

    const audit = await fetch(`${base}/v1/audit/verify`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    assert.equal(audit.status, 200);
    assert.equal((await audit.json()).valid, true);
  } finally {
    pass.fill(0);
    if (server) await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coffer deploy HTTP API enforces cross-wallet budget isolation, strict base64, and launch-receipts alias', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-api-sec-'));
  try {
    const vault = new WalletVault(join(dir, 'vault'));
    const wA = vault.provision('devnet', 'wallet-a', Buffer.from('pass-a-12345-test'));
    const wB = vault.provision('devnet', 'wallet-b', Buffer.from('pass-b-12345-test'));
    const apiKey = 'test-api-key-0123456789abcdef';
    const srv = createCofferDeployServer({
      vault,
      apiKey,
      getCredentials: async () => ({ pass: 'pass-a-12345', policy: null }),
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const { port } = srv.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };
    try {
      // Create budget on wallet-a
      const c = await fetch(`${base}/v1/wallets/wallet-a/budgets`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          budgetId: 'bud-iso-01',
          agentId: 'agent-01',
          network: 'devnet',
          allowedActions: ['deploy'],
          maxTotalLamports: '1000000000',
          maxPerOpLamports: '500000000',
          expires: Math.floor(Date.now() / 1000) + 3600,
        }),
      });
      assert.equal(c.status, 201);
      assert.equal(c.headers.get('x-content-type-options'), 'nosniff');

      // wallet-b cannot read or revoke wallet-a's budget
      const crossGet = await fetch(`${base}/v1/wallets/wallet-b/budgets/bud-iso-01`, { headers });
      assert.equal(crossGet.status, 403);
      const crossRev = await fetch(`${base}/v1/wallets/wallet-b/budgets/bud-iso-01/revoke`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'unauthorized' }),
      });
      assert.equal(crossRev.status, 403);

      // wallet-a can read its own budget
      const ownGet = await fetch(`${base}/v1/wallets/wallet-a/budgets/bud-iso-01`, { headers });
      assert.equal(ownGet.status, 200);
      assert.equal((await ownGet.json()).wallet, wA.address);

      // Invalid base64 rejected with 400 before touching disk
      const badB64 = await fetch(`${base}/v1/wallets/wallet-a/estimate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ network: 'devnet', elfBase64: '!!!not-valid-base64!!!' }),
      });
      assert.equal(badB64.status, 400);

      // launch-receipts list route returns 200 empty array when no receiptsDir
      const listRcpts = await fetch(`${base}/v1/wallets/wallet-a/launch-receipts`, { headers });
      assert.equal(listRcpts.status, 200);
      assert.deepEqual((await listRcpts.json()).receipts, []);
      assert.ok(wB.address);
    } finally {
      srv.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
