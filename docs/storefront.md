# Services storefront

Run npm run start:storefront on Node 22. The free workspace offers five actual HTTP utilities: packing, invoice, budget, SHA-256, JSON formatting. No wallet or test SOL is required. GET /api/catalog describes inputs. POST /api/tools/ID/run executes the selected operation. No API keys or user accounts yet; requests are not persisted. The publish studio validates a local WASM file and exports a draft manifest; it is not a deployment system. Configure PAID_RUNTIME_URL to the trusted portable runtime to discover its configured releases. No fabricated balances or transaction history. Missing runtime returns 503.

## Product direction

Build in this order: consumer utilities and task workflows; creator publishing of existing HTTP APIs and WASM with verified identity and capability schemas; accounts and usage quotas; optional wallet-based checkout and paid receipt recovery; composition SDK for agents; subscription and usage billing; independent performance attestation and optional capital markets. Separate everyday usage from financial risk. Do not require a token or wallet merely to explore, run a free tool, or prepare a release.

## Evidence and limits

Four storefront tests verify real computations, exact money arithmetic, bad inputs, HTTP assets, the catalog and failure when paid runtime is absent. Local tests do not establish public hosting, real payments, browser automation coverage or devnet execution. Before a public production release add deployment-level rate limits, resource controls, user authentication where appropriate, observability, a verified runtime, and wallet-signed checkout. Financial features require separate review.
