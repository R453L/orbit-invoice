# Changelog

## 0.3.0, 2026-12-26

- Path payments settle invoices: strict-send and strict-receive are
  judged on the destination amount and asset, issuer included, so a
  wallet swapping XLM into USDC on the way still pays the invoice and a
  lookalike asset is refused by name.
- Horizon resilience: 429, 5xx and network failures retry with bounded
  backoff and a 15 second timeout. Exhaustion answers HTTP 502 with code
  `HORIZON_UNAVAILABLE` and `retry: true`, never a false refusal. A
  failed operations read no longer masquerades as no payment.
- `GET /openapi.json` serves an OpenAPI 3.1 description of every door
  from both the Node server and the Cloudflare Worker.
- MCP stdio requests run in arrival order, so a create followed by a
  list in one flush sees the new invoice.
- Tests 29 to 35, including MCP over real stdio and worker parity.
  `npm run coverage` added.

## 0.2.0, 2026-12-26

- Live 5 USDC paid resource proof on testnet, x402 style quote, settle
  and paid resource doors, issuer-strict issued assets, secret scan gate.
