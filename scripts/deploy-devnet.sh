#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${ANCHOR_WALLET:?Set path to a funded devnet deployment wallet}"
: "${SERVICE_PROGRAM_KEYPAIR:?Set path to your persistent program keypair outside the repository}"
[[ "${DEVNET_DEPLOY:-}" == YES ]] || { echo 'Set DEVNET_DEPLOY=YES to authorize new devnet deployment'; exit 2; }
for cmd in solana solana-keygen anchor node npm; do command -v "$cmd" >/dev/null || { echo "Missing $cmd"; exit 2; }; done
export ANCHOR_PROVIDER_URL="${ANCHOR_PROVIDER_URL:-https://api.devnet.solana.com}"
export ANCHOR_WALLET="$(realpath "$ANCHOR_WALLET")"
SERVICE_PROGRAM_KEYPAIR="$(realpath "$SERVICE_PROGRAM_KEYPAIR")"
[[ -f "$ANCHOR_WALLET" && -f "$SERVICE_PROGRAM_KEYPAIR" ]] || exit 2
[[ "$SERVICE_PROGRAM_KEYPAIR" != "$ANCHOR_WALLET" ]] || { echo 'Use separate wallet and program keypairs'; exit 2; }
[[ "$SERVICE_PROGRAM_KEYPAIR" != "$PWD/"* && "$ANCHOR_WALLET" != "$PWD/"* ]] || { echo 'Keep signing keys outside the checkout'; exit 2; }
GENESIS=$(solana --url "$ANCHOR_PROVIDER_URL" genesis-hash)
[[ "$GENESIS" == 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' ]] || { echo 'Not known devnet; refusing'; exit 2; }
PROGRAM_ID=$(solana-keygen pubkey "$SERVICE_PROGRAM_KEYPAIR")
export PROGRAM_ID
node --input-type=module <<'NODE'
import {readFileSync,writeFileSync} from 'node:fs';
const id=process.env.PROGRAM_ID;
const response=await fetch(process.env.ANCHOR_PROVIDER_URL,{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(10000),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getAccountInfo',params:[id,{commitment:'finalized',encoding:'base64'}]})});
const body=await response.json();
if(!response.ok||body.error||!body.result||!Object.hasOwn(body.result,'value'))throw Error('Cannot verify program address availability');
if(body.result.value!==null)throw Error('Program address already exists; refusing overwrite. Use separate upgrade review.');
for(const path of ['Anchor.toml','programs/service_stake/src/lib.rs']){
 let text=readFileSync(path,'utf8');
 const pattern=path.endsWith('.rs')?/declare_id!\("[1-9A-HJ-NP-Za-km-z]+"\)/g:/service_stake = "[1-9A-HJ-NP-Za-km-z]+"/g;
 if(!pattern.test(text))throw Error('Missing program ID declaration in '+path);
 text=text.replace(pattern,path.endsWith('.rs')?'declare_id!("'+id+'")':'service_stake = "'+id+'"');
 writeFileSync(path,text);
}
NODE
mkdir -p target/deploy evidence
install -m 600 "$SERVICE_PROGRAM_KEYPAIR" target/deploy/service_stake-keypair.json
npm install --no-audit --no-fund
npm run build:wasm
npm test
npm --prefix client install
bash scripts/resolve-sbf-lock.sh
anchor build
node --input-type=module -e 'import fs from "node:fs";if(JSON.parse(fs.readFileSync("target/idl/service_stake.json")).address!==process.env.PROGRAM_ID)throw Error("IDL address mismatch")'
# Use explicit cluster and explicit signer; retain raw deployment evidence privately.
solana --url "$ANCHOR_PROVIDER_URL" --keypair "$ANCHOR_WALLET" program deploy target/deploy/service_stake.so --program-id "$SERVICE_PROGRAM_KEYPAIR" --output json > evidence/deployment.json
solana --url "$ANCHOR_PROVIDER_URL" program show "$PROGRAM_ID" --output json > evidence/program.json
node scripts/verify-devnet.mjs
echo "Finalized devnet deployment verified: $PROGRAM_ID"
echo 'Run DEVNET_CERTIFY=YES node client/certify-devnet.mjs to verify end-to-end behavior.'
