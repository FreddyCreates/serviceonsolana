# Coffer + Senda Program Launch Flow

This design note describes how **Senda** and **Coffer** wrap Solana program deployments and treasury operations together so that **no loose Solana CLI keypair files** are ever used on disk and **no signing key ever leaves Coffer**.

> **Status:** Implemented in `FreddyCreates/serviceonsolana` (Coffer deploy signer + HTTP service routes) and `ItsNotAILABS/Senda` (server-side Coffer launch client + Launch Panel). Tested with unit tests, mocked Coffer API tests, and a local `solana-test-validator` integration deploying `kiln_escrow.so`. Not security-audited and not yet deployed to live devnet/mainnet.

## Architecture & Trust Boundary

```
Owner / Senda UI (vault/coffer)
        │  1. Request estimate / launch (devnet default; mainnet requires explicit confirmation)
        ▼
Senda Server (src/lib/coffer-launch.ts)
        │  2. Check Senda spend cap & network gate
        │  3. Journal launch intent BEFORE calling Coffer (operationId = idempotency key)
        │  4. POST /v1/wallets/{id}/deploy  (Bearer COFFER_API_KEY, Idempotency-Key)
        ▼
Coffer Deploy API (wallet/deploy-api.mjs → wallet/deploy-signer.mjs)
        │  5. Authenticate Bearer token (constant-time)
        │  6. Verify RPC genesis hash (refuse cluster mismatch)
        │  7. Enforce Owner Policy (networks, actions, maxSolPerOpLamports, programAllowlist, expiry)
        │  8. Enforce Dual Mainnet Guard (policy allows mainnet-beta + SERVICES_CONFIRM_MAINNET_DEPLOY)
        │  9. Enforce Agent Budget (if budgetId supplied: caps, opCount, expiry, not revoked)
        │ 10. Unlock vault seed in memory, sign BPFLoaderUpgradeable txs in-process, zero memory in finally
        │ 11. Journal final deploy tx before broadcast → broadcast → confirm
        │ 12. Append SHA-256 hash-chained audit entry + write secret-free public receipt
        ▼
Senda Server
        │ 13. Record returned receipt (programId, signature, slot, costs) in Senda journal
        │ 14. Reconcile by signature via GET /v1/wallets/{id}/operations/{operationId} if ambiguous
```

**Key invariant:** Senda never sees a private key, seed, mnemonic, or vault passphrase. Coffer never writes a plaintext keypair file to disk.

## Hosted Coffer Service Note

`https://coffer.pocketnova.app/v1` is currently served by a separate hosted deployment fronted by Cloudflare; its backend source is not in `FreddyCreates/serviceonsolana` or `FreddyCreates/coffer`. The HTTP routes in `wallet/deploy-api.mjs` follow the exact same Bearer-authenticated `/v1/wallets/{id}/...` contract so the hosted service can adopt them directly or proxy to a Coffer deploy signer instance.

## OpenAPI 3.1 Contract Snippet

```yaml
openapi: 3.1.0
info:
  title: Coffer Program Launch & Treasury Signer API
  version: 1.0.0
security:
  - bearerAuth: []
paths:
  /v1/wallets/{id}/estimate:
    post:
      summary: Dry-run deploy/upgrade rent and fee estimate
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [elfBase64]
              properties:
                network: { type: string, enum: [devnet, mainnet-beta, localnet], default: devnet }
                elfBase64: { type: string, format: byte }
                maxDataLen: { type: integer }
                mode: { type: string, enum: [deploy, upgrade], default: deploy }
      responses:
        "200": { description: Rent and fee breakdown (peakRequiredLamports, netCostLamports) }
  /v1/wallets/{id}/deploy:
    post:
      summary: Deploy an upgradeable Solana program (in-process vault signer)
      parameters:
        - in: header
          name: Idempotency-Key
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [operationId, elfBase64, confirmDeploy]
              properties:
                network: { type: string, enum: [devnet, mainnet-beta, localnet], default: devnet }
                operationId: { type: string }
                elfBase64: { type: string, format: byte }
                maxDataLen: { type: integer }
                budgetId: { type: string }
                confirmDeploy: { type: string, description: "<network>:deploy:<elfSha256>" }
                confirmMainnetDeploy: { type: string, description: "Required for mainnet-beta: mainnet-beta:<opId>:<wallet>" }
      responses:
        "200": { description: Secret-free coffer/launch-receipt/v1 }
        "403": { description: Denied by owner policy, agent budget, or missing confirmation }
  /v1/wallets/{id}/upgrade:
    post:
      summary: Upgrade an existing program signed by the vault upgrade authority
  /v1/wallets/{id}/authority:
    post:
      summary: Transfer or revoke program upgrade authority (e.g. hand off to Squads multisig)
  /v1/wallets/{id}/close-buffer:
    post:
      summary: Close an abandoned buffer account to reclaim rent
  /v1/wallets/{id}/spl-transfer:
    post:
      summary: Execute SPL TransferChecked with on-chain decimals check, ATA validation and simulation
  /v1/wallets/{id}/operations/{operationId}:
    get:
      summary: Reconcile a journaled deploy or SPL operation by signature
  /v1/wallets/{id}/receipts/{operationId}:
    get:
      summary: Fetch the public launch receipt (zero secrets)
```

## Worked Example: Deploying `kiln_escrow.so`

1. **Estimate cost (read-only):**
   - Senda calls `POST /v1/wallets/kiln-deploy/estimate` with `kiln_escrow.so` (368,464 bytes, `maxDataLen: 400000`, `network: "devnet"`).
   - Coffer verifies devnet genesis and returns rent/fee breakdown: ~0.00114 SOL program rent, ~2.785 SOL programdata rent, ~2.566 SOL temporary buffer rent (reclaimed atomically on deploy), 410 write chunks, ~5.354 SOL peak upfront, ~2.788 SOL net cost.
2. **Owner reviews & authorizes:**
   - Owner policy allows `devnet`, `deploy`, `upgrade`, `set-authority`, `close-buffer`, with `maxSolPerOpLamports` above peak cost.
   - Senda checks its local launch spend cap and journals `operationId = "kiln_escrow_devnet_001"` in state `pending-broadcast`.
3. **Coffer signs & deploys in-process:**
   - Senda calls `POST /v1/wallets/kiln-deploy/deploy` with `confirmDeploy: "devnet:deploy:<elfSha256>"`.
   - Coffer checks genesis, policy, budget, and balance; unlocks `kiln-deploy` in memory; uploads 410 buffer chunks; journals the final `DeployWithMaxDataLen` signature; broadcasts & confirms; zeros key memory; appends to `audit-log.ndjson`; writes the public `coffer/launch-receipt/v1`.
4. **Senda records receipt & reconciles:**
   - Senda updates its journal entry with `programId`, `signature`, `slot`, and `netCostLamports`.
   - If the HTTP response timed out, Senda calls `GET /v1/wallets/kiln-deploy/operations/kiln_escrow_devnet_001?network=devnet` to reconcile by signature instead of re-deploying.
5. **Post-deploy authority handoff:**
   - Senda calls `POST /v1/wallets/kiln-deploy/authority` to transfer upgrade authority from `kiln-deploy` to a Squads multisig or cold key.
