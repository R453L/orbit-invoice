# Orbit Invoice

38 of 38 tests pass offline, 3 real Stellar testnet XLM transactions and
one live 5 USDC payment through an x402 style paid resource were judged by
the app itself, and an invoice paid 1 stroop short, 19.9999999 of 20 XLM,
stays open with the exact shortfall named: agent ready Stellar payment
requests with receipts anyone can verify.

Live demo, no install, seeded with the three proof cases:
https://orbit-invoice.branch-plume.workers.dev
Demo video, 90 seconds: https://youtu.be/MLPdmLiK_T8

Click **One stroop short, refused** and the app re-asks Horizon testnet live.
Invoices created on the hosted demo persist in a Cloudflare Durable Object
(SQLite storage), so a created invoice stays readable across isolates and
restarts; the Node server below persists to one JSON file instead.

A freelancer creates a payment request with an amount, a destination account
and a short description. Orbit Invoice gives back a prefilled SEP-0007
payment link and a unique memo. When the payer sends the payment, the app
reads the transaction straight from Horizon and checks the ledger result, the
memo, the destination, the asset and the amount, down to the stroop, before it
calls the invoice paid. The receipt shows the transaction hash, so nobody has
to trust a screenshot.

Built for Stellar Hacks: Full Orbit, December 2026. Testnet only, and it says
so on every screen.

## Judge path, 60 seconds

```
npm test && npm start        # no install, Node 20+ only
```

Open http://localhost:3000 and click **One stroop short, refused**. That one
click asks Horizon testnet live for every transaction carrying the invoice
memo, with no hash pasted anywhere, and comes back `UNDERPAID`, short by
exactly 1 stroop, with a prefilled top-up link for that stroop. That is the
whole project in one screen. The longer path below adds the receipts, the
API and the MCP server.

## Judge path, under two minutes

You need Node 20 or newer and nothing else. There is no install step, no
account, no API key and no secret seed, because the repository has zero
dependencies.

```
git clone https://github.com/R453L/orbit-invoice
cd orbit-invoice
npm run check  # secret scan plus 38 tests, offline, a few seconds
npm start    # http://localhost:3000
```

Open http://localhost:3000 and the home page already carries the three real
testnet cases below, seeded on first run from `demo/seed-invoices.json`, so
you do not have to create anything to see the proof. Set `ORBIT_SEED=off` if
you want a genuinely empty store instead.

1. **Paid exactly.** Open the first case, or go straight to
   `/receipt/KHo93njuNnGa`. The receipt shows 12.5 XLM received, ledger
   6347612, and the hash, with a link out to the explorer.
2. **One stroop short, refused, with no hash pasted.** Open the second case.
   It re-asks Horizon testnet live for every transaction with this memo, so
   the refusal you see, `UNDERPAID: received 19.9999999 XLM of 20 XLM due`,
   shortfall 1 stroop, is the app judging the ledger again rather than a
   saved screenshot. This step needs an internet connection; the rest is
   offline.
3. **Overpaid.** `/receipt/na5d4lY7XOFP` shows 9.25 XLM received against
   8 due, with the extra 1.25 recorded on the receipt.
4. **The API an agent would use.** `curl -s localhost:3000/api/invoices`
   returns the same three invoices as JSON. The screens talk to this API
   rather than sitting beside it.

Then, if you want your own proof instead of mine, `node scripts/testnet-demo.mjs`
makes two fresh keypairs, funds them from Friendbot, and runs all three cases
again through the public API. That takes a little longer because it waits on
real ledgers, and it rewrites `demo/evidence.json`, so run it in a copy if you
want to keep the original record beside it.

## It runs on Stellar testnet, here is the proof

These three transactions were sent on 20 December 2026 by
`scripts/testnet-demo.mjs`, through the public API of this same server, and
the app judged each one itself. `demo/evidence.json` carries the full record.

| Case | Due | Sent | Transaction | Ledger |
|---|---|---|---|---|
| Exact payment, invoice paid | 12.5 XLM | 12.5 XLM | [feaa5b1198903a3f…](https://stellar.expert/explorer/testnet/tx/feaa5b1198903a3f3597e189b885501e19a03291c49503257754e4a91fb371b3) | 6347612 |
| One stroop short, refused | 20 XLM | 19.9999999 XLM | [256f3b42f5860079…](https://stellar.expert/explorer/testnet/tx/256f3b42f5860079425540144f18b075464f5877f9c68f4d15650a355efbcb9e) | 6347614 |
| Overpaid, bonus recorded | 8 XLM | 9.25 XLM | [d1e3ceb547878ac9…](https://stellar.expert/explorer/testnet/tx/d1e3ceb547878ac9f4c61c397899ea3368dd60092142e8118536ffae9be992cb) | 6347616 |

The middle one is the point. The client sent 19.9999999 XLM against a 20 XLM
invoice, the transaction succeeded on the ledger, and Orbit Invoice still
refused to close the invoice, answering `underpaid: received 19.9999999 XLM
of 20 XLM due`. Money is never a float in this codebase, so that stroop
cannot quietly round away.

Full hashes, for pasting into Horizon:

- Exact: `feaa5b1198903a3f3597e189b885501e19a03291c49503257754e4a91fb371b3`
- Underpaid by one stroop: `256f3b42f5860079425540144f18b075464f5877f9c68f4d15650a355efbcb9e`
- Overpaid: `d1e3ceb547878ac9f4c61c397899ea3368dd60092142e8118536ffae9be992cb`

Demo accounts, both funded by Friendbot: payer `GCM4KCETD7QSZKR4P4AYE37D4GZKEETSTCJZQVUKBPR6G3D7DECRGGF5`, payee
`GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR`. Their secret seeds are not in this repository and never were.

### Live USDC through the paid resource door, 26 December 2026

`node scripts/usdc-testnet-demo.mjs` ran the agent flow on testnet with
real testnet USDC issued by Circle's testnet issuer
`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Both demo
accounts added USDC trustlines, the payer bought USDC with 20 XLM through
a path payment, and then:

1. `POST /api/x402/resource` for 5 USDC answered **402** with the payment
   requirements: asset `USDC:GBBD...FLA5`, `maxAmountRequired` 50000000,
   `payTo`, memo `OI1-h73_URRcCLxV` and the proof header to retry with.
2. `GET /api/x402/resource/h73_URRcCLxV` with no proof answered **402**.
3. The same GET carrying the old exact XLM payment hash as proof answered
   **402** again, `MEMO_MISMATCH` and `WRONG_ASSET`: a real payment for
   another invoice in another asset unlocks nothing.
4. The payer sent 5 USDC with the invoice memo, transaction
   [`0bdb6585d5246a1a7`](https://stellar.expert/explorer/testnet/tx/0bdb6585d5246a1a7cef68b1e2521340695a81c9436a0fdba1fcaaa2e31decdd),
   ledger 6455073, and the retry with that hash in the `X-PAYMENT` header
   answered **200** with the paid resource and an `X-PAYMENT-RESPONSE`
   settlement header. The payee USDC balance after: 5.0000000.

Full record, trustline and path payment hashes included, in
`demo/evidence-usdc.json` and under `usdcCase` in `demo/evidence.json`.
Re-running the script makes a fresh invoice and pays it the same way.

## Who it is for

Freelancers and small teams who invoice clients in another country and lose
time proving they were paid. The JSON API matters as much as the screens: an
AI agent can create an invoice and check its state without opening a browser,
which is where Stellar agent payments are heading. An invoice app is not a new
idea and this README will not pretend otherwise. The twist is that the request
is agent ready from the first line, and a refusal always names its reasons, so
a program can act on the answer instead of showing a human a red box.

## How to run

You need Node 20 or newer. There are no dependencies to install, for the app,
the tests or the testnet demo.

```
npm test
npm start
```

Open http://localhost:3000. Three screens: create at `/`, the shareable pay
page at `/pay/:id`, and the receipt at `/receipt/:id`. `PORT`, `ORBIT_DATA`
and `ORBIT_SEED` are the only environment variables and all three are optional.
Invoices persist to `data/invoices.json`, so a restart does not forget a
receipt, and an empty store seeds itself with the three proof invoices above
unless `ORBIT_SEED=off` is set. No secrets are needed, and the app never asks for a secret seed. A
destination that starts with S is refused outright, and a mistyped character
fails the StrKey checksum before an invoice exists.

To reproduce the testnet proof with your own accounts, no account and no real
money involved:

```
node scripts/testnet-demo.mjs
```

It makes two local keypairs, funds them from Friendbot, starts the real server
on a spare port, then runs the exact, underpaid and overpaid invoices through
the API and rewrites `demo/evidence.json` plus the recorded Horizon fixtures.
Secret seeds go to a mode 600 file outside the repository and are never
printed. If a public endpoint drops a socket mid submission, the script checks
the hash on Horizon before it retries anything, so a retry cannot pay twice.

## API

```
curl -s -X POST localhost:3000/api/invoices -H 'content-type: application/json' \
  -d '{"destination":"G...","amount":"12.5","description":"Logo work"}'

# issued asset: add "assetCode":"USDC","assetIssuer":"G..." to the create body.
# Code alone is refused; a same-code asset from another issuer never settles.

curl -s localhost:3000/api/invoices/ID

curl -s -X POST localhost:3000/api/invoices/ID/verify \
  -H 'content-type: application/json' -d '{"transactionHash":"..."}'
```

The full API describes itself at `GET /openapi.json` (OpenAPI 3.1), served by
both the Node server and the hosted Worker, so an agent can discover every
door from the running app. Plain payments and path payments both settle: a
payer whose wallet swaps XLM into USDC on the way still pays the invoice,
because Horizon records the destination amount and asset on a path payment
and the checker judges that side, issuer included. If Horizon itself is
unreachable or rate limiting, the API retries with backoff and then answers
HTTP 502 with code `HORIZON_UNAVAILABLE` and `retry: true`, never a false
refusal of a payment that may have settled.

If the payment does not settle the invoice you get HTTP 422 and every reason:
wrong memo, wrong destination, wrong asset, underpaid by how much, or a
transaction that failed on the ledger. Amounts travel as decimal strings with
at most seven places, because XLM has seven decimals and a float would lose a
stroop. The memo is 16 bytes, comfortably inside Stellar's 28 byte text memo
limit. Once an invoice is paid, the first verified payment stands.

## For agents: MCP, not a promise

`src/mcp.js` is a real Model Context Protocol server over stdio, zero
dependencies, so Claude, Cursor or any MCP client can use Orbit Invoice as a
tool while `npm start` runs:

```json
{ "mcpServers": { "orbit-invoice": {
  "command": "node", "args": ["src/mcp.js"],
  "env": { "ORBIT_URL": "http://localhost:3000" } } } }
```

Six tools: `orbit_create_invoice`, `orbit_check_invoice`,
`orbit_get_invoice`, `orbit_quote_payment`, `orbit_get_paid_resource`,
`orbit_list_invoices`. A refusal comes back as a
successful tool answer carrying stable codes (`UNDERPAID`, `MEMO_MISMATCH`,
`WRONG_DESTINATION`, `WRONG_ASSET`, `TX_FAILED`, `NO_MATCHING_PAYMENT`) and,
when money is short, `shortfallStroops` plus a prefilled top-up link. An agent
can act on that. It cannot act on "not paid".

Settlement is by memo, not by one hash. `POST /api/invoices/:id/check` finds
every successful transaction carrying the memo and adds the native payments
to the destination together, so installments settle, and so does sending the
one missing stroop afterwards. `POST /api/invoices/:id/verify` still judges a
single pasted hash for people who have one.

![Live refusal with the exact shortfall](demo/screens/check-refusal.png)

## For agents that pay: x402 style quote, settle and paid resource

`POST /api/x402/quote` creates an invoice and answers **HTTP 402** with
machine readable payment requirements: asset (code and issuer), exact
amount in stroops, `payTo`, memo, a prefilled SEP-0007 link and the settle
path. The agent pays wallet to wallet, then `POST /api/x402/settle/:id`
re-asks Horizon through the same decision function as every other door.
Settled is 200 with the receipt. One stroop short is 402 again, carrying
`UNDERPAID`, the exact `shortfallStroops` and a top-up link, so the agent
can finish the job without a human. `GET /api/x402/quote/:id` re-reads the
quote and stops asking once paid.

```
curl -si -X POST localhost:3000/api/x402/quote -H 'content-type: application/json' \
  -d '{"destination":"G...","amount":"20","description":"Logo work"}'
# HTTP/1.1 402 Payment Required, accepts[0] carries amount, memo, payTo, settle
curl -s -X POST localhost:3000/api/x402/settle/ID
```

The paid resource is the full retry loop an x402 client expects.
`POST /api/x402/resource` creates the invoice and answers 402 with the
requirements, including the resource URL and the `X-PAYMENT` proof header
to retry with. `GET /api/x402/resource/:id` answers 402 until the retry
carries a proof header, either the bare transaction hash or base64 JSON
`{"transactionHash":"..."}`. The header itself is never trusted: the hash
is judged on Horizon through `src/verify.js`, a wrong, short or lookalike
payment answers 402 again with `reasonCodes`, and only a payment that
settles this invoice answers 200 with the resource body plus an
`X-PAYMENT-RESPONSE` settlement header. The live USDC run above is this
exact loop against real testnet ledgers.

```
curl -si -X POST localhost:3000/api/x402/resource -H 'content-type: application/json' \
  -d '{"destination":"G...","amount":"5","assetCode":"USDC","assetIssuer":"G..."}'
# 402, accepts[0] carries asset, stroops, payTo, memo, resource, proofHeader
curl -si localhost:3000/api/x402/resource/ID -H 'X-PAYMENT: <transaction hash>'
# 402 with reasonCodes if it does not settle, 200 with the resource if it does
```

The facilitator door is the same two calls an x402 facilitator client
already knows, with the invoice id in the body instead of the path:
`POST /api/x402/verify` with `{"invoiceId":"ID"}` is a dry run that judges
the payment on Horizon and answers `isValid` without marking the invoice
paid, and `POST /api/x402/settle` judges again and records the receipt,
answering `isValid` and `settled` plus the `X-PAYMENT-RESPONSE` header.
An optional `transactionHash` in either body judges that one hash instead
of scanning by memo. Because the server holds no keys and payment stays
wallet to wallet, any agent framework can put this facilitator shape in
front of a Stellar account without trusting it with funds.

Stated plainly: this borrows the x402 shape agents understand, it is not a
claim of full x402 protocol compliance, and the facilitator door above is
a Stellar memo settlement facilitator, not a hosted mainnet service. The
settlement proof is Horizon itself, judged by `src/verify.js`, and the
tests cover the quote, the issuer-strict asset, the one-stroop refusal,
the top-up that settles, and the paid resource loop: 402 without proof,
402 on a wrong or one-stroop-short proof, 200 with the resource and
settlement header on a settling proof, against a mocked Horizon.

## Deploying it

`Dockerfile` and `render.yaml` are in the repo and need no secrets, because
the app holds no keys. Any Node 20 host works with `npm start` and `PORT`.
Node storage is one JSON file, so a fresh clone reseeds the three proof
invoices on boot, which is the behaviour a judge wants anyway.
The live demo above runs `src/worker.js` on Cloudflare Workers, serving the
same screens and API from the same invoice and verification modules, with
invoices persisted in a Durable Object (`InvoiceStore`, SQLite storage) and
the three proof cases seeded from `src/seed.js` as read-only fallback.
`python3 scripts/deploy-cloudflare.py` redeploys it.

![How a payment is judged](demo/architecture.svg)

## How the code is laid out

- `src/invoice.js` creates invoices and keeps money exact in stroops.
- `src/verify.js` holds the decision as one pure function, so tests can hand
  it a recorded Horizon response and the network layer can hand it a live one.
- `src/stellar.js` is the narrow slice of Stellar this project needs: StrKey
  encoding with CRC16, Ed25519 keypairs through Node's own crypto, and XDR
  for the operations the demos send: native and issued asset payments, a
  trustline, and a path payment that buys testnet USDC with XLM. It is not
  an SDK and does not try to be. Keeping it in tree is what makes the whole
  repository install free.
- `src/mcp.js` is the stdio MCP server described above.
- `src/openapi.js` is the OpenAPI 3.1 description served at `/openapi.json`.
- `src/x402.js` builds the 402 payment requirements; settlement reuses
  `src/verify.js`, so the x402 door cannot drift from the screens.
- `src/server.js` serves the screens and the API from one process, with the
  verifier injectable so the end to end tests run the real HTTP layer offline.
- `test/` runs 38 tests, including the three recorded Horizon responses from
  the transactions above, so the response shapes are real rather than imagined.

## What does not run yet, stated plainly

Issued assets work in code, tests and on the ledger: create with
`assetCode` plus `assetIssuer`, the SEP-0007 link carries both, settlement
requires code and issuer to match so a same-code lookalike from another
issuer is refused by name, and the 5 USDC paid resource run above is the
live testnet proof. There is no custody, no
escrow, no mainnet mode and no account system: whoever holds an invoice link
can see that invoice, which is fine for a testnet demo and not fine for a
business. Storage is one JSON file written atomically, enough for a single
process and not a database. Checking is on request rather than a background
stream: `/check` pages through the destination's 250 most recent
transactions (5 bounded Horizon pages), so a very busy account or a very
old invoice can still fall outside that window. Next worth building: a
stream watcher so receipts appear on their own, then mainnet hardening:
accounts, a real database and hosted facilitator operations. The quote,
settle, paid resource and facilitator verify/settle doors above already
run on testnet; mainnet is the step after that, and this README does not
claim it.
