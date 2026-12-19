# Portable Predict markets: X first

Coffer Arena's portable market is an existing Predict market on Solana **devnet**. One verified market address is used throughout. These surfaces are distribution for a wallet-signed market, not places an iframe or a social platform can sign an order.

| Place | Visitor experience | What we verify |
|---|---|---|
| X | Paste the canonical HTTPS market link in a reply; X can show the large-image card. The fallback is the same link and optional uploaded PNG. | Server-rendered X and Open Graph metadata, real devnet market title, PNG availability and link navigation. We do not claim an X live-post preview or native in-thread trading. |
| Telegram | Share the same URL. Telegram can render its preview, or use the user-initiated share link on the market page. | Same destination and content; not a Telegram bot or Mini App. |
| Website or livestream page | Embed a script-free, read-only card. Tapping opens the market in a new top-level tab. | Page-only security headers, sandboxed iframe snippet, exact devnet identity. No wallet, form, arbitrary iframe source, user data or signing in the embed. |
| Video and livestream footage | Add the downloaded PNG QR to a scene or end card. Scan it from another device. On the same phone use the published link wherever the platform allows. | QR code encodes only the fixed public origin and exact market address; no interaction inside video pixels. |

Demo market (existing sponsor ecosystem market, not created by Coffer): `JQZ278vorEvGgpneaGKseJSaQ6THUwxWzWurz1oPK4c`.
- Canonical link: `/m/<market>`
- Read-only widget: `/embed/<market>`
- Video QR: `/market-qr/<market>.png`
- Public metadata: `GET /api/arena?op=market&market=<market>`
- Arena deep link: `/arena?market=<market>`

Before rendering, accept only a canonical Solana address, validate finalized devnet, require an account owned by the pinned Predict program and the exact devnet test collateral mint. Strip control characters from public titles, escape HTML/attributes, and keep the canonical origin static. The embed has no trading connection. No outcome price, payout, traffic, volume or trade is inferred. An unavailable RPC shows an error; no fake data or substitute market. Static social card images are illustrative; platform caches and media policies apply.

A complete X-to-trade pilot still needs an authorized wallet with sponsor mock USDC, finalized entry and exit receipts, and methodologically separate observations of organic traffic, internal tests and paid traffic. Do not claim a transaction from a link click, a quote, any wallet prompt, or returned unsigned instructions.

Sources: [X Cards](https://developer.x.com/en/docs/x-for-websites/cards/overview/summary-card-with-large-image), [Telegram link previews](https://core.telegram.org/api/links), [YouTube links](https://support.google.com/youtube/answer/13748639), [Predict devnet kit](https://predict-pm-amm.dev/hackathon.md).
