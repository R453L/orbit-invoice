import test from "node:test";
import assert from "node:assert/strict";
import { createInvoice } from "../src/invoice.js";
import { quoteBody, paymentRequirements } from "../src/x402.js";
import { makeServer } from "../src/server.js";
import { evaluateTransactions, evaluatePayment } from "../src/verify.js";
import { keypairFromSeedBytes } from "../src/stellar.js";

const DEST = keypairFromSeedBytes(Buffer.alloc(32, 1)).publicKey;
const FROM = keypairFromSeedBytes(Buffer.alloc(32, 2)).publicKey;
const ISSUER = keypairFromSeedBytes(Buffer.alloc(32, 3)).publicKey;

test("x402 quote carries exact stroops, memo, payTo and settle path", () => {
  const invoice = createInvoice({ destination: DEST, amount: "20", description: "Work" });
  const body = quoteBody(invoice);
  assert.equal(body.error, "payment required");
  assert.equal(body.accepts[0].maxAmountRequired, "200000000");
  assert.equal(body.accepts[0].payTo, DEST);
  assert.equal(body.accepts[0].memo, invoice.memo);
  assert.equal(body.accepts[0].settle, `/api/x402/settle/${invoice.id}`);
  assert.match(body.accepts[0].paymentUri, /^web\+stellar:pay\?/);
});

test("x402 quote names the issuer, so a lookalike asset cannot settle", () => {
  const invoice = createInvoice({ destination: DEST, amount: "5", assetCode: "USDC", assetIssuer: ISSUER });
  const req = paymentRequirements(invoice).accepts[0];
  assert.equal(req.asset, `USDC:${ISSUER}`);
  assert.match(req.paymentUri, /asset_code=USDC/);
});

async function withServer(check, fn) {
  const server = makeServer({ check, seed: false });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const res = await fetch(base + path, body === undefined ? {}
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try { return await fn(call); } finally { server.close(); }
}
const entry = (invoice, amount, ledger) => ({
  tx: { hash: String(ledger).padStart(64, "0"), successful: true, memo_type: "text",
    memo: invoice.memo, ledger, created_at: "2026-12-20T00:00:00Z" },
  operations: [{ type: "payment", transaction_successful: true, to: DEST, from: FROM,
    asset_type: "native", amount }],
});

test("x402 door: quote is 402, one stroop short settle is 402 with the shortfall, top-up settles 200", async () => {
  let paid = "19.9999999";
  await withServer(async (invoice) => evaluateTransactions(invoice, [entry(invoice, paid, 10)]), async (call) => {
    const quote = await call("/api/x402/quote", { destination: DEST, amount: "20", description: "Work" });
    assert.equal(quote.status, 402);
    const id = quote.body.invoice.id;
    assert.equal((await call(`/api/x402/quote/${id}`)).status, 402);
    const short = await call(`/api/x402/settle/${id}`, {});
    assert.equal(short.status, 402);
    assert.equal(short.body.settled, false);
    assert.equal(short.body.reasonCodes[0].code, "UNDERPAID");
    assert.equal(short.body.topUp.shortfallStroops, "1");
    paid = "20.0000000";
    const settled = await call(`/api/x402/settle/${id}`, {});
    assert.equal(settled.status, 200);
    assert.equal(settled.body.invoice.status, "paid");
    assert.equal((await call(`/api/x402/quote/${id}`)).status, 200, "a paid quote stops asking for money");
  });
});

test("MCP lists the quote and paid resource tools beside the original four", async () => {
  const { handle } = await import("../src/mcp.js");
  const tools = (await handle({ id: 9, method: "tools/list" })).result.tools.map((t) => t.name);
  assert.ok(tools.includes("orbit_quote_payment"));
  assert.ok(tools.includes("orbit_get_paid_resource"));
  assert.equal(tools.length, 6);
});

// Paid resource against a mocked Horizon: the verify seam hands the real
// decision function recorded-shape transactions, keyed by hash, exactly as
// verifyByHash would after fetching them. No network in the test.
const HASH = { short: "a".repeat(64), exact: "b".repeat(64), wrongMemo: "c".repeat(64) };
function mockedHorizon(invoiceRef) {
  return async (invoice, hash) => {
    const amounts = { [HASH.short]: "4.9999999", [HASH.exact]: "5.0000000", [HASH.wrongMemo]: "5.0000000" };
    return evaluatePayment(invoice, {
      hash, successful: true, memo_type: "text",
      memo: hash === HASH.wrongMemo ? "OI1-someoneelse" : invoice.memo,
      ledger: 42, created_at: "2026-12-26T00:00:00Z",
    }, [{ type: "payment", transaction_successful: true, to: DEST, from: FROM,
      asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: ISSUER,
      amount: amounts[hash] ?? "0" }]);
  };
}

test("paid resource: 402 without proof, 402 on wrong or short proof, 200 resource on settling proof", async () => {
  const server = makeServer({ verify: mockedHorizon(), seed: false });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const created = await fetch(`${base}/api/x402/resource`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: DEST, amount: "5", assetCode: "USDC",
        assetIssuer: ISSUER, description: "Agent report" }) });
    assert.equal(created.status, 402, "creating a paid resource answers 402");
    const quote = await created.json();
    const id = quote.invoice.id;
    assert.equal(quote.accepts[0].asset, `USDC:${ISSUER}`);
    assert.equal(quote.accepts[0].maxAmountRequired, "50000000");
    assert.equal(quote.accepts[0].payTo, DEST);
    assert.equal(quote.accepts[0].memo, quote.invoice.memo);
    assert.equal(quote.accepts[0].proofHeader, "X-PAYMENT");
    assert.equal(quote.resource, `/api/x402/resource/${id}`);

    const bare = await fetch(`${base}/api/x402/resource/${id}`);
    assert.equal(bare.status, 402, "no proof header, no resource");
    assert.equal((await bare.json()).error, "payment required");

    const garbage = await fetch(`${base}/api/x402/resource/${id}`,
      { headers: { "x-payment": "not-a-hash" } });
    assert.equal(garbage.status, 402);
    assert.equal((await garbage.json()).reasonCodes[0].code, "PAYMENT_PROOF_INVALID");

    const wrong = await fetch(`${base}/api/x402/resource/${id}`,
      { headers: { "x-payment": HASH.wrongMemo } });
    assert.equal(wrong.status, 402, "another invoice payment never unlocks");
    assert.equal((await wrong.json()).reasonCodes[0].code, "MEMO_MISMATCH");

    const short = await fetch(`${base}/api/x402/resource/${id}`,
      { headers: { "x-payment": HASH.short } });
    assert.equal(short.status, 402, "one stroop short in USDC is still short");
    const shortBody = await short.json();
    assert.equal(shortBody.settled, false);
    assert.equal(shortBody.reasonCodes[0].code, "UNDERPAID");
    assert.equal(shortBody.reasonCodes[0].shortfallStroops, "1");

    // x402 clients retry with a base64 JSON proof payload.
    const proof = Buffer.from(JSON.stringify({ transactionHash: HASH.exact })).toString("base64");
    const paid = await fetch(`${base}/api/x402/resource/${id}`,
      { headers: { "x-payment": proof } });
    assert.equal(paid.status, 200, "settling proof unlocks the resource");
    const body = await paid.json();
    assert.equal(body.settled, true);
    assert.equal(body.resource.kind, "paid-invoice-report");
    assert.equal(body.resource.payment.transactionHash, HASH.exact);
    assert.equal(body.invoice.status, "paid");
    const settlement = JSON.parse(Buffer.from(
      paid.headers.get("x-payment-response"), "base64").toString("utf8"));
    assert.equal(settlement.success, true);
    assert.equal(settlement.transactionHash, HASH.exact);

    const again = await fetch(`${base}/api/x402/resource/${id}`);
    assert.equal(again.status, 200, "a paid resource stops asking for money");
  } finally { server.close(); }
});

test("stellar builders encode issued asset, trustline and path payment XDR", async () => {
  const { buildPaymentTransaction, buildTransaction, changeTrustOperation,
    pathPaymentStrictSendOperation, keypairFromSeedBytes } = await import("../src/stellar.js");
  const source = keypairFromSeedBytes(Buffer.alloc(32, 7));
  const asset = { code: "USDC", issuer: ISSUER };
  const pay = buildPaymentTransaction({ source, destination: DEST,
    amountStroops: 50000000n, memo: "OI1-test", sequence: 1n, asset });
  assert.ok(pay.includes(Buffer.from("USDC")), "asset code is in the XDR");
  const trust = buildTransaction({ source, sequence: 2n,
    operations: [changeTrustOperation({ asset })] });
  assert.ok(trust.includes(Buffer.from("USDC")));
  const path = buildTransaction({ source, sequence: 3n,
    operations: [pathPaymentStrictSendOperation({ destination: source.publicKey,
      sendAmountStroops: 200000000n, destAsset: asset, destMinStroops: 10000000n })] });
  assert.ok(path.length > trust.length);
  assert.throws(() => buildTransaction({ source, sequence: 4n, operations: [] }),
    /at least one operation/);
});

test("facilitator shape: verify is a dry run, settle records the receipt", async () => {
  await withServer(async (invoice) => evaluateTransactions(invoice, [entry(invoice, "20.0000000", 11)]), async (call) => {
    const quote = await call("/api/x402/quote", { destination: DEST, amount: "20", description: "Work" });
    const id = quote.body.invoice.id;
    const dry = await call("/api/x402/verify", { invoiceId: id });
    assert.equal(dry.status, 200);
    assert.equal(dry.body.isValid, true);
    assert.equal(dry.body.dryRun, true);
    assert.equal(dry.body.invoice.status, "open", "verify must not mark paid");
    const settled = await call("/api/x402/settle", { invoiceId: id });
    assert.equal(settled.status, 200);
    assert.equal(settled.body.settled, true);
    assert.equal(settled.body.invoice.status, "paid");
    const missing = await call("/api/x402/verify", { invoiceId: "nope" });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.isValid, false);
  });
});
