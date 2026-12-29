import { createServer } from 'node:http';
import { timingSafeEqual, createHash } from 'node:crypto';
import { writeFileSync, unlinkSync, mkdtempSync, rmdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPrivate, validateIdentity } from './vault.mjs';
import { verifyAuditLog } from './audit-log.mjs';
import { createBudget, getBudget, revokeBudget } from './agent-budget.mjs';
import {
  estimateProgramDeploy,
  deployProgram,
  upgradeProgram,
  setUpgradeAuthority,
  closeBuffer,
  reconcileDeployOperation,
} from './deploy-signer.mjs';
import { transferSplToken, reconcileSplTransfer } from './spl-transfer.mjs';
import { validateOperationId } from './deploy-policy.mjs';

const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB (supports base64-encoded Solana .so binaries)

function constantTimeBearerMatch(header, expectedToken) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ') || !expectedToken) return false;
  const provided = header.slice(7).trim();
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expectedToken).digest();
  return timingSafeEqual(a, b);
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw Object.assign(new Error('Request body too large'), { statusCode: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

async function withTempElf(elfBase64, fn) {
  if (typeof elfBase64 !== 'string' || !elfBase64.trim().length) {
    throw Object.assign(new Error('elfBase64 is required'), { statusCode: 400 });
  }
  const cleaned = elfBase64.trim().replace(/\s+/g, '');
  if (cleaned.length % 4 !== 0 || !STRICT_BASE64_RE.test(cleaned)) {
    throw Object.assign(new Error('elfBase64 is not valid base64'), { statusCode: 400 });
  }
  const dir = mkdtempSync(join(tmpdir(), 'coffer-elf-'));
  const filePath = join(dir, 'program.so');
  try {
    const buf = Buffer.from(cleaned, 'base64');
    writeFileSync(filePath, buf, { mode: 0o600 });
    return await fn(filePath);
  } finally {
    try { unlinkSync(filePath); } catch {}
    try { rmdirSync(dir); } catch {}
  }
}

export function createCofferDeployHandler({
  vault,
  apiKey,
  getCredentials,
  receiptsDir,
  rpcByNetwork = {},
  commitment = 'confirmed',
  env = process.env,
}) {
  if (!vault) throw new Error('vault is required');
  if (typeof apiKey !== 'string' || apiKey.length < 16) {
    throw new Error('apiKey must be at least 16 characters');
  }
  if (typeof getCredentials !== 'function') {
    throw new Error('getCredentials callback is required');
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const path = url.pathname;
      const method = req.method || 'GET';

      if (method === 'GET' && path === '/v1/health') {
        return sendJson(res, 200, { status: 'ok', service: 'coffer-deploy-signer', version: 'v1' });
      }

      if (!path.startsWith('/v1/')) {
        return sendJson(res, 404, { error: 'Not found' });
      }

      if (!constantTimeBearerMatch(req.headers.authorization, apiKey)) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }

      if (method === 'GET' && path === '/v1/audit/verify') {
        return sendJson(res, 200, verifyAuditLog(vault.root));
      }

      const m = path.match(/^\/v1\/wallets\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})(?:\/(.+))?$/);
      if (!m) return sendJson(res, 404, { error: 'Unknown route' });

      const walletId = m[1];
      const sub = m[2] || '';

      if (method === 'GET' && sub === '') {
        const network = url.searchParams.get('network') || 'devnet';
        validateIdentity(network, walletId);
        const rec = vault.get(network, walletId);
        return sendJson(res, 200, { id: rec.id, network: rec.network, address: rec.address });
      }

      const opMatch = sub.match(/^operations\/([a-zA-Z0-9_-]{8,64})$/);
      if (method === 'GET' && opMatch) {
        const operationId = opMatch[1];
        const network = url.searchParams.get('network') || 'devnet';
        const type = url.searchParams.get('type') || 'deploy';
        const rpc = rpcByNetwork[network];
        const result = type === 'spl'
          ? await reconcileSplTransfer({ vault, network, id: walletId, operationId, rpc })
          : await reconcileDeployOperation({ vault, network, id: walletId, operationId, rpc });
        return sendJson(res, 200, result);
      }

      if (method === 'GET' && sub === 'launch-receipts') {
        if (!receiptsDir) return sendJson(res, 200, { walletId, receipts: [] });
        const prefix = `${walletId}--`;
        let files = [];
        try { files = readdirSync(receiptsDir).filter((f) => f.startsWith(prefix) && f.endsWith('.json')); } catch {}
        const receipts = files.slice(0, 50).map((f) => readPrivate(join(receiptsDir, f)));
        return sendJson(res, 200, { walletId, receipts });
      }

      const rcptMatch = sub.match(/^(?:receipts|launch-receipts)\/([a-zA-Z0-9_-]{8,64})$/);
      if (method === 'GET' && rcptMatch) {
        if (!receiptsDir) return sendJson(res, 404, { error: 'Receipts storage not configured' });
        const operationId = validateOperationId(rcptMatch[1]);
        const receipt = readPrivate(join(receiptsDir, `${walletId}--${operationId}.json`));
        return sendJson(res, 200, receipt);
      }

      if (method === 'POST' && sub === 'budgets') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const rec = vault.get(network, walletId);
        const created = createBudget(vault.root, { ...body, network, wallet: rec.address });
        return sendJson(res, 201, created);
      }
      const budGet = sub.match(/^budgets\/([a-zA-Z0-9][a-zA-Z0-9_-]{2,63})$/);
      if (method === 'GET' && budGet) {
        const budget = getBudget(vault.root, budGet[1]);
        const rec = vault.get(budget.network, walletId);
        if (budget.wallet !== rec.address) {
          throw Object.assign(new Error('Budget does not belong to this wallet'), { statusCode: 403 });
        }
        return sendJson(res, 200, budget);
      }
      const budRev = sub.match(/^budgets\/([a-zA-Z0-9][a-zA-Z0-9_-]{2,63})\/revoke$/);
      if (method === 'POST' && budRev) {
        const body = await readJsonBody(req);
        const budget = getBudget(vault.root, budRev[1]);
        const rec = vault.get(budget.network, walletId);
        if (budget.wallet !== rec.address) {
          throw Object.assign(new Error('Budget does not belong to this wallet'), { statusCode: 403 });
        }
        return sendJson(res, 200, revokeBudget(vault.root, budRev[1], body.reason || 'api-revoked'));
      }

      if (method === 'POST' && sub === 'estimate') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const rpc = rpcByNetwork[network];
        const resEst = await withTempElf(body.elfBase64, (soPath) =>
          estimateProgramDeploy({
            network,
            soPath,
            maxDataLen: body.maxDataLen,
            mode: body.mode || 'deploy',
            rpc,
          })
        );
        const { soPath: _omitTempPath, ...publicEst } = resEst;
        return sendJson(res, 200, {
          ...publicEst,
          chunkSize: 900,
          maxChunksPerStep: publicEst.chunkCount,
          requiresChunkedJob: false,
        });
      }

      function requestEnv(body) {
        const merged = { ...env };
        if (typeof body.confirmDeploy === 'string') merged.SERVICES_CONFIRM_DEPLOY = body.confirmDeploy;
        if (typeof body.confirmSplTransfer === 'string') merged.SERVICES_CONFIRM_SPL_TRANSFER = body.confirmSplTransfer;
        if (typeof body.confirmMainnetDeploy === 'string') merged.SERVICES_CONFIRM_MAINNET_DEPLOY = body.confirmMainnetDeploy;
        return merged;
      }

      const receiptFile = (operationId) =>
        receiptsDir ? join(receiptsDir, `${walletId}--${validateOperationId(operationId)}.json`) : null;

      if (method === 'POST' && sub === 'deploy') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const operationId = body.operationId || req.headers['idempotency-key'];
        const { pass, backup, policy } = await getCredentials({ network, id: walletId });
        const receipt = await withTempElf(body.elfBase64, (soPath) =>
          deployProgram({
            vault,
            network,
            id: walletId,
            operationId,
            soPath,
            maxDataLen: body.maxDataLen,
            policy,
            budgetId: body.budgetId || null,
            backup,
            pass,
            rpc: rpcByNetwork[network],
            receiptPath: receiptFile(operationId),
            commitment,
            env: requestEnv(body),
          })
        );
        return sendJson(res, 200, receipt);
      }

      if (method === 'POST' && sub === 'upgrade') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const operationId = body.operationId || req.headers['idempotency-key'];
        const { pass, backup, policy } = await getCredentials({ network, id: walletId });
        const receipt = await withTempElf(body.elfBase64, (soPath) =>
          upgradeProgram({
            vault,
            network,
            id: walletId,
            operationId,
            programId: body.programId,
            soPath,
            policy,
            budgetId: body.budgetId || null,
            backup,
            pass,
            rpc: rpcByNetwork[network],
            receiptPath: receiptFile(operationId),
            commitment,
            env: requestEnv(body),
          })
        );
        return sendJson(res, 200, receipt);
      }

      if (method === 'POST' && sub === 'authority') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const operationId = body.operationId || req.headers['idempotency-key'];
        const { pass, backup, policy } = await getCredentials({ network, id: walletId });
        const receipt = await setUpgradeAuthority({
          vault,
          network,
          id: walletId,
          operationId,
          programId: body.programId,
          newAuthority: body.newAuthority ?? null,
          policy,
          budgetId: body.budgetId || null,
          backup,
          pass,
          rpc: rpcByNetwork[network],
          receiptPath: receiptFile(operationId),
          commitment,
          env: requestEnv(body),
        });
        return sendJson(res, 200, receipt);
      }

      if (method === 'POST' && sub === 'close-buffer') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const operationId = body.operationId || req.headers['idempotency-key'];
        const { pass, backup, policy } = await getCredentials({ network, id: walletId });
        const receipt = await closeBuffer({
          vault,
          network,
          id: walletId,
          operationId,
          bufferAddress: body.bufferAddress,
          recipient: body.recipient || null,
          policy,
          budgetId: body.budgetId || null,
          backup,
          pass,
          rpc: rpcByNetwork[network],
          receiptPath: receiptFile(operationId),
          commitment,
          env: requestEnv(body),
        });
        return sendJson(res, 200, receipt);
      }

      if (method === 'POST' && sub === 'spl-transfer') {
        const body = await readJsonBody(req);
        const network = body.network || 'devnet';
        const operationId = body.operationId || req.headers['idempotency-key'];
        const { pass, backup, policy } = await getCredentials({ network, id: walletId });
        const receipt = await transferSplToken({
          vault,
          network,
          id: walletId,
          operationId,
          mint: body.mint,
          recipient: body.recipient,
          amount: body.amount,
          decimals: body.decimals,
          createDestinationAta: Boolean(body.createDestinationAta),
          policy,
          budgetId: body.budgetId || null,
          backup,
          pass,
          rpc: rpcByNetwork[network],
          receiptPath: receiptFile(operationId),
          commitment,
          env: requestEnv(body),
        });
        return sendJson(res, 200, receipt);
      }

      return sendJson(res, 404, { error: 'Unknown route' });
    } catch (err) {
      const code = err.statusCode || (err.code === 'ENOENT' ? 404 : (/denied|refused|confirmation required|does not belong/i.test(String(err.message)) ? 403 : 400));
      return sendJson(res, code, { error: String(err.message || 'Operation failed').slice(0, 240) });
    }
  };
}

export function createCofferDeployServer(options) {
  return createServer(createCofferDeployHandler(options));
}
