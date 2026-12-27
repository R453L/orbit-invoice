# Orbit Invoice, DoraHacks submission text

Copy each block into the matching DoraHacks field. The repository README
carries the judge path, so this text sells the problem and the proof rather
than repeating the run instructions. Repository URL and video link are
filled and public.

## Project name

Orbit Invoice

## One line summary

38 of 38 tests pass, 3 real testnet XLM transactions and one live 5 USDC
payment through an x402 style paid resource were judged by the app itself,
and an invoice paid 1 stroop short, 19.9999999 of 20 XLM, stays open with
the exact shortfall named, because the checker reads Horizon instead of
trusting a screenshot.

## Tags

Stellar, testnet, payments, invoicing, agents, Horizon, SEP-0007, USDC, x402

## Description

### The problem

A freelancer in one country invoices a client in another, the client says
they paid, and both sides end up trading screenshots. Screenshots can be old,
cropped, or simply for a different invoice of the same amount. The payment
itself is not the hard part any more. Agreeing on whether it happened, for
this invoice, in full, is the hard part, and it eats the time of exactly the
people who can least afford to chase it.

Orbit Invoice takes that argument off both of them. The freelancer writes an
amount and what it is for, and gets back a shareable pay page with its own
memo and a prefilled SEP-0007 wallet link. The client pays from any wallet,
straight to the freelancer's account. Then the app fetches the transaction
from Horizon and checks the ledger result, the memo, the destination, the
asset and the amount, down to the stroop, before it ever uses the word paid.
The receipt shows the full transaction hash, so neither side has to trust the
app either.

### The case that matters

I paid one of my own invoices one stroop short on purpose. The invoice asked
for 20 XLM, the payment sent 19.9999999, and the transaction succeeded on the
ledger. Orbit Invoice refused to close the invoice and answered `underpaid:
received 19.9999999 XLM of 20 XLM due`.

That refusal is the project. A checker that rounds, or that only looks for a
payment of roughly the right size to roughly the right account, would have
called that invoice paid. Money is never a float anywhere in this codebase,
amounts travel as decimal strings and become BigInt stroops at the door, so
that stroop has nowhere to hide. The demo video shows the app re-asking
Horizon live for that same hash, and the seeded home page lets a judge do it
again in one click.

### What runs, with the hashes

Everything below ran on Stellar testnet on 20 December 2026, through the
public API of this same server, and the app judged each case itself. I did
not hand-write these results into a file.

| Case | Due | Sent | Ledger | Transaction |
|---|---|---|---|---|
| Exact, invoice paid | 12.5 XLM | 12.5 XLM | 6347612 | [feaa5b1198903a3f](https://stellar.expert/explorer/testnet/tx/feaa5b1198903a3f3597e189b885501e19a03291c49503257754e4a91fb371b3) |
| One stroop short, refused | 20 XLM | 19.9999999 XLM | 6347614 | [256f3b42f5860079](https://stellar.expert/explorer/testnet/tx/256f3b42f5860079425540144f18b075464f5877f9c68f4d15650a355efbcb9e) |
| Overpaid, bonus recorded | 8 XLM | 9.25 XLM | 6347616 | [d1e3ceb547878ac9](https://stellar.expert/explorer/testnet/tx/d1e3ceb547878ac9f4c61c397899ea3368dd60092142e8118536ffae9be992cb) |

Full hashes: `feaa5b1198903a3f3597e189b885501e19a03291c49503257754e4a91fb371b3`,
`256f3b42f5860079425540144f18b075464f5877f9c68f4d15650a355efbcb9e`,
`d1e3ceb547878ac9f4c61c397899ea3368dd60092142e8118536ffae9be992cb`. Demo
accounts, both funded by Friendbot: payer
`GCM4KCETD7QSZKR4P4AYE37D4GZKEETSTCJZQVUKBPR6G3D7DECRGGF5`, payee
`GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR`. Secret seeds are
not in the repository and never were.

The overpaid case matters too, in a quieter way. The client added a bonus, so
the receipt records 9.25 received against 8 due and names the extra 1.25
separately. A tool that swallows the difference creates the next argument
instead of ending this one.

On 26 December I ran the stablecoin case live as well, through the x402
paid resource door. Both demo accounts added trustlines for testnet USDC
issued by Circle's testnet issuer
`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, the payer
bought USDC with 20 XLM through a path payment, and a 5 USDC paid resource
answered 402, answered 402 again when retried with the old XLM payment
hash as proof (`MEMO_MISMATCH`, `WRONG_ASSET`), and answered 200 with the
resource once retried with the real payment in the `X-PAYMENT` header:
transaction `0bdb6585d5246a1a7cef68b1e2521340695a81c9436a0fdba1fcaaa2e31decdd`,
ledger 6455073, memo `OI1-h73_URRcCLxV`. The full record is in
`demo/evidence-usdc.json`, and `node scripts/usdc-testnet-demo.mjs`
re-runs it with a fresh invoice.

### Why Stellar

Stellar is the reason this can be strict at all. Text memos give one payment
a name that belongs to one invoice, so matching is exact rather than guessed
from amounts and timestamps. Seven decimal places mean a stroop is a real,
checkable unit, and Horizon answers questions about a transaction and its
operations in plain JSON, which is what makes the checker a small pure
function instead of a service. SEP-0007 means the payer opens a prefilled
request in a wallet they already have, instead of copying a 56 character
address and a memo by hand and getting one character wrong. Fees are low
enough that a freelancer invoicing for a small job is not punished for it, and
Friendbot let me prove the whole flow with real ledgers and no money.

Stellar spent 2026 building toward agent payments, and that direction is why
the API came first here rather than last. When an agent pays for work, nobody
is going to look at a screenshot. Something has to decide, in code, whether
that payment settled that request, and it has to give a reason a program can
act on.

### What is new here, stated carefully

An invoice app is not a new idea, and I will not dress it up as one. Two
choices are the twist. First, the request is agent ready from the first line:
the three screens talk to the same JSON API an agent would use, so the screens
prove the API rather than sitting beside it. Second, a refusal always names
every reason. Wrong memo, wrong destination, wrong asset, a transaction that
failed on the ledger, or underpaid by exactly how much, each comes back by
name with HTTP 422. Most checkers answer paid or not paid. A program cannot do
anything useful with not paid. It can top up a shortfall it has been told the
size of.

### How it is built

Node 20 or newer, and nothing to install. The repository has zero
dependencies, for the app, the tests and the testnet demo alike, because a
judge who cannot get it running cannot score it.

- `src/verify.js` holds the decision as one pure function. The network layer
  hands it a live Horizon response, the tests hand it a recorded one, and the
  logic under test is the logic that ships. Split payment operations to the
  same destination add up, and the first verified payment stands once an
  invoice is paid.
- `src/invoice.js` keeps money exact in stroops, validates destinations
  through the full StrKey checksum, and builds the SEP-0007 link. A secret
  seed cannot pass as a destination, because it carries a different version
  byte.
- `src/stellar.js` is the narrow slice of Stellar this project needs: StrKey
  encoding with CRC16, Ed25519 keypairs through Node's own crypto, and XDR for
  one native payment with a text memo. It is not an SDK and does not try to
  be. Keeping it in tree is what makes the whole thing install free.
- `src/server.js` serves the screens and the API from one process, with the
  verifier injectable so the end to end tests run the real HTTP layer offline.
  Invoices persist to one JSON file written atomically, and an empty store
  seeds itself with the three proof invoices, so a fresh clone shows the
  evidence on its home page instead of an empty form.
- `scripts/testnet-demo.mjs` rebuilds the whole proof with fresh accounts. If
  a public endpoint drops a socket mid submission, it checks the hash on
  Horizon before it retries anything, so a retry cannot pay twice. That
  happened twice while I was building it, and the guard held.

Thirty-eight tests pass offline. Three of them replay the real Horizon responses
from the transactions above through the real HTTP layer, so the response
shapes are real rather than imagined, and the rest cover exact stroop
arithmetic, checksum and seed refusal, the memo limit, each refusal reason by
name, split payments, restart persistence, and the seeded judge path.

### Who would use it

Freelancers and small studios who bill across borders and already get paid in
crypto, plus the agents increasingly doing that billing for them. The honest
version of the market case is narrow: this does not win anyone over from a
bank transfer, and it is not trying to. It removes one specific, recurring
cost for people who are already on these rails, the back and forth over
whether a payment landed and what it was for. It holds no funds and asks for
no keys, which is what makes it something a careful person could actually
adopt without trusting me.

### The agent path runs, it is not a roadmap line

`src/mcp.js` is a Model Context Protocol server over stdio with six tools,
so an MCP client can create an invoice and then ask whether Horizon says it
is settled. Settlement is by memo rather than by one hash: the checker finds
every successful transaction carrying the memo and adds them up, so
installments count and so does topping up the one missing stroop. A refusal
returns stable codes such as `UNDERPAID` with `shortfallStroops: "1"` and a
prefilled top-up link, which is an answer a program can finish the job from.
I checked that live against Horizon on 20 December, through the screen, the
HTTP API and the MCP tool, and all three gave the same one-stroop refusal
because they share one decision function.

### Quote, pay, settle, unlock: the x402 style door

An agent that pays for work should not need a human invoice first.
`POST /api/x402/quote` answers HTTP 402 with machine readable payment
requirements, asset with issuer, exact stroops, payTo, memo, SEP-0007 link
and settle path. After paying, `POST /api/x402/settle/:id` re-asks Horizon
through the same decision function as the screens. Settled is 200 with the
receipt; one stroop short is 402 again with `UNDERPAID`, the exact
shortfall and a top-up link.

The paid resource completes the retry loop: `POST /api/x402/resource`
answers 402 with the requirements and the proof header to retry with,
`GET /api/x402/resource/:id` answers 402 until the retry carries an
`X-PAYMENT` proof header, and the header is never trusted on its own. The
hash is judged on Horizon, a wrong or short payment answers 402 again
with reason codes, and only a settling payment answers 200 with the
resource and an `X-PAYMENT-RESPONSE` settlement header. That is the loop
the live 5 USDC run above went through. The facilitator door is the same
two calls a facilitator client already knows, `POST /api/x402/verify` as a
dry run that answers `isValid` without marking the invoice paid, and
`POST /api/x402/settle` that judges on Horizon and records the receipt.
Because the server holds no keys, any agent framework can put that shape
in front of a Stellar account without trusting it with funds. I am not
claiming full x402 protocol compliance; the shape is x402, the proof is
Horizon, and tests cover quote, refusal, top-up settlement, the paid
resource loop and the facilitator dry run against a mocked Horizon.

Plain payments and path payments both settle, so a payer whose wallet
swaps XLM into USDC on the way still pays the invoice; the checker judges
the destination amount and asset Horizon records, issuer included, and a
lookalike asset arriving by path payment is refused by name. The API
describes itself at `GET /openapi.json`, and if Horizon is unreachable or
rate limiting the API retries with backoff, then answers 502 with code
`HORIZON_UNAVAILABLE`, never a false refusal. Thirty-eight tests cover
these paths, including the MCP server over real stdio.

### What does not run yet

Testnet only, and every screen says so. Issued assets, USDC included, work
in code, tests and on the testnet ledger, with the issuer checked as
strictly as the amount, and a same-code lookalike from another issuer is
refused by name. There is no account system, which means whoever holds an invoice link
can see that invoice: fine for a testnet demo, not fine for a business. There
is no custody and no escrow. Storage on the hosted demo is one Cloudflare
Durable Object with SQLite, and the Node server uses one JSON file, enough
for a single process and not a multi-tenant database. Checking happens on request and pages through
the destination's 250 most recent transactions, so it is not yet a background
stream, and there is no Soroban contract here. The x402 door borrows the
402 shape and the facilitator verify and settle calls; full x402 protocol
compliance is not claimed.

Next, in the order I would build it: a stream watcher so receipts appear
on their own, then mainnet hardening with accounts and a real database on
top of the quote, settle, paid resource and facilitator doors that
already run.

### Try it in 60 seconds

Live demo: https://orbit-invoice.branch-plume.workers.dev
Open it, click **One stroop short, refused**. No install, no account, no hash
to paste: the app asks Horizon testnet live and names the missing stroop.
Invoices created on the hosted demo persist in a Cloudflare Durable Object,
and the three proof cases are always seeded. Or run it yourself: `npm test && npm start`, open
http://localhost:3000, same click, persistent store.

### The full path

```
git clone https://github.com/R453L/orbit-invoice
cd orbit-invoice
npm test
npm start
```

Open http://localhost:3000. The three cases above are already on the home
page. The middle case needs no hash pasted: it re-asks Horizon live for every
transaction carrying the invoice memo, so the refusal you see is the app
judging the ledger again rather than showing you a saved picture. Only that
one step needs an internet connection.

Demo video: https://youtu.be/MLPdmLiK_T8. It runs 90 seconds and shows the product
running: the seeded proof cases, the one-stroop refusal re-checked live,
the x402 paid resource loop in USDC, and the receipts. The live demo above is the fastest way to re-run the
one-stroop check yourself.

### A note on how this was built

I built this during the hackathon window with AI assistance, and the narration
on the demo video is synthesized rather than my own voice. The code, the
tests and the transactions are all in the repository for anyone to run
and check, which I would rather rely on than on any claim about the process.

## Fields to fill at submission

- Repository: https://github.com/R453L/orbit-invoice, public, MIT licensed
- Live demo: https://orbit-invoice.branch-plume.workers.dev
- Demo video: https://youtu.be/MLPdmLiK_T8
- Testnet transactions: the three XLM hashes above plus the 5 USDC payment `0bdb6585d5246a1a7cef68b1e2521340695a81c9436a0fdba1fcaaa2e31decdd`
- Team: solo
