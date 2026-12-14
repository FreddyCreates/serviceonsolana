# Coffer Intelligence scalable gateway (v2)

This is an additive, opt-in deployment mode for the existing 16 Intelligence API operations. It does not replace v1, activate trading, submit blockchain transactions or move funds.

## Start

Node.js 22.16+ with node:sqlite. Use a private local disk directory (not a network filesystem) with restricted permissions and encrypted volume/backups. Set COFFER_SCALE_DIR to an absolute path outside the repository. Generate COFFER_SCALE_SECRET once with openssl rand -hex 32 and retain it securely across restarts; losing it makes existing encrypted queue records unreadable. All gateway and worker processes on the host must share the directory and secret.

    npm run scale -- tenant example
    npm run scale -- serve
    npm run scale -- worker

Tenant provisioning prints a new private bearer key once. Optional third argument is JSON policy: ops (operation allowlist), perMinute, dailyUnits, parallel, maxJobs, ttlMs. Use scale -- rotate example to rotate a key (also re-enables tenant); scale -- revoke example to block credentials and cancel queued jobs. Running jobs are not interrupted. Never put these secrets in logs, source, browser bundles or public URLs. Keep the CLI local and operator-controlled. Gateway binds loopback; place it behind TLS and ingress rate/body/concurrency limits. Additional local replicas use unique PORT values and the same directory; add worker processes as capacity permits.

POST /v2/jobs with Bearer tenant key, application/json, and Idempotency-Key (16–128 URL-safe alphanumeric/underscore/hyphen characters), body {op,input} using v1 operations. Returns HTTP 202 and a job ID. GET /v2/jobs/:id returns state and terminal result, restricted to the tenant. GET /v2/usage reports admitted units, job counts, limits and window resets. The scale-client.mjs SDK supports submit, status, wait and usage; retain the same idempotency key and exact request property order for retry. A changed request under the same key is rejected.

## Guarantees and boundaries

SQLite WAL with immediate write transactions atomically admits unique jobs, reserves quota and leases work. Job payloads/results use AES-256-GCM with per-record random IV and job/type binding. Queue encryption does not encrypt mission databases or metadata; require private encrypted storage. API keys are generated at 256-bit strength and stored as SHA256 hashes. Each tenant has a separate mission database. Credentials are scoped per operation and expire. Per-minute admission and daily planned-work allowances are not actual CPU, dollars or blockchain balances. Local compute is charged 2 units per scenario and tree creation reserves 3 per scenario; other operations cost one unit. Failed admissions roll back; admitted work is not refunded. Retention cap counts all jobs, including terminal jobs; archival/pruning is not implemented. Polling requests are not charged by these quotas; enforce ingress rate limits.

An expired lease becomes uncertain when recovery runs (worker claim or completion). Uncertain jobs are not automatically replayed. Stale completions cannot update queue state. Mission mutation and queue completion use separate transactions, so a crash between them can leave a committed mutation with an uncertain job. Reconcile before attempting any new idempotency key. Lease expiry and revocation do not forcibly terminate already running operations. This is single-host multiprocess scale, not distributed HA or exactly-once execution. Separate machines require a shared transactional database, fenced mission mutation, and durable storage migration. No automatic remote worker provisioning.

## Verification

Run npm run test:scale or npm test. Six new tests passed locally (Node 22.16). Two HTTP instances and two separate worker processes accepted 240 submissions, deduplicated to 120 jobs and completed all with the correct treasury calculation. Measured 1101 ms end-to-end on the tested host; not a throughput SLA. Other tests cover credential scope/expiry/revocation/rotation, tenant job isolation, idempotency, atomic quotas, expired leases, stale completion, encrypted queue key identity and SDK usage. Local execution used an earlier recovered core.mjs copy; the tested treasury arithmetic was compared with the canonical main implementation. Full canonical integration suite, tree-operation execution through v2, real RPC, database failover and remote deployment remain unverified. No blockchain transactions submitted.
