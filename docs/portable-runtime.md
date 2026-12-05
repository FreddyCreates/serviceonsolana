# Portable service release protocol v1

The service PDA is a durable economic identity for a specific release, not a WASM processor. Its immutable SHA-256 identifies the executable bytes; frozen underwriting certificates represent contribution records, not unrestricted transferable equity. A compatible off-chain runner can recover the same module from a content-addressed store or a local mirror. Storage durability and proof of remote execution are not provided by this version.

The new host runs multiple operator-reviewed artifacts. Each must export run with up to eight signed i32 parameters and a signed i32 result, no host imports. Every invocation commits to the protocol domain, service address, module digest, ordered arguments and a 32-byte secret nonce. A finalized on-chain receipt is required before execution; repeat requests are permitted to recover deterministic results. Never use this ABI for side effects, secrets, trades or externally mutating APIs. A worker timeout and concurrency limit are not a hostile multi-tenant sandbox: WASM linear memory, compilation resource use and deployment-level rate limiting still require OS-level isolation. Only operator-reviewed modules may be configured.

## Run
Register a reviewed WASM module (same funding and forecast terms as the legacy CLI):
```
node client/cli.mjs register-wasm ./release.wasm PRICE CAP FUND_UNTIL MEASURE_UNTIL TARGET CREATOR_BPS
node client/cli.mjs fund SERVICE CAP
node client/cli.mjs release SERVICE
node client/cli.mjs pay-wasm SERVICE SHA256 '[97,8]'
```
For an owner-funded agent use agent-pay-wasm SERVICE SHA256 '[97,8]' NONCE_HEX BUDGET_OWNER after creating the existing service-scoped budget. Keep nonce private; retain it for retries. Use the printed JSON request including args, nonce and receipt to invoke the service.
Configure RELEASES_FILE as a JSON array of objects with service (PDA address) and artifact (operator-controlled filesystem path). Set PROGRAM_ID and SOLANA_RPC for the deployed program and cluster, then npm run start:portable. GET /v1/services discovers the local manifest, GET /v1/services/SERVICE/artifact downloads bytes, POST /v1/services/SERVICE/invoke validates the finalized receipt and executes. The manifest is not an on-chain discovery proof. Failed execution after payment is not automatically refunded.

## Hackathon wedge
Forecast whether a software release reaches a disclosed gross paid-call revenue target before a chain-clock deadline. Underwriting and prediction positions remain distinct. Existing prediction pools are parimutuel, not pm-AMM; creator/backer self-pay and wash payments can influence results. No claim of organic demand, independent attestation, audited security, or sponsor-bounty eligibility. Real-money market expansion requires manipulation mitigation, dispute/invalid-event policy, legal review of revenue-sharing and event contracts, and verified deployment. Demo on a test cluster: register artifact, fund it, place forecast, create budget, pay and verify receipt, invoke, reconcile fee counters, settle after deadline. No network transaction is certified by this change.

## Next release gates
- Content-addressed artifact replication and signed manifests; reproducible build provenance.
- OS-isolated WASM execution and fuel/memory limits; capability-scoped host functions for non-pure APIs.
- Stablecoin settlement and service-to-service payment graphs, owner budget revocation, recovery.
- Prediction market based on independently verifiable usage; resolution disputes, economic manipulation tests.
- Validator and devnet transaction evidence, web console, actual users, recorded demo.
