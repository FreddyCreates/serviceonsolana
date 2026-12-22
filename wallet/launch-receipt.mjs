import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createOnce } from './vault.mjs';
import { assertNoSecretFields } from './audit-log.mjs';

export const LAUNCH_RECEIPT_SCHEMA = 'coffer/launch-receipt/v1';

export function buildLaunchReceipt(fields) {
  assertNoSecretFields(fields, 'launchReceipt');
  const receipt = {
    schema: LAUNCH_RECEIPT_SCHEMA,
    timestamp: new Date().toISOString(),
    operationId: fields.operationId,
    network: fields.network,
    genesisHash: fields.genesisHash,
    action: fields.action,
    wallet: fields.wallet,
    programId: fields.programId ?? null,
    programDataAddress: fields.programDataAddress ?? null,
    bufferAddress: fields.bufferAddress ?? null,
    upgradeAuthority: fields.upgradeAuthority ?? null,
    elfSha256: fields.elfSha256 ?? null,
    elfBytes: fields.elfBytes ?? null,
    maxDataLen: fields.maxDataLen ?? null,
    mint: fields.mint ?? null,
    recipient: fields.recipient ?? null,
    tokenAmount: fields.tokenAmount ?? null,
    signature: fields.signature,
    signatures: fields.signatures ?? { final: fields.signature },
    slot: fields.slot ?? null,
    confirmationStatus: fields.confirmationStatus ?? null,
    costs: fields.costs ?? null,
    policyId: fields.policyId ?? null,
    budgetId: fields.budgetId ?? null,
  };
  assertNoSecretFields(receipt, 'launchReceipt');
  return receipt;
}

export function writeLaunchReceipt(destinationPath, receipt) {
  assertNoSecretFields(receipt, 'launchReceipt');
  if (receipt.schema !== LAUNCH_RECEIPT_SCHEMA) {
    throw new Error('Invalid launch receipt schema');
  }
  const abs = resolve(destinationPath);
  mkdirSync(dirname(abs), { recursive: true });
  createOnce(abs, receipt);
  return abs;
}
