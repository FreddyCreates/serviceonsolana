# Devnet release and certification

**Status: PARTIAL until the deployment and certification scripts complete on devnet.** A source commit, build or test fixture is not network evidence.

Requirements: Node 22, Anchor 0.31.1 and compatible Solana SBF/CLI (Anchor 0.31.1 recommends Solana 2.1.0). Use a disposable devnet wallet for testing, and a persistent separate program keypair outside the checkout. Never put a seed, wallet keypair, or private RPC URL in Git. The deployment requires test SOL for the actual program rent and fees; the proof runner additionally requires at least 0.15 devnet SOL and funds three temporary actors with 0.025 SOL each. Do not use mainnet keys/funds.

```bash
solana-keygen new --outfile ~/.config/solana/services-devnet-program.json
# Use a separately created and funded devnet wallet.
export ANCHOR_WALLET="$HOME/.config/solana/services-devnet-wallet.json"
export SERVICE_PROGRAM_KEYPAIR="$HOME/.config/solana/services-devnet-program.json"
export ANCHOR_PROVIDER_URL=https://api.devnet.solana.com
DEVNET_DEPLOY=YES bash scripts/deploy-devnet.sh
DEVNET_CERTIFY=YES node client/certify-devnet.mjs
```

Deployment checks the full devnet genesis hash and refuses to overwrite an existing program. It modifies the local checkout's program ID to match the supplied keypair, compiles with Anchor, and records deployment/program output. Keep the private key backed up. For an existing deployment, verify the program ID and IDL manually instead of running the new-deployment script.

The certification runner registers a unique real WASM addition release, funds it with a separate backer, takes YES and NO positions, pays from a direct payer and a bounded delegated agent, verifies finalized program-owned receipt bytes, executes the release, checks duplicate-payment rejection, revokes the budget, reconciles exact revenue allocation and settles the winner after the chain deadline. It records finalized signatures with slots and explorer URLs as JSONL. It uses temporary in-memory test actors; interruption can leave test funds or positions inaccessible. Do not use this proof script with real assets. The proof exercises local WASM execution rather than remote HTTP hosting. Only a completed final record with actual verified signatures qualifies as DEVNET evidence.

Limitations: prediction measures gross paid fees, not independent demand; a related party may manipulate it. No pm-AMM integration, arbitrary service ABI, permissionless compute, USDC settlement or mainnet certification. A separate audit and legal review are required before real-money revenue-share offerings or prediction markets.

## Connected release runner

The GitHub workflow builds the SBF program and runs JS checks without signing secrets on the release branch. After review/merge, invoke the workflow manually from main with deploy=true. Create the protected GitHub environment solana-devnet with required reviewer and main branch restriction. Configure two separate owner-controlled devnet-only environment secrets DEVNET_DEPLOYER_JSON and DEVNET_PROGRAM_JSON containing Solana CLI keypair JSON, and optionally DEVNET_RPC_URL. Keep independent backups outside GitHub, fund the deployer with test SOL (actual program rent and fees plus certification balance). Never use a mainnet wallet or paste keys into chat. Deployment refuses existing addresses; do not replace a deployed program. Verification requires CLI deployment signature, finalized executable loader account and finalized loader interaction. This is not a byte-for-byte verification of the deployed binary. If CLI lacks a signature or verification is delayed, inspect the public deployment transaction separately; never automatically redeploy. Upload only public proof and no keypairs. The workflow does not automatically certify every market or oracle.
