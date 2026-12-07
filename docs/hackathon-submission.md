# Coffer — Call for Wallets | Solana Perps & Prediction Markets
Deadline: December 8, 2026, 4pm ET / 3pm CT. Official rules: https://hackathons.solana.com/hackathons/perps-and-prediction-markets (checked Dec 7). Main track $50,000; pm-AMM sponsor $1,000 investment, conditional on real core integration and traction. Do not claim sponsor eligibility from source alone.

## Thesis
One wallet-native terminal for market discovery, perpetuals, prediction positions and auditable strategy research. Solana provides persistent public account identity and verifiable settlement receipts; Jupiter provides the venue. Senda path contracts are separate experimental infrastructure.

## What's new during the build
Portable service runtime, persistent wallet SDK, delegated service budgets, funding adapter, social signed ideas, path-dependent Anchor contracts, Pyth observation mode, Jupiter mainnet gateway, Vercel browser desk, animated network scene, provider-sampled chart, market watchlist, JLP AUM, finalized SOL balance, position cards and order lifecycle. Canvas motion is explicitly decorative; the chart contains only observations taken during the session.

## 90-second demo
1. Open terminal, observe mainnet label and real provider data or explicit unavailable state.
2. Connect your wallet, show finalized SOL balance and refresh positions.
3. Select SOL/BTC/ETH, review independent notional and venue quote if eligible.
4. Only with approved jurisdiction and provider credentials, authorize a real order; show finalized signature and separately verify position. Without eligibility, show refusal rather than fake order.
5. Browse event categories, save watchlist, open Senda path research and explain same-terminal/different-path payoff.
6. Show source and current limitations.

## Evidence matrix
| Surface | Status | Evidence / blocker |
|---|---|---|
| Vercel desk (prior release) | PARTIAL | Deployment READY, independent browser verification unavailable |
| Animated terminal | PARTIAL | Source; build/browser certification required |
| Market samples/JLP/positions | PARTIAL | Official provider endpoints; live HTTP verification required |
| Mainnet order gateway | PARTIAL | Source; provider approval, eligibility, wallet and finalized order evidence outstanding |
| Social ideas | PARTIAL | Local SQLite implementation; Vercel durable store not configured |
| Path contract | PARTIAL | Anchor source; compiler, devnet deployment and oracle keeper not certified |
| pm-AMM | PARTIAL | Devnet CLI source; no confirmed trades or sponsor traction |
| Agent trading | PARTIAL | One-shot test policy; no unrestricted mainnet signer |
No synthetic transaction counts, user counts, fees or volume. No claims of winning or submitted entry. Submit actual GitHub and app links through official portal; add a real demo video if available. GitHub: https://github.com/FreddyCreates/serviceonsolana. Prior hosted URL: https://call-for-wallets.vercel.app.

## Release
Node 22, npm install, npm run build:vercel, npm test. Public deploy defaults to no financial writes until provider approval and configured server-only credentials. Existing path and social tools retained. Never circumvent provider eligibility. No real funds should be used before security/venue instruction review and complete close/claim flow.
