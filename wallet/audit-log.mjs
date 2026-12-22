import { createHash } from 'node:crypto';
import { openSync, writeFileSync, fsyncSync, closeSync, readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { privateDir } from './vault.mjs';

export const AUDIT_SCHEMA = 'coffer/audit-entry/v1';
const GENESIS_HASH = '0'.repeat(64);
const FORBIDDEN_KEYS = new Set([
  'seed', 'secretKey', 'secret', 'passphrase', 'password', 'privateKey',
  'mnemonic', 'ciphertext', 'rawKey', 'keypair', 'salt', 'tag', 'iv'
]);

export function assertNoSecretFields(value, path = 'root') {
  if (value === null || value === undefined || typeof value !== 'object') return;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    throw new Error(`Refusing binary secret buffer in ${path}`);
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertNoSecretFields(value[i], `${path}[${i}]`);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k) || /passphrase|secret|private.?key|mnemonic/i.test(k)) {
      throw new Error(`Refusing forbidden secret field "${k}" in ${path}`);
    }
    assertNoSecretFields(v, `${path}.${k}`);
  }
}

function canonicalJson(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(obj).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

function hashEntry(entryWithoutHash) {
  return createHash('sha256').update(canonicalJson(entryWithoutHash)).digest('hex');
}

export function auditLogPath(vaultRoot) {
  return join(privateDir(join(vaultRoot, 'audit')), 'audit-log.ndjson');
}

function checkPrivateLogFile(filePath) {
  const stat = lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) {
    throw new Error('Unsafe audit log file permissions');
  }
}

export function readAuditLog(vaultRoot) {
  const filePath = auditLogPath(vaultRoot);
  let raw;
  try {
    checkPrivateLogFile(filePath);
    raw = readFileSync(filePath, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const lines = raw.split('\n').filter(l => l.trim().length > 0);
  return lines.map((line, idx) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`Corrupt audit log entry at line ${idx + 1}`);
    }
  });
}

export function verifyAuditLog(vaultRoot) {
  const entries = readAuditLog(vaultRoot);
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.schema !== AUDIT_SCHEMA) {
      return { valid: false, count: entries.length, brokenAt: i, reason: 'schema mismatch' };
    }
    if (entry.seq !== i + 1) {
      return { valid: false, count: entries.length, brokenAt: i, reason: 'sequence mismatch' };
    }
    if (entry.prevHash !== expectedPrev) {
      return { valid: false, count: entries.length, brokenAt: i, reason: 'prevHash mismatch' };
    }
    const { entryHash, ...body } = entry;
    const computed = hashEntry(body);
    if (entryHash !== computed) {
      return { valid: false, count: entries.length, brokenAt: i, reason: 'entryHash mismatch' };
    }
    expectedPrev = entryHash;
  }
  return { valid: true, count: entries.length, headHash: expectedPrev };
}

export function appendAuditEntry(vaultRoot, event) {
  assertNoSecretFields(event, 'auditEvent');
  const filePath = auditLogPath(vaultRoot);
  const existing = readAuditLog(vaultRoot);
  const prevHash = existing.length > 0 ? existing[existing.length - 1].entryHash : GENESIS_HASH;
  const seq = existing.length + 1;
  const body = {
    schema: AUDIT_SCHEMA,
    seq,
    timestamp: new Date().toISOString(),
    prevHash,
    ...event,
  };
  const entryHash = hashEntry(body);
  const full = { ...body, entryHash };
  const fd = openSync(filePath, 'a', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(full) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return full;
}
