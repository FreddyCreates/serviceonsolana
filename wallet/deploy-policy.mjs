import { PublicKey } from '@solana/web3.js';
import { networks } from './network.mjs';

export const OWNER_POLICY_SCHEMA = 'coffer/owner-policy/v1';
export const VALID_ACTIONS = new Set([
  'deploy',
  'upgrade',
  'set-authority',
  'close-buffer',
  'spl-transfer',
  'sol-transfer',
]);

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const OP_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

export function isValidPubkey(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

export function parseNonNegativeBigInt(value, label) {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new Error(`${label} must be non-negative`);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative safe integer`);
    return BigInt(value);
  }
  if (typeof value === 'string' && /^(0|[1-9][0-9]{0,20})$/.test(value)) {
    return BigInt(value);
  }
  throw new Error(`Invalid ${label}`);
}

export function validateOperationId(opId) {
  if (typeof opId !== 'string' || !OP_ID_PATTERN.test(opId)) {
    throw new Error('Use a stable 8-64 character operationId ([a-zA-Z0-9_-])');
  }
  return opId;
}

export function validateOwnerPolicy(policy) {
  if (!policy || typeof policy !== 'object') throw new Error('Missing owner policy');
  if (policy.schema !== OWNER_POLICY_SCHEMA) throw new Error('Unsupported owner policy schema');
  if (typeof policy.policyId !== 'string' || !ID_PATTERN.test(policy.policyId)) {
    throw new Error('Invalid policyId');
  }
  if (!isValidPubkey(policy.wallet)) throw new Error('Invalid policy wallet address');
  if (!Array.isArray(policy.allowedNetworks) || policy.allowedNetworks.length === 0) {
    throw new Error('Policy must specify allowedNetworks');
  }
  for (const net of policy.allowedNetworks) {
    if (!Object.hasOwn(networks, net)) throw new Error(`Unsupported network in policy: ${net}`);
  }
  if (!Array.isArray(policy.allowedActions) || policy.allowedActions.length === 0) {
    throw new Error('Policy must specify allowedActions');
  }
  for (const act of policy.allowedActions) {
    if (!VALID_ACTIONS.has(act)) throw new Error(`Unsupported action in policy: ${act}`);
  }
  const maxSolPerOpLamports = parseNonNegativeBigInt(policy.maxSolPerOpLamports, 'maxSolPerOpLamports');
  if (maxSolPerOpLamports <= 0n) throw new Error('maxSolPerOpLamports must be positive');
  if (!Number.isSafeInteger(policy.expires) || policy.expires <= 0) {
    throw new Error('Policy must specify a positive unix timestamp expires');
  }
  if (policy.programAllowlist !== undefined) {
    if (!Array.isArray(policy.programAllowlist)) throw new Error('programAllowlist must be an array');
    for (const p of policy.programAllowlist) {
      if (!isValidPubkey(p)) throw new Error(`Invalid program ID in programAllowlist: ${p}`);
    }
  }
  if (policy.mintAllowlist !== undefined) {
    if (!Array.isArray(policy.mintAllowlist)) throw new Error('mintAllowlist must be an array');
    for (const m of policy.mintAllowlist) {
      if (!isValidPubkey(m)) throw new Error(`Invalid mint in mintAllowlist: ${m}`);
    }
  }
  if (policy.recipientAllowlist !== undefined) {
    if (!Array.isArray(policy.recipientAllowlist)) throw new Error('recipientAllowlist must be an array');
    for (const r of policy.recipientAllowlist) {
      if (!isValidPubkey(r)) throw new Error(`Invalid recipient in recipientAllowlist: ${r}`);
    }
  }
  return {
    ...policy,
    maxSolPerOpLamports,
  };
}

export function evaluateOwnerPolicy(policy, intent, { wallet, now = Math.floor(Date.now() / 1000) } = {}) {
  const p = validateOwnerPolicy(policy);
  if (!wallet || p.wallet !== wallet) {
    throw new Error('Policy denied: wallet mismatch');
  }
  if (now >= p.expires) {
    throw new Error('Policy denied: owner policy expired');
  }
  if (!p.allowedNetworks.includes(intent.network)) {
    throw new Error(`Policy denied: network "${intent.network}" not in allowedNetworks`);
  }
  if (!p.allowedActions.includes(intent.action)) {
    throw new Error(`Policy denied: action "${intent.action}" not in allowedActions`);
  }
  const lamports = parseNonNegativeBigInt(intent.lamports ?? 0n, 'intent.lamports');
  if (lamports > p.maxSolPerOpLamports) {
    throw new Error(`Policy denied: operation cost ${lamports} lamports exceeds maxSolPerOpLamports ${p.maxSolPerOpLamports}`);
  }
  if (intent.action === 'deploy') {
    const hasAllowlist = Array.isArray(p.programAllowlist) && p.programAllowlist.length > 0;
    if (intent.programId) {
      if (hasAllowlist && !p.programAllowlist.includes(intent.programId)) {
        throw new Error(`Policy denied: program ${intent.programId} not in programAllowlist`);
      }
      if (!hasAllowlist && !p.allowNewPrograms) {
        throw new Error('Policy denied: deploy requires programAllowlist or allowNewPrograms=true');
      }
    } else if (!p.allowNewPrograms) {
      throw new Error('Policy denied: deploying a new unpinned program requires allowNewPrograms=true');
    }
  }
  if (intent.action === 'upgrade' || intent.action === 'set-authority') {
    if (!intent.programId || !isValidPubkey(intent.programId)) {
      throw new Error('Policy denied: valid programId required');
    }
    if (!Array.isArray(p.programAllowlist) || !p.programAllowlist.includes(intent.programId)) {
      throw new Error(`Policy denied: program ${intent.programId} not in programAllowlist`);
    }
  }
  if (intent.action === 'set-authority') {
    if (intent.newAuthority === null && !p.allowRevokeAuthority) {
      throw new Error('Policy denied: revoking upgrade authority (making immutable) requires allowRevokeAuthority=true');
    }
    if (intent.newAuthority !== null && Array.isArray(p.recipientAllowlist) && p.recipientAllowlist.length > 0) {
      if (!p.recipientAllowlist.includes(intent.newAuthority)) {
        throw new Error(`Policy denied: new authority ${intent.newAuthority} not in recipientAllowlist`);
      }
    }
  }
  if (intent.action === 'spl-transfer') {
    if (!intent.mint || !isValidPubkey(intent.mint)) {
      throw new Error('Policy denied: valid mint required for spl-transfer');
    }
    if (Array.isArray(p.mintAllowlist) && p.mintAllowlist.length > 0 && !p.mintAllowlist.includes(intent.mint)) {
      throw new Error(`Policy denied: mint ${intent.mint} not in mintAllowlist`);
    }
    if (Array.isArray(p.recipientAllowlist) && p.recipientAllowlist.length > 0 && !p.recipientAllowlist.includes(intent.recipient)) {
      throw new Error(`Policy denied: recipient ${intent.recipient} not in recipientAllowlist`);
    }
  }
  return Object.freeze({
    policyId: p.policyId,
    wallet: p.wallet,
    network: intent.network,
    action: intent.action,
    lamports: lamports.toString(),
    expires: p.expires,
  });
}

export function requireConfirmation({ env = process.env, envKey, expected, label }) {
  const actual = env[envKey];
  if (actual !== expected) {
    throw new Error(`Explicit confirmation required: set ${envKey}=${expected} (${label})`);
  }
}

export function requireMainnetGuard({ network, operationId, wallet, policy, env = process.env }) {
  if (network !== 'mainnet-beta') return;
  if (!policy || !Array.isArray(policy.allowedNetworks) || !policy.allowedNetworks.includes('mainnet-beta')) {
    throw new Error('Mainnet refused: owner policy does not allow mainnet-beta');
  }
  const expected = `mainnet-beta:${operationId}:${wallet}`;
  if (env.SERVICES_CONFIRM_MAINNET_DEPLOY !== expected) {
    throw new Error(`Mainnet refused: explicit SERVICES_CONFIRM_MAINNET_DEPLOY=${expected} required`);
  }
}
