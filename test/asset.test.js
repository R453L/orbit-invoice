import test from "node:test";
import assert from "node:assert/strict";
import { createInvoice, paymentUri } from "../src/invoice.js";
import { evaluatePayment, evaluateTransactions, checkInvoice } from "../src/verify.js";

const DEST = "GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR";
const ISSUER = "GCM4KCETD7QSZKR4P4AYE37D4GZKEETSTCJZQVUKBPR6G3D7DECRGGF5";
const LOOKALIKE = DEST;
const usdc = () => createInvoice({ destination: DEST, amount: "100", assetCode: "USDC", assetIssuer: ISSUER });
const txFor = (inv, hash = "a".repeat(64)) => ({ successful: true, memo_type: "text", memo: inv.memo, hash, ledger: 1, created_at: "2026-12-25T00:00:00Z" });
const op = (amount, issuer = ISSUER) => ({ type: "payment", transaction_successful: true, to: DEST, from: ISSUER, amount, asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: issuer });

test("issued asset invoice carries code and issuer into the SEP-0007 link", () => {
  const inv = usdc();
  assert.deepEqual(inv.asset, { code: "USDC", issuer: ISSUER });
  const uri = paymentUri(inv);
  assert.match(uri, /asset_code=USDC/);
  assert.ok(uri.includes(`asset_issuer=${ISSUER}`));
  assert.deepEqual(createInvoice({ destination: DEST, amount: "1" }).asset, { code: "XLM", issuer: null });
});

test("a same-code lookalike from another issuer never settles, by name", () => {
  const inv = usdc();
  const r = evaluatePayment(inv, txFor(inv), [op("100.0000000", LOOKALIKE)]);
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(" "), /not USDC issued by/);
});

test("exact issued payment settles and installments add up in that asset", () => {
  const inv = usdc();
  assert.equal(evaluatePayment(inv, txFor(inv), [op("100.0000000")]).ok, true);
  const agg = evaluateTransactions(inv, [
    { tx: txFor(inv, "b".repeat(64)), operations: [op("60.0000000")] },
    { tx: { ...txFor(inv, "c".repeat(64)), ledger: 2 }, operations: [op("40.0000000")] },
  ]);
  assert.equal(agg.ok, true);
  assert.equal(agg.payment.amountPaid, "100");
  assert.equal(agg.payment.asset.code, "USDC");
});

test("ambiguous asset input is refused at creation", () => {
  assert.throws(() => createInvoice({ destination: DEST, amount: "1", assetCode: "USDC" }), /assetIssuer/);
  assert.throws(() => createInvoice({ destination: DEST, amount: "1", assetCode: "XLM", assetIssuer: ISSUER }), /native/);
  assert.throws(() => createInvoice({ destination: DEST, amount: "1", assetCode: "US DC!", assetIssuer: ISSUER }), /assetCode/);
});

test("checkInvoice pages past the newest 50 transactions, bounded", async () => {
  const inv = createInvoice({ destination: DEST, amount: "5" });
  const filler = Array.from({ length: 50 }, (_, i) => ({ successful: true, memo_type: "text", memo: `OTHER-${i}`, hash: "d".repeat(64) }));
  const hit = { successful: true, memo_type: "text", memo: inv.memo, hash: "e".repeat(64), ledger: 9, created_at: "2026-12-25T00:00:00Z" };
  const pages = [
    { _embedded: { records: filler }, _links: { next: { href: "https://horizon.test/page2" } } },
    { _embedded: { records: [hit] }, _links: { next: { href: "https://horizon.test/page3" } } },
  ];
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    const body = String(url).includes("/operations")
      ? { _embedded: { records: [{ type: "payment", transaction_successful: true, to: DEST, from: ISSUER, amount: "5.0000000", asset_type: "native" }] } }
      : pages.shift() ?? { _embedded: { records: [] } };
    return { ok: true, status: 200, json: async () => body };
  };
  const r = await checkInvoice(inv, fetchImpl, "https://horizon.test");
  assert.equal(r.ok, true);
  assert.ok(calls >= 3);
});
