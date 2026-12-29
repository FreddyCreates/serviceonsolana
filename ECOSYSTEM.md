# Senda ecosystem

This file is the shared map of the Senda repositories. The same map is committed to every Senda repo, and the machine-readable copy is [`senda.ecosystem.json`](./senda.ecosystem.json). Senda runs on Solana mainnet-beta.

## Web domains

| URL | What it serves (checked December 29, 2026) |
| --- | --- |
| [senda.pocketnova.app](https://senda.pocketnova.app) | The live Senda app, titled "Senda". |
| [senda-ai.xyz](https://senda-ai.xyz) | The same live Senda app, titled "SENDA AI — Autonomous Trading Intelligence". |
| [senda-ai.trade](https://senda-ai.trade) | Redirects to [/invest](https://senda-ai.trade/invest), the same live Senda app, titled "SENDA Terminal — Live Trading Desk". |
| [senda-next.vercel.app](https://senda-next.vercel.app) | The new Senda build on Vercel, with the [Senda Agents](https://senda-next.vercel.app/agents) interface. |

Related sites: [Sendapay](https://sendapay.pocketnova.app), [Paper Arena](https://paper-arena.senda-ai.trade), the [Agent Payments launch page](https://freddycreates.github.io/senda-agent-payments/), and the [Senda API](https://senda-api.whop.site/api/v1).

On X: [@senda_ai](https://x.com/senda_ai) and [@ItsnotAILabs](https://x.com/ItsnotAILabs).

## Repositories

| Repository | Role | Visibility |
| --- | --- | --- |
| [ItsNotAILABS/Senda](https://github.com/ItsNotAILABS/Senda) | Main Senda app: trading desk, payments, wallets, and the Senda Agents chat. Live at senda.pocketnova.app, senda-ai.xyz, and senda-ai.trade; new build at senda-next.vercel.app. | private |
| [ItsNotAILABS/senda-agent-kit](https://github.com/ItsNotAILABS/senda-agent-kit) | Senda Agent Kit: always-on agent runtime, senda_policy program, TypeScript SDK, @senda/kit-client, worker /v1 API, cards, and MCP tools. Also the base for a standalone trading app. | private |
| [ItsNotAILABS/senda-agent-payments](https://github.com/ItsNotAILABS/senda-agent-payments) | Agent payments source: agent treasury program, x402 payment gateway, service catalog, API expansion, and launch pages. | private |
| [ItsNotAILABS/senda-wallet](https://github.com/ItsNotAILABS/senda-wallet) | Standalone Senda Wallet: message admission in Python and Go, and two-node payment confirmation on mainnet-beta. | private |
| [ItsNotAILABS/senda-launchpad](https://github.com/ItsNotAILABS/senda-launchpad) | Senda launchpad: drafts Solana mainnet mint terms and verifies launch receipts. The owner wallet signs. | public |
| [FreddyCreates/senda-v2](https://github.com/FreddyCreates/senda-v2) | Private Senda V2 development source and test baseline. The default branch holds only a README; the V2 source is on its working branches. | private |
| [FreddyCreates/senda-agent-payments](https://github.com/FreddyCreates/senda-agent-payments) | Public Senda Agent Payments launch page, published on GitHub Pages. | public |
| [FreddyCreates/Senda-AgentKit](https://github.com/FreddyCreates/Senda-AgentKit) | Earlier public Senda AgentKit placeholder. The active kit is ItsNotAILABS/senda-agent-kit. | public |
| [FreddyCreates/aifx-senda-api](https://github.com/FreddyCreates/aifx-senda-api) | AIFX advisory API for Senda: read-only quotes, risk math, PreStocks book, agent governance, prediction odds, and radar signals. | private |
| [FreddyCreates/sendapay](https://github.com/FreddyCreates/sendapay) | Sendapay repository. It holds only a README; Sendapay runs at sendapay.pocketnova.app. | public |
| [FreddyCreates/Senda-Liquify-](https://github.com/FreddyCreates/Senda-Liquify-) | Earlier public copy of the Senda desk with Liquify, last updated November 3, 2026. | public |

## How the repos work together

- The Senda app (ItsNotAILABS/Senda) calls the Agent Kit through @senda/kit-client and the worker /v1 API at SENDA_KIT_URL. See senda-agent-kit docs/INTEGRATION.md and examples/04-senda-app-client.ts.
- The Agent Kit checks agent actions against the senda_policy program, which keeps funds in the user's own wallet.
- Agent payments (ItsNotAILABS/senda-agent-payments) turns x402 payment quotes into instructions for the agent treasury program, which enforces owner spending policy.
- The Agent Kit payments capability builds x402 exact requirements and budgeted agent payments that follow the same policy limits.
- Senda Wallet admits wallet messages and confirms payments; the Senda desk calls it, and the launchpad drafts are reviewed by it.
- The AIFX API gives Senda read-only advisory quotes, risk math, and agent governance.
- Senda V2 is the development line of the Senda app.
- Every repo reads Solana through SENDA_SOLANA_RPC_URL on mainnet-beta.

## Shared Solana mainnet addresses

| Name | Address | Note |
| --- | --- | --- |
| USDC mint | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | Mainnet USDC. |
| Senda treasury program | `DeJVhSszpHrwHonu78hnYxrQxcr6ZEuYgwZmzYQYXpwy` | From `Senda src/lib/treasury-ix.ts TREASURY_PROGRAM_ID`. No account at this address on mainnet-beta on December 29, 2026. |
| Anchor fund program | `FdcRjiN8GJmibutLtubvDf8hXavsYpBe7ZAHEyV5VjLJ` | From `Senda src/lib/treasury-ix.ts ANCHOR_FUND_PROGRAM_ID`. No account at this address on mainnet-beta on December 29, 2026. |
| Seahorse note program | `Ffn59migb5ED6szzphrgkrcdX1f8418ujB5JFcpJR2bk` | From `Senda src/lib/treasury-ix.ts SEAHORSE_NOTE_PROGRAM_ID`. No account at this address on mainnet-beta on December 29, 2026. |
| senda_policy (Agent Kit) | `3EyteHNqZmL78wtUdPExgz2D4CyCSvhx8BNqTpyyvy1K` | Program ID in source. Not deployed to mainnet-beta; deployment waits for owner approval of the SOL cost. |
| agent treasury (Agent Payments) | `2LqDoCLSKi3npZVsNS1rqu3pQr3zFBtH9oNKLLW59jcB` | Program ID in source. Release status is source-only and tested on a local validator; not deployed to mainnet-beta. |

## Agent and API endpoints

- Senda agent API: `POST https://senda-next.vercel.app/api/agent` with `Authorization: Bearer <harness token>`. Agents queue actions and the person signs in Senda. See [llms.txt](https://senda-next.vercel.app/llms.txt).
- Senda MCP: `POST https://senda-next.vercel.app/api/mcp` (protocol 2025-03-26). Discovery: [/.well-known/agent.json](https://senda-next.vercel.app/.well-known/agent.json).
- Senda service API: `GET /api/v1` on the Senda app.
- Agent Kit worker: `/v1` API at `SENDA_KIT_URL` (chat, chart, research, price, capabilities, alerts, receipts, agents, memory, policies, cards/authorize, tools), plus the stdio MCP server `@senda/mcp-tools`.
- Agent payments: the x402 gateway in `gateway/` and the local `/api/v1` API expansion in `senda-api-expansion/` of ItsNotAILABS/senda-agent-payments.
- AIFX advisory API: `/health`, `/docs`, `/openapi.json`, and `/v1` routes with `X-API-Key`.
- Launchpad: `GET /health`, `POST /draft`, and `POST /receipt` on port 8090.

## Shared environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `SENDA_SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana mainnet-beta RPC endpoint shared by every Senda repo. |
| `SENDA_KIT_URL` | `http://127.0.0.1:8787` | Base URL of the Agent Kit worker /v1 API. |
| `SENDA_KIT_API_TOKEN` | unset | Bearer token for the Agent Kit worker /v1 API, when the worker requires one. |
| `SENDA_APP_URL` | `https://senda.pocketnova.app` | Primary Senda app origin. |
| `SENDA_AI_URL` | `https://senda-ai.xyz` | Senda app on senda-ai.xyz. |
| `SENDA_TRADE_URL` | `https://senda-ai.trade` | Senda app on senda-ai.trade. |
| `SENDA_AGENTS_URL` | `https://senda-next.vercel.app/agents` | Senda Agents interface on the new Vercel build. |

A template with these names is in [`senda.ecosystem.env.example`](./senda.ecosystem.env.example). Never commit real tokens.

## Current products and status (December 29, 2026, update)

This section records the Senda and Coffer product map as of December 29, 2026. Work listed as "in review" is on an open pull request and is not merged or deployed to the live sites.

| Product | Where | Role and status |
| --- | --- | --- |
| Senda main app | [senda.pocketnova.app](https://senda.pocketnova.app), [senda-ai.xyz](https://senda-ai.xyz), [senda-ai.trade](https://senda-ai.trade) | The full Senda app: send, pay, checkout, cards, vaults, bridge, portfolio, trading, and the Agents tab. |
| Senda preview | [senda-next.vercel.app](https://senda-next.vercel.app) | Preview of the Senda main app with the December 29 fixes (ItsNotAILABS/Senda PR #122, open). |
| Senda V2 | [senda-v2.vercel.app](https://senda-v2.vercel.app) | Preview of the next version of the Senda app, built from the consolidated release branch (FreddyCreates/senda-v2 PR #3, open). |
| Senda Agent Kit and Agent Desk | [senda-agent-desk.vercel.app](https://senda-agent-desk.vercel.app) | The Agent Kit is the engine behind Senda's agents. The Agent Desk is its showcase app and the agent trading terminal: markets, charts, research, alerts, trade and swap, and day-trading tools. It is planned to become the face of Senda's agent chat. Full-universe and Desk work is in ItsNotAILABS/senda-agent-kit PR #3 (open). |
| Ferry by Senda | [ferry.senda-ai.xyz](https://ferry.senda-ai.xyz) | Cross-chain routing for apps and agents. QA records: [ItsNotAILABS/ferry-qa](https://github.com/ItsNotAILABS/ferry-qa) (private). |
| Coffer | [coffer.pocketnova.app](https://coffer.pocketnova.app) | Wallets, vaults, and payments API, with a program launch engine in review. A Coffer integration into the Agent Desk is planned. |

### How Senda main and the Agent Desk fit together

- Senda main is the full app for everything beyond trading: send, pay, checkout, cards, vaults, bridge, and portfolio.
- The Agent Desk is the agent trading terminal: markets, charts, research, alerts, trade and swap, and day-trading tools. It keeps its research and trading features and is planned to become the face of Senda's agent chat.
- Both are meant to run on one shared engine, the Senda Agent Kit, so agent trades and policies are consistent across them.

### Product rules

- **No API keys required.** Senda features work without API keys, as the live Senda sites do. API keys are optional production upgrades (for example higher rate limits) and must never be a requirement for a feature to work.
- **Mainnet only.** Senda targets Solana mainnet-beta. Devnet code lives in the `/devnet` lab, separate from the mainnet app. Mainnet program deploys need the owner's approval of the SOL cost.
