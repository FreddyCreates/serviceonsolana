import { createHash } from 'node:crypto';
import {
  PublicKey,
  SystemProgram,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from '@solana/web3.js';

export const BPF_LOADER_UPGRADEABLE_PROGRAM_ID = new PublicKey(
  'BPFLoaderUpgradeab1e11111111111111111111111'
);

export const SIZE_OF_PROGRAM = 36;
export const SIZE_OF_BUFFER_METADATA = 37;
export const SIZE_OF_PROGRAMDATA_METADATA = 45;
export const DEFAULT_WRITE_CHUNK_SIZE = 900;
export const DEFAULT_FEE_PER_SIG_LAMPORTS = 5000n;

export const sizeOfBuffer = (programLen) => SIZE_OF_BUFFER_METADATA + programLen;
export const sizeOfProgramData = (maxDataLen) => SIZE_OF_PROGRAMDATA_METADATA + maxDataLen;

export function programDataAddress(programId) {
  const pubkey = programId instanceof PublicKey ? programId : new PublicKey(programId);
  return PublicKey.findProgramAddressSync(
    [pubkey.toBuffer()],
    BPF_LOADER_UPGRADEABLE_PROGRAM_ID
  )[0];
}

export function validateElf(bytes) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new Error('Program binary must be a Buffer or Uint8Array');
  }
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 64) {
    throw new Error('Program binary too small to be a valid ELF');
  }
  // ELF magic: 0x7f 'E' 'L' 'F'
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    throw new Error('Program binary is not a valid ELF file (missing 0x7f ELF magic)');
  }
  const sha256 = createHash('sha256').update(buf).digest('hex');
  return { buf, sha256, length: buf.length };
}

export function initializeBufferIx(bufferPubkey, authorityPubkey) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(0, 0);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
    keys: [
      { pubkey: bufferPubkey, isSigner: false, isWritable: true },
      { pubkey: authorityPubkey, isSigner: false, isWritable: false },
    ],
    data,
  });
}

export function writeBufferIx(bufferPubkey, authorityPubkey, offset, chunk) {
  const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  const data = Buffer.alloc(4 + 4 + 8 + bytes.length);
  data.writeUInt32LE(1, 0);
  data.writeUInt32LE(offset, 4);
  data.writeBigUInt64LE(BigInt(bytes.length), 8);
  bytes.copy(data, 16);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
    keys: [
      { pubkey: bufferPubkey, isSigner: false, isWritable: true },
      { pubkey: authorityPubkey, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export function deployWithMaxDataLenIx({
  payer,
  programData,
  programId,
  buffer,
  authority,
  maxDataLen,
}) {
  const data = Buffer.alloc(4 + 8);
  data.writeUInt32LE(2, 0);
  data.writeBigUInt64LE(BigInt(maxDataLen), 4);
  const keys = [
    { pubkey: payer, isSigner: true, isWritable: true },
    { pubkey: programData, isSigner: false, isWritable: true },
    { pubkey: programId, isSigner: false, isWritable: true },
    { pubkey: buffer, isSigner: false, isWritable: true },
    { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];
  if (authority) {
    keys.push({ pubkey: authority, isSigner: true, isWritable: false });
  }
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
    keys,
    data,
  });
}

export function upgradeIx({ programData, programId, buffer, spill, authority }) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(3, 0);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
    keys: [
      { pubkey: programData, isSigner: false, isWritable: true },
      { pubkey: programId, isSigner: false, isWritable: true },
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: spill, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export function setAuthorityIx({ account, currentAuthority, newAuthority = null }) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(4, 0);
  const keys = [
    { pubkey: account, isSigner: false, isWritable: true },
    { pubkey: currentAuthority, isSigner: true, isWritable: false },
  ];
  if (newAuthority) {
    keys.push({ pubkey: newAuthority, isSigner: false, isWritable: false });
  }
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
    keys,
    data,
  });
}

export function closeIx({ closeAccount, recipient, authority = null, programId = null }) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(5, 0);
  const keys = [
    { pubkey: closeAccount, isSigner: false, isWritable: true },
    { pubkey: recipient, isSigner: false, isWritable: true },
  ];
  if (authority) {
    keys.push({ pubkey: authority, isSigner: true, isWritable: false });
  }
  if (programId) {
    keys.push({ pubkey: programId, isSigner: false, isWritable: true });
  }
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE_PROGRAM_ID,
    keys,
    data,
  });
}

export async function estimateDeployCost(connection, {
  elfBytes,
  maxDataLen,
  mode = 'deploy',
  chunkSize = DEFAULT_WRITE_CHUNK_SIZE,
  feePerSignatureLamports = DEFAULT_FEE_PER_SIG_LAMPORTS,
}) {
  if (!Number.isSafeInteger(elfBytes) || elfBytes < 64) {
    throw new Error('elfBytes must be a valid integer >= 64');
  }
  const effectiveMaxLen = maxDataLen ?? elfBytes;
  if (!Number.isSafeInteger(effectiveMaxLen) || effectiveMaxLen < elfBytes) {
    throw new Error('maxDataLen must be >= elfBytes');
  }
  if (mode !== 'deploy' && mode !== 'upgrade') {
    throw new Error('mode must be "deploy" or "upgrade"');
  }
  const feePerSig = BigInt(feePerSignatureLamports);
  const chunkCount = Math.ceil(elfBytes / chunkSize);

  const [programRent, programDataRent, bufferRent] = await Promise.all([
    connection.getMinimumBalanceForRentExemption(SIZE_OF_PROGRAM),
    connection.getMinimumBalanceForRentExemption(sizeOfProgramData(effectiveMaxLen)),
    connection.getMinimumBalanceForRentExemption(sizeOfBuffer(elfBytes)),
  ]);

  const programRentLamports = BigInt(programRent);
  const programDataRentLamports = BigInt(programDataRent);
  const bufferRentLamports = BigInt(bufferRent);

  // Signatures:
  // - create + init buffer: 2 signers (payer + buffer)
  // - write chunks: chunkCount * 1 signer
  // - deploy tx: 2 signers (payer + program) OR upgrade tx: 1 signer (payer/authority)
  const totalSignatures = 2n + BigInt(chunkCount) + (mode === 'deploy' ? 2n : 1n);
  const estimatedFeeLamports = totalSignatures * feePerSig;

  const peakRequiredLamports = mode === 'deploy'
    ? bufferRentLamports + programRentLamports + programDataRentLamports + estimatedFeeLamports
    : bufferRentLamports + estimatedFeeLamports;

  const netCostLamports = mode === 'deploy'
    ? programRentLamports + programDataRentLamports + estimatedFeeLamports
    : estimatedFeeLamports;

  return {
    mode,
    elfBytes,
    maxDataLen: effectiveMaxLen,
    chunkSize,
    chunkCount,
    programRentLamports: programRentLamports.toString(),
    programDataRentLamports: programDataRentLamports.toString(),
    bufferRentLamports: bufferRentLamports.toString(),
    estimatedFeeLamports: estimatedFeeLamports.toString(),
    peakRequiredLamports: peakRequiredLamports.toString(),
    netCostLamports: netCostLamports.toString(),
    peakRequiredSol: (Number(peakRequiredLamports) / 1e9).toFixed(9),
    netCostSol: (Number(netCostLamports) / 1e9).toFixed(9),
  };
}
