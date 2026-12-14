# Coffer Intelligence API

A developer-facing, authenticated computational service for Solana diagnostics, exact integer treasury scenarios, software integrity, and recursively delegated compute. Node.js 22.16+; no external dependencies or signing wallets for the API itself. No payment, token issuance, trade execution or network transaction submission.

## Run

From the repository root:

    export COFFER_INTELLIGENCE_KEY="$(openssl rand -hex 32)"
    export COFFER_MISSION_DB=/private/persistent/path/coffer-missions.sqlite
    npm run start:intelligence

Use a private writable database directory. The server binds 127.0.0.1:8791 by default. `PORT`, `COFFER_BIND`, `COFFER_MAINNET_RPC_URL` and `COFFER_DEVNET_RPC_URL` are operator settings. RPC overrides must be HTTPS; the genesis hash is checked on every chain operation. The public endpoints may not provide all optional concentration data. Never expose provider secrets. Remote deployments require TLS, a persistent volume, admission/rate limits, tenant isolation and monitoring. This release is a single-operator service, not a multi-tenant cloud gateway. SQLite is experimental in Node 22.

GET `/v1/intelligence` lists operations. POST the same path with Authorization: Bearer, Content-Type: application/json and `{ "op": "...", "input": {...} }`. The response has schema, operation, network, result and resultSha256 (a checksum, not a signature). `intelligence/client.mjs` exports `createClient({url,key})` and checks that envelope.

    curl -s http://127.0.0.1:8791/v1/intelligence \
      -H "Authorization: Bearer $COFFER_INTELLIGENCE_KEY" \
      -H 'Content-Type: application/json' \
      -d '{"op":"treasury.stress","input":{"positions":[{"asset":"SOL","rawAmount":"10000000000","decimals":9,"priceMicros":"150000000","shockBps":-2000}]}}'

## Operations (16)

| Operation | Input / effect |
|---|---|
| token.inspect | network (mainnet/devnet), mint; finalized mint and freeze authorities, supply, extension names, optional top 20 token-account concentration with separate slots |
| transaction.inspect | network, signature; finalized fee, success/error, logs, compute units |
| protocol.inspect | network, program; executable owner and account-data digest, not necessarily binary hash |
| treasury.stress | positions: asset, rawAmount, decimals, priceMicros, shockBps; exact integer USD micros, floor per position, caller-supplied prices |
| release.verify | artifacts: name, base64, sha256; byte-integrity check |
| mission.plan | mode, samples, depth, seed, threshold, workers, budget, optional streamOffset and runScope; canonical Grid v1 policy |
| mission.compute | same plan input, max 2M samples; local trusted WASM double execution |
| mission.verify | request, evidence; verify signed Grid v1 graph |
| tree.create | mode, samples, seed, threshold, workers, budget, deadline (Unix ms); returns root and private capability |
| tree.split | id, capability, leftSamples; returns two children with recoverable child capabilities |
| tree.policy | id, capability; freezes leaf against subsequent split and returns pinned executable policy |
| tree.complete | id, capability, evidence; verify leaf votes, persist evidence and roll up to parent |
| tree.status | id, capability; state and effective cancellation/expiry |
| tree.evidence | id, capability; completed subtree evidence with no capability hashes |
| tree.cancel | id, capability; unfinished root only |
| tree.verify | approved root from tree.create, proof from tree.evidence; verify entire tree offline without database state |

## Execution contract

Modes 0 portfolio-tail, 1 inventory-stockout, 2 redundancy-failure. Three distinct raw 32-byte Ed25519 public keys as lowercase hex; quorum 2. Maximum 32M scenarios, depth 5, 63 nodes, 1M samples per leaf, seven days. The budget is an upper bound of three planned scenario evaluations per sample; retries and real CPU time are not metered. Root and child capabilities are secrets, never log or share them except to authorized agents; parent capability derives child capabilities for split-response recovery. A split is atomic, with deterministic child ranges. Issuing a leaf policy prevents splitting it later. An identical split or completion response can be recovered while the root is active. Root creation is not idempotent; a client must not blindly retry a lost creation response. Cancellation rejects further API work, but cannot stop a worker that already received a policy. Unique leaf IDs are committed into the WASM custom section, preventing signed evidence replay across separate leaves. Explicit stream offsets use affine LCG jump-ahead so different partitioning gives exactly the same total. Old mission.plan without streamOffset retains the original per-shard seed convention. New persistent mission databases only; pre-release DB migration is not implemented.

To execute: create a root, recursively split until <=1M samples per leaf, issue policy, run the returned policy using `fabric/grid.mjs` / `fabric/http.mjs` (see docs/compute-grid.md), export Grid.evidence(), then submit it to tree.complete. Keep the approved root to verify the complete proof with tree.verify. Worker keys belong on independently controlled hosts. The API does not automatically dispatch remote agents or relay to Solana. The supplied scalar kernels are compiled trusted C/WASM; don't substitute SIMD binaries in an approved policy. The models are synthetic and the LCG is not cryptographic or calibrated. Agreement is not proof of correct execution. Read-only RPC data is not a financial recommendation; concentration is token accounts, not beneficial owners; Token-2022 semantics and liquidity are not audited. Release hash matches are not software authorship, security or deployment evidence.

## Tests and deployment gates

    npm run test:intelligence

15 tests passed in the local integration environment, including a real HTTP mission tree of 2,000,003 scenarios with 7 nodes, 8 signed Grid votes, and 70,771 events matching a separate scalar implementation. The local Grid/runtime source blobs were matched against GitHub. RPC fixtures cover wrong-cluster, optional concentration failure and failed transaction fees; live provider reads were not exercised. No blockchain transactions were submitted. PR #7's on-chain quorum is separate and not required by this v1 API. Full repository build and remote production deployment are separate gates. No external compute marketplace or payment settlement is enabled.
