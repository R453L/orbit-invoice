import test from "node:test";
import assert from "node:assert/strict";
import { createInvoice } from "../src/invoice.js";
import { evaluateTransactions, checkInvoice, withCodes, evaluatePayment } from "../src/verify.js";
import { keypairFromSeedBytes } from "../src/stellar.js";
const DEST = keypairFromSeedBytes(Buffer.alloc(32,1)).publicKey;
const FROM = keypairFromSeedBytes(Buffer.alloc(32,2)).publicKey;
const inv = () => createInvoice({ destination: DEST, amount: "20", description: "Work" });
const entry = (i, amount, ledger, over={}) => ({
  tx: { hash: String(ledger).padStart(64,"0"), successful:true, memo_type:"text", memo:i.memo, ledger, created_at:"2026-12-20T00:00:00Z", ...over },
  operations: [{ type:"payment", transaction_successful:true, to:DEST, from:FROM, asset_type:"native", amount }] });

test("installments with the same memo settle together", () => {
  const i = inv();
  const r = evaluateTransactions(i, [entry(i,"7.5000000",10), entry(i,"12.5000000",12)]);
  assert.equal(r.ok, true); assert.equal(r.payment.installmentCount, 2);
  assert.equal(r.payment.amountPaid, "20"); assert.equal(r.payment.ledger, 12);
});
test("a stroop short across installments refuses with code and exact shortfall", () => {
  const i = inv();
  const r = evaluateTransactions(i, [entry(i,"19.9999999",10)]);
  assert.equal(r.ok, false); assert.equal(r.reasonCodes[0].code, "UNDERPAID");
  assert.equal(r.reasonCodes[0].shortfallStroops, "1");
  assert.equal(r.reasonCodes[0].shortfall, "0.0000001");
  // and the one-stroop top-up with the same memo closes it
  assert.equal(evaluateTransactions(i, [entry(i,"19.9999999",10), entry(i,"0.0000001",11)]).ok, true);
});
test("another invoice's memo, a failed tx and a wrong asset never count", () => {
  const i = inv(), j = inv();
  assert.equal(evaluateTransactions(i, [entry(j,"20.0000000",10)]).reasonCodes[0].code, "NO_MATCHING_PAYMENT");
  assert.equal(evaluateTransactions(i, [entry(i,"20.0000000",10,{successful:false})]).ok, false);
  const wrong = entry(i,"20.0000000",10); wrong.operations[0].asset_type = "credit_alphanum4";
  assert.equal(evaluateTransactions(i, [wrong]).ok, false);
});
test("checkInvoice needs no hash: it finds the memo on the account", async () => {
  const i = inv(); const e = entry(i,"20.0000000",99);
  const fake = async (url) => ({ ok:true, status:200, json: async () => url.includes("/operations")
    ? { _embedded:{ records:e.operations } } : { _embedded:{ records:[e.tx] } } });
  const r = await checkInvoice(i, fake, "http://horizon.test");
  assert.equal(r.ok, true); assert.equal(r.payment.ledger, 99);
});
test("single-hash refusals carry stable codes too", () => {
  const i = inv();
  const r = withCodes(evaluatePayment(i, { hash:"a".repeat(64), successful:true, memo_type:"text", memo:"OI1-other", ledger:1 }, []), i);
  assert.ok(r.reasonCodes.some((c) => c.code === "MEMO_MISMATCH"));
});
test("MCP: initialize, list tools, unknown method", async () => {
  const { handle } = await import("../src/mcp.js");
  assert.equal((await handle({id:1,method:"initialize",params:{}})).result.serverInfo.name, "orbit-invoice");
  const tools = (await handle({id:2,method:"tools/list"})).result.tools.map(t=>t.name);
  assert.deepEqual(tools, ["orbit_create_invoice","orbit_check_invoice","orbit_get_invoice","orbit_quote_payment","orbit_get_paid_resource","orbit_list_invoices"]);
  assert.equal((await handle({id:3,method:"nope"})).error.code, -32601);
  assert.equal(await handle({method:"notifications/initialized"}), null);
});
test("the same transaction seen twice counts once, UNDERPAID never duplicates", () => {
  const i = inv();
  const e = entry(i, "19.9999999", 10);
  const r = evaluateTransactions(i, [e, structuredClone(e), structuredClone(e)]);
  assert.equal(r.ok, false);
  assert.equal(r.reasons.length, 1);
  assert.equal(r.reasonCodes.filter((c) => c.code === "UNDERPAID").length, 1);
  assert.equal(r.reasonCodes[0].shortfallStroops, "1");
  assert.equal(r.parts.length, 1);
});
