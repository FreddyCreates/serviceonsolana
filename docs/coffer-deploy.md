# Coffer Deploy & Treasury Signer

Owner-authorized Solana program deployment, upgrade authority management, buffer rent reclamation, SPL `TransferChecked`, agent-scoped budgets, append-only audit logging, and public launch receipts built directly on `WalletVault`.

> **Honest status:** Experimental, single-owner local POSIX implementation. **Not security-audited**, not an HSM or threshold signer, and not yet certified on live devnet or mainnet-beta. Tested via unit tests and local `solana-test-validator` integration tests.

## How in-process signing works (zero plaintext keypair files)

Instead of shelling out to `solana program deploy` with a temporary keypair file on disk, `wallet/bpf-loader.mjs` and `wallet/deploy-signer.mjs` construct and sign `BPFLoaderUpgradeable` transactions directly in-process using `@solana/web3.js`:

- The vault seed is unlocked via `WalletVault.verifiedSeed(...)` only after network genesis, owner policy, optional agent budget, explicit confirmation env, ELF validation, balance, and journal checks all pass.
- An in-memory `Keypair` signs the buffer-init, chunk-write, and final deploy/upgrade/authority/close transactions.
- `seed`, `keypair.secretKey`, and `pass` buffers are zeroed in `finally` blocks. No plaintext keypair file is ever written to disk.

## Capabilities

| Capability | Module / CLI | Status |
|---|---|---|
| Dry-run cost estimate (program rent, programdata rent, buffer rent, fees, peak vs net SOL) | `wallet/bpf-loader.mjs`, `coffer-deploy.mjs estimate` | Real (unit + local validator tested) |
| Program deploy (`DeployWithMaxDataLen`) | `wallet/deploy-signer.mjs`, `coffer-deploy.mjs deploy` | Real (local validator tested with `kiln_escrow.so`) |
| Program upgrade (`Upgrade`) | `wallet/deploy-signer.mjs`, `coffer-deploy.mjs upgrade` | Real (local validator tested) |
| Set / transfer / revoke upgrade authority (`SetAuthority`) | `wallet/deploy-signer.mjs`, `coffer-deploy.mjs set-authority` | Real (local validator tested) |
| Close buffer to reclaim rent (`Close`) | `wallet/deploy-signer.mjs`, `coffer-deploy.mjs close-buffer` | Real (local validator tested) |
| Journal-before-broadcast & signature reconciliation | `wallet/deploy-signer.mjs`, `coffer-deploy.mjs status` | Real (atomic `createOnce` journal) |
| Owner policy (networks, actions, max SOL/op, program/mint/recipient allowlists, expiry) | `wallet/deploy-policy.mjs` | Real (unit + local validator tested) |
| Dual mainnet guard (`SERVICES_CONFIRM_MAINNET_DEPLOY` + policy `allowedNetworks`) | `wallet/deploy-policy.mjs` | Real (fail-closed) |
| Hash-chained append-only audit log | `wallet/audit-log.mjs`, `coffer-deploy.mjs audit verify` | Real (SHA-256 chained NDJSON, mode `0o600`) |
| SPL `TransferChecked` (mint/decimals check, ATA validation, simulation, journal) | `wallet/spl-transfer.mjs`, `coffer-deploy.mjs spl-transfer` | Real (local validator tested) |
| Agent-scoped deploy & spend budgets (caps, op limits, expiry, revocation) | `wallet/agent-budget.mjs`, `coffer-deploy.mjs budget ...` | Real (owner-enforced; agents never get seed) |
| Secret-free public launch receipts | `wallet/launch-receipt.mjs` | Real (schema-checked, rejects secret fields) |

## Explicit confirmations & mainnet guard

Every write operation requires:
1. A verified independent vault backup and passphrase piped over stdin (never in CLI args).
2. A valid, unexpired owner policy JSON (`coffer/owner-policy/v1`, mode `0o600`).
3. An explicit operation confirmation env var:
   - Deploy: `SERVICES_CONFIRM_DEPLOY=<network>:deploy:<elfSha256>`
   - Upgrade: `SERVICES_CONFIRM_DEPLOY=<network>:upgrade:<programId>:<elfSha256>`
   - Set authority: `SERVICES_CONFIRM_DEPLOY=<network>:set-authority:<programId>:<newAuthority|IMMUTABLE>`
   - Close buffer: `SERVICES_CONFIRM_DEPLOY=<network>:close-buffer:<bufferAddress>`
   - SPL transfer: `SERVICES_CONFIRM_SPL_TRANSFER=<network>:<mint>:<recipient>:<amount>`
4. **For `mainnet-beta`:** refused unless BOTH:
   - `policy.allowedNetworks` explicitly contains `"mainnet-beta"`, AND
   - `SERVICES_CONFIRM_MAINNET_DEPLOY=mainnet-beta:<operationId>:<walletAddress>` is set.

## Remaining gaps before production-grade launches

- **No independent security audit.**
- **Single-key local signer:** no hardware wallet (Ledger), HSM/KMS, or Squads multisig proposal/co-signing flow yet. Transferring upgrade authority to a Squads multisig immediately after deploy is supported via `set-authority`, and recommended.
- **No automatic buffer resume across crashed uploads:** if chunk writes are interrupted mid-upload before the final deploy tx is journaled, the partial buffer must be closed with `close-buffer` to reclaim rent rather than resumed chunk-by-chunk.
- **No priority fees / compute-unit price tuning or Jito/TPU QUIC sending:** uses standard JSON-RPC `sendRawTransaction`, which can drop under mainnet congestion without dynamic priority fees.
- **No live devnet or mainnet certification run yet:** all on-chain tests so far ran on local `solana-test-validator`.
- **Single-host concurrency:** journal `createOnce` prevents duplicate execution for the same `operationId`, and budget state is updated atomically via rename, but there is no cross-process lock across concurrent operations sharing one budget.

## HTTP Service API & Senda Integration
`wallet/deploy-api.mjs` exposes the deploy, upgrade, authority, close-buffer, estimate, SPL transfer, budget, reconciliation, receipt, and audit-verify operations as Bearer-authenticated `/v1/wallets/{id}/...` routes matching the hosted Coffer API convention. See `docs/coffer-senda-launch.md` for the OpenAPI 3.1 contract snippet, the Senda ↔ Coffer trust boundary, and a worked `kiln_escrow.so` deployment flow.
