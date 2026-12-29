import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { WalletVault, readPrivate } from '../wallet/vault.mjs';
import { verifyAuditLog, readAuditLog } from '../wallet/audit-log.mjs';
import { createBudget, getBudget, revokeBudget } from '../wallet/agent-budget.mjs';
import {
  estimateProgramDeploy,
  deployProgram,
  upgradeProgram,
  setUpgradeAuthority,
  closeBuffer,
  reconcileDeployOperation,
} from '../wallet/deploy-signer.mjs';
import { transferSplToken, reconcileSplTransfer } from '../wallet/spl-transfer.mjs';

const out = (v) => console.log(JSON.stringify(v, null, 2));

function readPassphraseStdin() {
  if (process.stdin.isTTY) {
    throw new Error('Pipe passphrase via stdin (never pass passphrases as CLI arguments)');
  }
  const raw = readFileSync(0);
  let end = raw.length;
  while (end && (raw[end - 1] === 10 || raw[end - 1] === 13)) end--;
  const pass = Buffer.from(raw.subarray(0, end));
  raw.fill(0);
  return pass;
}

function parseFlags(args) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      pos.push(a);
    }
  }
  return { flags, pos };
}

function loadJsonFile(path) {
  if (!path) throw new Error('Missing required JSON file path');
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { flags, pos } = parseFlags(rest);
  const vaultRoot = process.env.SERVICES_WALLET_HOME || join(homedir(), '.services-wallets');
  const rpc = flags.rpc || process.env.SERVICES_SOLANA_RPC || undefined;

  if (!command || command === 'help' || command === '--help') {
    console.log([
      'Coffer Deploy & Treasury Signer CLI',
      'Usage:',
      '  node client/coffer-deploy.mjs estimate <network> <soPath> [--max-len N] [--mode deploy|upgrade] [--rpc URL]',
      '  node client/coffer-deploy.mjs deploy <network> <walletId> <opId> <soPath> --policy FILE --backup FILE [--max-len N] [--budget ID] [--receipt FILE] [--rpc URL]',
      '  node client/coffer-deploy.mjs upgrade <network> <walletId> <opId> <programId> <soPath> --policy FILE --backup FILE [--budget ID] [--receipt FILE] [--rpc URL]',
      '  node client/coffer-deploy.mjs set-authority <network> <walletId> <opId> <programId> <newAuthority|IMMUTABLE> --policy FILE --backup FILE [--budget ID] [--receipt FILE] [--rpc URL]',
      '  node client/coffer-deploy.mjs close-buffer <network> <walletId> <opId> <bufferAddress> --policy FILE --backup FILE [--recipient ADDR] [--budget ID] [--receipt FILE] [--rpc URL]',
      '  node client/coffer-deploy.mjs status <network> <walletId> <opId> [--type deploy|spl] [--rpc URL]',
      '  node client/coffer-deploy.mjs spl-transfer <network> <walletId> <opId> <mint> <recipient> <amount> <decimals> --policy FILE --backup FILE [--create-ata] [--budget ID] [--receipt FILE] [--rpc URL]',
      '  node client/coffer-deploy.mjs budget create <specJsonFile>',
      '  node client/coffer-deploy.mjs budget inspect <budgetId>',
      '  node client/coffer-deploy.mjs budget revoke <budgetId> [--reason TEXT]',
      '  node client/coffer-deploy.mjs audit verify',
      '  node client/coffer-deploy.mjs audit list',
    ].join('\n'));
    return;
  }

  if (command === 'estimate') {
    const [network, soPath] = pos;
    const res = await estimateProgramDeploy({
      network,
      soPath,
      maxDataLen: flags['max-len'] ? Number(flags['max-len']) : undefined,
      mode: flags.mode || 'deploy',
      rpc,
    });
    out(res);
    return;
  }

  const vault = new WalletVault(vaultRoot);

  if (command === 'audit') {
    const [sub] = pos;
    if (sub === 'verify') {
      out(verifyAuditLog(vault.root));
      return;
    }
    if (sub === 'list') {
      out(readAuditLog(vault.root));
      return;
    }
    throw new Error('Unknown audit subcommand (use verify or list)');
  }

  if (command === 'budget') {
    const [sub, arg] = pos;
    if (sub === 'create') {
      out(createBudget(vault.root, loadJsonFile(arg)));
      return;
    }
    if (sub === 'inspect') {
      out(getBudget(vault.root, arg));
      return;
    }
    if (sub === 'revoke') {
      out(revokeBudget(vault.root, arg, flags.reason || 'owner-revoked'));
      return;
    }
    throw new Error('Unknown budget subcommand (use create, inspect, or revoke)');
  }

  if (command === 'status') {
    const [network, id, operationId] = pos;
    if (flags.type === 'spl') {
      out(await reconcileSplTransfer({ vault, network, id, operationId, rpc }));
    } else {
      out(await reconcileDeployOperation({ vault, network, id, operationId, rpc }));
    }
    return;
  }

  if (command === 'deploy') {
    const [network, id, operationId, soPath] = pos;
    const policy = readPrivate(flags.policy);
    const pass = readPassphraseStdin();
    out(await deployProgram({
      vault,
      network,
      id,
      operationId,
      soPath,
      maxDataLen: flags['max-len'] ? Number(flags['max-len']) : undefined,
      policy,
      budgetId: flags.budget || null,
      backup: flags.backup,
      pass,
      rpc,
      receiptPath: flags.receipt || null,
    }));
    return;
  }

  if (command === 'upgrade') {
    const [network, id, operationId, programId, soPath] = pos;
    const policy = readPrivate(flags.policy);
    const pass = readPassphraseStdin();
    out(await upgradeProgram({
      vault,
      network,
      id,
      operationId,
      programId,
      soPath,
      policy,
      budgetId: flags.budget || null,
      backup: flags.backup,
      pass,
      rpc,
      receiptPath: flags.receipt || null,
    }));
    return;
  }

  if (command === 'set-authority') {
    const [network, id, operationId, programId, newAuthArg] = pos;
    const newAuthority = newAuthArg === 'IMMUTABLE' ? null : newAuthArg;
    const policy = readPrivate(flags.policy);
    const pass = readPassphraseStdin();
    out(await setUpgradeAuthority({
      vault,
      network,
      id,
      operationId,
      programId,
      newAuthority,
      policy,
      budgetId: flags.budget || null,
      backup: flags.backup,
      pass,
      rpc,
      receiptPath: flags.receipt || null,
    }));
    return;
  }

  if (command === 'close-buffer') {
    const [network, id, operationId, bufferAddress] = pos;
    const policy = readPrivate(flags.policy);
    const pass = readPassphraseStdin();
    out(await closeBuffer({
      vault,
      network,
      id,
      operationId,
      bufferAddress,
      recipient: flags.recipient || null,
      policy,
      budgetId: flags.budget || null,
      backup: flags.backup,
      pass,
      rpc,
      receiptPath: flags.receipt || null,
    }));
    return;
  }

  if (command === 'spl-transfer') {
    const [network, id, operationId, mint, recipient, amount, decimalsStr] = pos;
    const policy = readPrivate(flags.policy);
    const pass = readPassphraseStdin();
    out(await transferSplToken({
      vault,
      network,
      id,
      operationId,
      mint,
      recipient,
      amount,
      decimals: Number(decimalsStr),
      createDestinationAta: Boolean(flags['create-ata']),
      policy,
      budgetId: flags.budget || null,
      backup: flags.backup,
      pass,
      rpc,
      receiptPath: flags.receipt || null,
    }));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((err) => {
  console.error('Coffer deploy operation failed (no automatic retry): ' + String(err.message).slice(0, 200));
  process.exitCode = 1;
});
