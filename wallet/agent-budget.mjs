import { join } from 'node:path';
import { openSync, writeFileSync, fsyncSync, closeSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { privateDir, readPrivate, createOnce } from './vault.mjs';
import { networks } from './network.mjs';
import { isValidPubkey, parseNonNegativeBigInt, VALID_ACTIONS } from './deploy-policy.mjs';
import { appendAuditEntry } from './audit-log.mjs';

export const AGENT_BUDGET_SCHEMA = 'coffer/agent-budget/v1';
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;

function budgetsDir(vaultRoot) {
  return privateDir(join(vaultRoot, 'budgets'));
}

function budgetPath(vaultRoot, budgetId) {
  if (typeof budgetId !== 'string' || !ID_PATTERN.test(budgetId)) {
    throw new Error('Invalid budgetId');
  }
  return join(budgetsDir(vaultRoot), `${budgetId}.json`);
}

function atomicWritePrivate(filePath, value) {
  const temp = join(filePath + '.tmp-' + randomBytes(8).toString('hex'));
  let fd;
  try {
    fd = openSync(temp, 'wx', 0o600);
    writeFileSync(fd, JSON.stringify(value, null, 2) + '\n');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temp, filePath);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function createBudget(vaultRoot, spec) {
  if (!spec || typeof spec !== 'object') throw new Error('Missing budget specification');
  if (typeof spec.budgetId !== 'string' || !ID_PATTERN.test(spec.budgetId)) throw new Error('Invalid budgetId');
  if (typeof spec.agentId !== 'string' || !ID_PATTERN.test(spec.agentId)) throw new Error('Invalid agentId');
  if (!isValidPubkey(spec.wallet)) throw new Error('Invalid wallet address');
  if (!Object.hasOwn(networks, spec.network)) throw new Error('Invalid budget network');
  if (!Array.isArray(spec.allowedActions) || spec.allowedActions.length === 0) {
    throw new Error('Budget must specify allowedActions');
  }
  for (const a of spec.allowedActions) {
    if (!VALID_ACTIONS.has(a)) throw new Error(`Unsupported budget action: ${a}`);
  }
  const maxTotalLamports = parseNonNegativeBigInt(spec.maxTotalLamports, 'maxTotalLamports');
  const maxPerOpLamports = parseNonNegativeBigInt(spec.maxPerOpLamports ?? maxTotalLamports, 'maxPerOpLamports');
  if (maxTotalLamports <= 0n || maxPerOpLamports <= 0n || maxPerOpLamports > maxTotalLamports) {
    throw new Error('Invalid budget lamports caps');
  }
  const maxOps = spec.maxOps ?? 10;
  if (!Number.isSafeInteger(maxOps) || maxOps <= 0 || maxOps > 10000) {
    throw new Error('Invalid maxOps');
  }
  if (!Number.isSafeInteger(spec.expires) || spec.expires <= 0) {
    throw new Error('Budget must specify positive unix timestamp expires');
  }
  const mintLimits = {};
  if (spec.mintLimits && typeof spec.mintLimits === 'object') {
    for (const [mint, lim] of Object.entries(spec.mintLimits)) {
      if (!isValidPubkey(mint)) throw new Error(`Invalid mint in mintLimits: ${mint}`);
      const maxTotal = parseNonNegativeBigInt(lim.maxTotalAmount, 'mintLimits.maxTotalAmount');
      const maxPerOp = parseNonNegativeBigInt(lim.maxPerOpAmount ?? maxTotal, 'mintLimits.maxPerOpAmount');
      if (maxTotal <= 0n || maxPerOp <= 0n || maxPerOp > maxTotal) throw new Error('Invalid mint limit caps');
      mintLimits[mint] = { maxTotalAmount: maxTotal.toString(), maxPerOpAmount: maxPerOp.toString() };
    }
  }
  if (spec.programAllowlist !== undefined) {
    if (!Array.isArray(spec.programAllowlist)) throw new Error('programAllowlist must be an array');
    for (const p of spec.programAllowlist) {
      if (!isValidPubkey(p)) throw new Error(`Invalid programId in budget programAllowlist: ${p}`);
    }
  }
  const record = {
    schema: AGENT_BUDGET_SCHEMA,
    budgetId: spec.budgetId,
    agentId: spec.agentId,
    wallet: spec.wallet,
    network: spec.network,
    allowedActions: [...spec.allowedActions],
    maxTotalLamports: maxTotalLamports.toString(),
    maxPerOpLamports: maxPerOpLamports.toString(),
    maxOps,
    programAllowlist: spec.programAllowlist ? [...spec.programAllowlist] : undefined,
    allowNewPrograms: Boolean(spec.allowNewPrograms),
    mintLimits,
    expires: spec.expires,
    createdAt: new Date().toISOString(),
    revoked: false,
    revokedAt: null,
    revokeReason: null,
    spentLamports: '0',
    spentByMint: {},
    opCount: 0,
    operations: {},
  };
  createOnce(budgetPath(vaultRoot, spec.budgetId), record);
  appendAuditEntry(vaultRoot, {
    event: 'budget-created',
    budgetId: record.budgetId,
    agentId: record.agentId,
    wallet: record.wallet,
    network: record.network,
    maxTotalLamports: record.maxTotalLamports,
    maxOps: record.maxOps,
    expires: record.expires,
  });
  return record;
}

export function getBudget(vaultRoot, budgetId) {
  const record = readPrivate(budgetPath(vaultRoot, budgetId));
  if (record.schema !== AGENT_BUDGET_SCHEMA || record.budgetId !== budgetId) {
    throw new Error('Corrupt or mismatched agent budget');
  }
  return record;
}

export function revokeBudget(vaultRoot, budgetId, reason = 'owner-revoked') {
  const filePath = budgetPath(vaultRoot, budgetId);
  const record = getBudget(vaultRoot, budgetId);
  if (record.revoked) return record;
  record.revoked = true;
  record.revokedAt = new Date().toISOString();
  record.revokeReason = String(reason).slice(0, 200);
  atomicWritePrivate(filePath, record);
  appendAuditEntry(vaultRoot, {
    event: 'budget-revoked',
    budgetId: record.budgetId,
    agentId: record.agentId,
    wallet: record.wallet,
    network: record.network,
    reason: record.revokeReason,
  });
  return record;
}

export function authorizeAgentSpend(vaultRoot, budgetId, intent, { wallet, now = Math.floor(Date.now() / 1000) } = {}) {
  const b = getBudget(vaultRoot, budgetId);
  if (b.revoked) throw new Error(`Agent budget denied: budget "${budgetId}" is revoked`);
  if (now >= b.expires) throw new Error(`Agent budget denied: budget "${budgetId}" expired`);
  if (b.wallet !== wallet) throw new Error('Agent budget denied: wallet mismatch');
  if (b.network !== intent.network) throw new Error(`Agent budget denied: network "${intent.network}" != "${b.network}"`);
  if (!b.allowedActions.includes(intent.action)) {
    throw new Error(`Agent budget denied: action "${intent.action}" not permitted`);
  }
  if (intent.operationId && Object.hasOwn(b.operations, intent.operationId)) {
    throw new Error(`Agent budget denied: operationId "${intent.operationId}" already recorded`);
  }
  if (b.opCount >= b.maxOps) {
    throw new Error(`Agent budget denied: maxOps (${b.maxOps}) exhausted`);
  }
  const lamports = parseNonNegativeBigInt(intent.lamports ?? 0n, 'intent.lamports');
  const maxPerOp = BigInt(b.maxPerOpLamports);
  const maxTotal = BigInt(b.maxTotalLamports);
  const spent = BigInt(b.spentLamports);
  if (lamports > maxPerOp) {
    throw new Error(`Agent budget denied: ${lamports} lamports exceeds maxPerOpLamports ${maxPerOp}`);
  }
  if (spent + lamports > maxTotal) {
    throw new Error(`Agent budget denied: cumulative spend ${spent + lamports} exceeds maxTotalLamports ${maxTotal}`);
  }
  if (intent.action === 'deploy' || intent.action === 'upgrade' || intent.action === 'set-authority') {
    const hasAllow = Array.isArray(b.programAllowlist) && b.programAllowlist.length > 0;
    if (intent.programId) {
      if (hasAllow && !b.programAllowlist.includes(intent.programId)) {
        throw new Error(`Agent budget denied: program ${intent.programId} not in budget programAllowlist`);
      }
      if (!hasAllow && intent.action !== 'deploy') {
        throw new Error('Agent budget denied: upgrade/set-authority requires budget programAllowlist');
      }
      if (!hasAllow && intent.action === 'deploy' && !b.allowNewPrograms) {
        throw new Error('Agent budget denied: deploy requires programAllowlist or allowNewPrograms=true');
      }
    } else if (intent.action === 'deploy' && !b.allowNewPrograms) {
      throw new Error('Agent budget denied: deploying a new program requires allowNewPrograms=true');
    }
  }
  if (intent.action === 'spl-transfer') {
    const lim = b.mintLimits?.[intent.mint];
    if (!lim) throw new Error(`Agent budget denied: mint ${intent.mint} not authorized in budget`);
    const amount = parseNonNegativeBigInt(intent.tokenAmount, 'intent.tokenAmount');
    const prevMintSpent = BigInt(b.spentByMint?.[intent.mint] ?? '0');
    if (amount > BigInt(lim.maxPerOpAmount)) {
      throw new Error(`Agent budget denied: token amount ${amount} exceeds maxPerOpAmount ${lim.maxPerOpAmount}`);
    }
    if (prevMintSpent + amount > BigInt(lim.maxTotalAmount)) {
      throw new Error(`Agent budget denied: cumulative token spend exceeds maxTotalAmount ${lim.maxTotalAmount}`);
    }
  }
  return Object.freeze({
    budgetId: b.budgetId,
    agentId: b.agentId,
    remainingLamports: (maxTotal - spent - lamports).toString(),
    remainingOps: b.maxOps - b.opCount - 1,
  });
}

export function recordAgentSpend(vaultRoot, budgetId, { operationId, action, lamports = 0n, mint = null, tokenAmount = 0n, signature = null }) {
  const filePath = budgetPath(vaultRoot, budgetId);
  const b = getBudget(vaultRoot, budgetId);
  if (Object.hasOwn(b.operations, operationId)) return b;
  const addLamports = parseNonNegativeBigInt(lamports, 'lamports');
  b.spentLamports = (BigInt(b.spentLamports) + addLamports).toString();
  if (mint) {
    const addTokens = parseNonNegativeBigInt(tokenAmount, 'tokenAmount');
    const prev = BigInt(b.spentByMint[mint] ?? '0');
    b.spentByMint[mint] = (prev + addTokens).toString();
  }
  b.opCount += 1;
  b.operations[operationId] = {
    action,
    lamports: addLamports.toString(),
    mint,
    tokenAmount: mint ? parseNonNegativeBigInt(tokenAmount, 'tokenAmount').toString() : undefined,
    signature,
    recordedAt: new Date().toISOString(),
  };
  atomicWritePrivate(filePath, b);
  appendAuditEntry(vaultRoot, {
    event: 'budget-spend-recorded',
    budgetId: b.budgetId,
    agentId: b.agentId,
    operationId,
    action,
    lamports: addLamports.toString(),
    mint,
    signature,
  });
  return b;
}
