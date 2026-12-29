# Services on Solana

**Programmable software, financial services, wallets and compute infrastructure.**

Services on Solana is an independent protocol and runtime for software businesses, developers and intelligent agents. Coffer provides a consumer financial workspace; SENDA provides commercial financial APIs; CYBER_DEX supplies Ethereum liquidity intelligence.

| Product | Scope |
| --- | --- |
| Software services | Portable WASM, artifact lineage and receipt-bound execution |
| Compute fabric | Workloads, distributed compute grid and benchmark tools |
| Wallets | Persistent identity, recovery and wallet-authorized payments |
| Markets | Social trading, prediction discovery and path-dependent contracts |
| Software capital | Experimental underwriting and revenue-share program |
| Developer APIs | Reusable business and financial calculation services |

[Wallet architecture](docs/wallet-platform.md) · [Runtime](docs/portable-runtime.md) · [Compute fabric](docs/compute-fabric.md) · [Path markets](docs/path-markets.md) · [SENDA](https://github.com/ItsNotAILABS/Senda) · [CYBER_DEX](https://github.com/FreddyCreates/Cyber_Dex).

The original shipping-carton WASM remains a historical receipt-verification fixture, not the platform's product identity. Network execution and financial features require individual certification; source code is not proof of settlement.

## Architecture

A service account binds creator, SHA-256 of a WASM release, price per invocation, underwriting cap, creator cut, funding deadline and revenue target. The runtime serves the module and advertises its digest. Clients can download and rerun this pure function independently. The digest identifies bytes. It does not attest to remote host behavior or guarantee artifact availability.

| Action | Money and authority |
| --- | --- |
| Fund | One lamport buys one base unit of a frozen SPL certificate. The immutable position PDA records entitlements. Failed raises refund principal after the funding deadline. Certificates are nontransferable and can remain visible after refunds. |
| Launch | Reaching the cap opens paid calls and lets the creator withdraw committed capital once. This version funds a registered release. Independent milestone acceptance is future work. |
| Buy a call | The signer pays the fixed SOL price and receipt rent. The receipt PDA binds service, payer and a commitment to the input and a random private nonce. The same commitment cannot be charged to that payer twice. |
| Delegate | Owner escrows SOL for one agent and one service until an expiry. Only the delegate can charge the budget. The delegate pays network fees and receipt rent separately. Owner revocation closes the budget and returns its balance. |
| Claim | The creator takes the disclosed basis-point share of cumulative fees. Backers withdraw their cumulative pro-rata entitlement less previous payouts. Integer division leaves residual lamports in the account. |
| Predict | Stake YES or NO before funding closes and before the first fee. The observable outcome is whether gross paid-call fees reach the target strictly before the measurement deadline. Fees after that deadline still accrue to owners. |
| Settle | After the measurement deadline, winning stakes divide the combined pools pro rata. A failed raise or empty side refunds stakes. The contract uses its fee counter and chain clock. Settlement has no operator vote or dispute window. |

The creator and backers can purchase their own calls. The market therefore measures **gross fees paid**, including related-party payments. It cannot establish independent customers, successful delivery or organic demand. Gross-fee manipulation is a material risk for a funded market. This version has no pm-AMM integration.

## Run

Node 22+ runs the dependency-free HTTP runtime and WASM tests:

    npm run build:wasm
    npm test

For Solana development install Anchor 0.31.1, a compatible Solana SBF toolchain and a funded test wallet. In a fresh checkout, generate a local program keypair with an initial build, sync the program address to that keypair, then rebuild. Keep deployment keys outside source control.

    anchor build
    anchor keys sync
    anchor build
    npm --prefix client install
    anchor test

The validator test uses fresh ledger state. It registers, funds, predicts, pays, validates the finalized receipt, claims, and checks repeat charge / repeat withdrawal rejection. Anchor.toml lists an initial development address. Record the actual program address from the generated IDL after key sync.

### CLI

Set ANCHOR_PROVIDER_URL and ANCHOR_WALLET for the target cluster and signer. Every value-changing command sends a signed transaction. Use integer lamports, Unix seconds and basis points.

    node client/cli.mjs register PRICE CAP FUND_UNTIL MEASURE_UNTIL TARGET CREATOR_BPS
    node client/cli.mjs predict SERVICE yes STAKE
    node client/cli.mjs fund SERVICE AMOUNT
    node client/cli.mjs release SERVICE
    node client/cli.mjs pay SERVICE 97 8
    node client/cli.mjs budget SERVICE AGENT LIMIT EXPIRES
    node client/cli.mjs agent-pay SERVICE 97 8 NONCE_HEX BUDGET_OWNER
    node client/cli.mjs revoke SERVICE AGENT
    node client/cli.mjs fees SERVICE
    node client/cli.mjs claim SERVICE
    node client/cli.mjs settle SERVICE

A payment prints the nonce and receipt address to the caller before submission so a timeout can be reconciled. Keep that output private. Retrying the HTTP request with the same values recomputes the same pure result. For a new paid invocation use a fresh nonce.

    PROGRAM_ID=... SERVICE_ADDRESS=... SOLANA_RPC=... npm run start:legacy

GET /manifest exposes the release details. POST the JSON from the successful pay command to /calls/cartons. The server checks program ownership, discriminators, service binding, release hash, request commitment and price at finalized commitment. An unavailable RPC returns 503. An unmatched receipt returns 402.

## Release evidence

| Surface | Status | Evidence or remaining verification |
| --- | --- | --- |
| Carton WASM and receipt verifier | Locally verified | npm test exercises the real module, digest and input binding, wrong program, missing receipts and wrong price using synthetic account bytes. |
| Solana finance and delegated spending | PARTIAL | Anchor source and signing CLI included. No SBF build, validator run or devnet transaction certified in the authoring environment. |
| Hackathon submission | PARTIAL | Main-track concept and test path included. Public network proof, public endpoint, usage measurements and demo video outstanding. |
| Multi-service ecosystem | PARTIAL | Separate accounts per creator and module digest. The host currently serves the cartons ABI. Discovery, arbitrary module sandboxing, resilient artifact storage and multi-service composition are future work. |

Official event: https://hackathons.solana.com/hackathons/perps-and-prediction-markets

## Portable release host (v1)

The existing carton endpoint remains supported. The portable host adds multiple reviewed WASM releases, independent receipt-bound invocation and a generic signing CLI. See [protocol and runbook](docs/portable-runtime.md). Source implementation is PARTIAL pending test and devnet certification; local configuration is not a verified decentralized registry.

## Devnet deployment and certification

Use [the devnet release runbook](docs/devnet-release.md) to compile, deploy with a persistent program keypair and execute an end-to-end test with distinct signers. The new runner refuses non-devnet genesis hashes and records finalized signatures and slots. No actual deployment is claimed until the commands succeed.

## Free service workspace

Run `npm run start:storefront` (Node 22), then open the local port 8080. Eight free APIs work without a wallet. Discover tools, run them, view request examples, and prepare a downloadable WASM release draft. Optional `PAID_RUNTIME_URL` connects read-only configured service discovery. See [storefront guide](docs/storefront.md). The public storefront is not yet deployed and does not submit payments.

## Persistent wallet SDK

See [wallet platform](docs/wallet-platform.md) for the owner-side encrypted wallet provisioning, backup/restore, balance, history and native SOL transfer CLI. Wallet keys live outside runtime lifecycles. Mainnet-compatible source is PARTIAL and not certified for customer funds; banking and trading integrations are not live.

## Call for Wallets gateway

See [funding and trading gateway](docs/call-for-wallets.md) for Transak sessions, Jupiter market reads and the owner-authorized pm-AMM devnet swap runner. These are source implementations pending provider/network certification. No real-fund or sponsor traction claims.

## Social trading desk

Open `/trade` on the storefront. Read venue books and prediction events, sign public ideas with Phantom, follow traders locally and review independent exposure limits. See [social trading guide](docs/social-trading.md). No browser orders or verified performance leaderboard yet.

## Path markets

Open `/paths` for the nine-outcome trajectory and three-outcome sampled barrier scenario workbench. Anchor source adds finite-expiry collateral pools and deterministic settlement; see [path markets](docs/path-markets.md). Devnet deployment and validator tests are unverified; perp path plans do not execute orders.

## Oracle path markets and finalized registry

Pyth SOL/USD modes and a finalized devnet registry are added in source. See [oracle release](docs/oracle-path-release.md) for verified-account conditions, keeper requirements and remaining certification.

## Hackathon app deployment

The Dockerfile installs pinned direct dependencies, builds the browser wallet bundle, runs JS tests and serves the storefront by default. `npm start` now starts the storefront; `npm run start:legacy` retains the original HTTP WASM service. `/paths` supports browser-signed devnet stake/finalize/claim with Phantom, pinned devnet RPC, verified registry, message integrity check and a local pre-broadcast signature journal. No browser actions without a deployed PATH_PROGRAM_ID. Browser bundle and deployment are not yet certified. Missing local storage fails closed. Cross-tab concurrent operations and cross-device journal recovery remain outstanding.

## Coffer — Markets in motion

The Vercel entry now opens the mainnet-oriented animated terminal; `/services` preserves the free service catalog, `/social` and `/paths` preserve their workspaces. Real provider session samples, JLP AUM, wallet balance and position cards replace decorative financial data. See [submission and evidence pack](docs/hackathon-submission.md). Financial writes remain gated; no network trade is certified by a UI build.

## Developer finance

[Fee, FX and treasury allocation APIs](docs/finance-api.md) extend the existing free service catalog. Deterministic arithmetic only; no financial execution.

## Senda and Coffer ecosystem

This repository is part of the Senda and Coffer ecosystem on Solana mainnet-beta. The map of the products, repositories, and product rules is in [ECOSYSTEM.md](./ECOSYSTEM.md), with a machine-readable copy in [senda.ecosystem.json](./senda.ecosystem.json).

- Live app: [senda.pocketnova.app](https://senda.pocketnova.app) · [senda-ai.xyz](https://senda-ai.xyz) · [senda-ai.trade](https://senda-ai.trade)
- Senda preview: [senda-next.vercel.app](https://senda-next.vercel.app) · Senda V2 preview: [senda-v2.vercel.app](https://senda-v2.vercel.app)
- Agent Desk (agent trading terminal, Senda Agent Kit): [senda-agent-desk.vercel.app](https://senda-agent-desk.vercel.app)
- Ferry (cross-chain routing): [ferry.senda-ai.xyz](https://ferry.senda-ai.xyz) · Coffer: [coffer.pocketnova.app](https://coffer.pocketnova.app)
- Rules: Senda features work without API keys (keys are optional upgrades); mainnet-beta only, with devnet code in `/devnet`. See [ECOSYSTEM.md](./ECOSYSTEM.md).
