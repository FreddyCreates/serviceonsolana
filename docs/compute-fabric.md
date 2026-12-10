# Coffer Compute Fabric v1

A blockchain-coordinated execution protocol, not a general-purpose virtual machine running on Solana. Solana is the shared control plane; deterministic WASM execution happens off-chain. Existing software lineage releases bind the artifact digest. No money movement, automatic trading, escrow, token issuance, or payout is introduced.

## State machine

Fabric: draft (0) -> sealed/active (1) -> completed (2), cancelled (3), rejected (4), or expired (5). Tasks: pending (0) -> submitted (1) -> accepted (2) or rejected (3). Rejection terminates the fabric and preserves the evidence. New runs require a fresh nonce. No task mutation after acceptance. Deadline is chain Unix time, at most seven days from creation. Anyone may mark an expired fabric. The authority can cancel before completion. All task accounts remain public.

A fabric holds up to 64 tasks. Each task references an immutable software release PDA, commits external input, and names distinct worker and reviewer public keys. Two predecessors maximum, strictly ordered and lower than the current index; this makes cycles impossible. The authority seals the complete task count and rolling SHA-256 plan before work starts. Each worker submission checks predecessor PDA identity, program ownership, accepted state and exact dependency-result commitments. Review requires the preassigned reviewer signature and exact submitted result. Completion requires every task accepted. Workers and reviewers do not receive signing keys from the protocol. Different public keys do not establish independent people or organizations.

## Execution ABI

External argument commitment = SHA256("coffer-fabric-args-v1" || u8 count || signed little-endian i32 values). Input binding = SHA256("coffer-fabric-input-v1" || u16 task index || external argument commitment || predecessor result commitments in canonical order, padded to two with zeros). Output commitment = SHA256("coffer-fabric-output-v1" || signed little-endian i32 result). Plan commitment starts at 32 zero bytes; for each task hash "coffer-fabric-plan-v1" || previous || u16 index || two u16 predecessors (65535 sentinel) || artifact digest || external input commitment || worker pubkey bytes || reviewer pubkey bytes. It commits artifact content, not the provenance release address; the address is separately stored in the task.

The client SDK creates unsigned Anchor instructions. runFinalizedTask reads the task and accepted predecessors at one finalized context, checks WASM and input preimages, verifies parent outputs and invokes the existing bounded portable runtime. A reviewer can independently rerun the exact job and compare output and bound input against the submission. No automated network submission. External storage/discovery of WASM, arguments and result preimages remains the caller's responsibility. For production, run workers in hardened process isolation and use explicit cluster/deployment checks at the signing boundary.

This is signed attestation, not trustless proof of execution: a colluding worker and reviewer can attest a false result. No claim of decentralized consensus, ZK proofs, TEE attestation, arbitrary AI-model execution, fault-tolerant scheduling, payment settlement or deployed network. Future extensions: threshold verifier policies, dispute mechanisms, content availability, durable job queues, and optional separate escrow.

## Testing

Offline: node --test tests/compute-fabric.test.mjs. Tests execute actual tiny WASM modules in Node, verify a two-parent graph and reject altered content. Rust unit tests and local validator tests are separate gates. No live transaction is needed for offline tests.
