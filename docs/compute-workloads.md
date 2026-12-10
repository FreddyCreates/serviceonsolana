# Compute Fabric workloads

Run with Node 22 and clang/wasm-ld supporting wasm32:

    node --test tests/workloads.test.mjs
    node workloads/run.mjs workload-evidence 1000000 16

Three synthetic scenario models, each with 16 shards of 1 million scenarios and 15 reduction tasks. Every task runs twice in the existing bounded WASM worker; two locally generated Ed25519 keys sign task commitments, and a separate JS implementation checks the final result. The runner emits binaries, exact-byte manifests, and a JSON report with public signatures and task receipts. No signing secrets are written; those local keys are ephemeral and cannot be used to resume on-chain signing. Output is LOCAL_COMPUTE_ONLY, not chain evidence. Reproducible counts with the same inputs; timings and local signing identities vary. Clang 17 was used in the measured run.

Portfolio model: weighted stylized factor loss at or above 8000 basis points. Inventory model: demand above 95 units, including modeled demand spikes. Reliability model: shared outage or both redundant components failing. These are illustrative parameterized models, not calibrated real-world predictions, and the deterministic LCG is not cryptographic or a validated statistical sampling engine. No real customer data was used. Do not make investment or operational decisions from these sample rates.

The client/workload-fabric.mjs bridge constructs unsigned registry/release, graph creation, append and seal instructions for caller-controlled wallet keys; submission and review builders rerun against finalized task accounts. Send setup instructions in order using explicit external authorization, not as one oversized transaction. The bridge is not an automatic network submitter, does not add payment settlement, and has not been validated against a deployed program. A real multi-host execution service, durable recovery, external content storage and integration with financial primitives remain outstanding. Use independent worker/reviewer hosts in production; separate keys in one local process are not organizational independence.

Measured local run: 48 million scenario inputs; 93 graph tasks, 186 WASM invocations including review. Portfolio: 563967 / 16000000 (762.202 ms); inventory: 1484921 / 16000000 (797.250 ms); reliability: 130913 / 16000000 (771.140 ms). All match JS reference exactly. Timing includes local graph scheduling and review, excludes compiler and final reference pass; no RPC latency. Two Node tests passed. No real chain transaction or funding was initiated.
