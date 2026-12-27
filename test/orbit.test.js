import test from "node:test";
import assert from "node:assert/strict";
import { createInvoice, toStroops, fromStroops, paymentUri } from "../src/invoice.js";
import { evaluatePayment } from "../src/verify.js";
import { keypairFromSeedBytes } from "../src/stellar.js";

// Real checksummed account ids, derived from fixed bytes so the tests stay
// deterministic. Made up G strings no longer pass validation, on purpose.
const DEST = keypairFromSeedBytes(Buffer.alloc(32, 1)).publicKey;
const OTHER = keypairFromSeedBytes(Buffer.alloc(32, 3)).publicKey;
const invoice = () => createInvoice({ destination: DEST, amount: "12.5", description: "Logo work" });
const txFor = (inv, over = {}) => ({
  hash: "a".repeat(64), successful: true, memo_type: "text", memo: inv.memo,
  ledger: 12345, created_at: "2026-12-20T00:00:00Z", ...over,
});
const opFor = (over = {}) => ({
  type: "payment", transaction_successful: true, to: DEST,
  from: keypairFromSeedBytes(Buffer.alloc(32, 2)).publicKey, asset_type: "native", amount: "12.5000000", ...over,
});

test("amounts stay exact in stroops, never floats", () => {
  assert.equal(toStroops("0.0000001"), 1n);
  assert.equal(toStroops("12.5"), 125_000_000n);
  assert.equal(fromStroops(125_000_000n), "12.5");
  assert.throws(() => toStroops("1.00000001"), /7 places/);
  assert.throws(() => toStroops("0"), /greater than zero/);
  assert.throws(() => toStroops(12.5), /decimal string/);
});

test("secret seeds and malformed destinations are refused", () => {
  assert.throws(() => createInvoice({ destination: "S" + "A".repeat(55), amount: "1" }), /never send a secret/i);
  assert.throws(() => createInvoice({ destination: "G123", amount: "1" }));
});

test("memo fits the 28 byte Stellar text memo limit and URI is prefilled", () => {
  const inv = invoice();
  assert.ok(Buffer.byteLength(inv.memo) <= 28);
  const uri = paymentUri(inv);
  assert.ok(uri.startsWith("web+stellar:pay?"));
  assert.ok(uri.includes(encodeURIComponent(inv.memo)));
});

test("exact payment settles, overpayment is recorded", () => {
  const inv = invoice();
  assert.equal(evaluatePayment(inv, txFor(inv), [opFor()]).ok, true);
  const over = evaluatePayment(inv, txFor(inv), [opFor({ amount: "13.0000000" })]);
  assert.equal(over.payment.overpaidBy, "0.5");
});

test("wrong memo, wrong destination, wrong asset, underpayment and failed tx each fail by name", () => {
  const inv = invoice();
  const cases = [
    [txFor(inv, { memo: "OI1-other" }), [opFor()], /memo does not match/],
    [txFor(inv), [opFor({ to: OTHER })], /destination/],
    [txFor(inv), [opFor({ asset_type: "credit_alphanum4" })], /not native XLM/],
    [txFor(inv), [opFor({ amount: "12.4999999" })], /underpaid/],
    [txFor(inv, { successful: false }), [opFor()], /did not succeed/],
    [txFor(inv), [], /no payment operation/],
  ];
  for (const [tx, ops, pattern] of cases) {
    const r = evaluatePayment(inv, tx, ops);
    assert.equal(r.ok, false);
    assert.match(r.reasons.join("; "), pattern);
  }
});

test("split payment operations to the same destination add up", () => {
  const inv = invoice();
  const r = evaluatePayment(inv, txFor(inv), [opFor({ amount: "6.0000000" }), opFor({ amount: "6.5000000" })]);
  assert.equal(r.ok, true);
});
