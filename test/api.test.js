import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeServer } from "../src/server.js";
import workerSeed from "../src/seed.js";
import { evaluatePayment } from "../src/verify.js";
import { isValidAccountId, keypairFromSeedBytes, buildPaymentTransaction, signTransaction } from "../src/stellar.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/horizon-${name}.json`, import.meta.url), "utf8"));
const DEST = keypairFromSeedBytes(Buffer.alloc(32, 1)).publicKey;

// The recorded Horizon responses, replayed through the real HTTP layer.
// The verifier looks a hash up in the fixtures instead of the network, so
// the tests stay offline while the shapes stay real.
async function withServer(fn, options = {}) {
  const recorded = ["exact", "underpaid", "overpaid"].map(fixture);
  const server = makeServer({
    ...options,
    verify: async (invoice, hash) => {
      const hit = recorded.find((r) => r.transaction.hash === hash);
      return hit ? evaluatePayment(invoice, hit.transaction, hit.operations)
                 : { ok: false, reasons: ["transaction not found on Horizon testnet"] };
    },
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const res = await fetch(base + path, body === undefined ? {} :
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, type: res.headers.get("content-type"), text: await res.text() };
  };
  const json = async (path, body) => { const r = await call(path, body); return { ...r, body: JSON.parse(r.text) }; };
  try { return await fn({ call, json }); } finally { server.close(); }
}

test("recorded Horizon fixtures: exact settles, one stroop short is refused, overpay is kept", () => {
  const exact = fixture("exact");
  const settled = evaluatePayment(exact.invoice, exact.transaction, exact.operations);
  assert.equal(settled.ok, true);
  assert.equal(settled.payment.transactionHash, exact.transaction.hash);
  assert.equal(settled.payment.amountPaid, exact.invoice.amount);

  const under = fixture("underpaid");
  const refused = evaluatePayment(under.invoice, under.transaction, under.operations);
  assert.equal(refused.ok, false);
  assert.match(refused.reasons.join(" "), /underpaid: received 19\.9999999 XLM of 20 XLM/);

  const over = fixture("overpaid");
  const kept = evaluatePayment(over.invoice, over.transaction, over.operations);
  assert.equal(kept.ok, true);
  assert.equal(kept.payment.overpaidBy, "1.25");
  for (const f of [exact, under, over]) assert.equal(f.transaction.successful, true);
});

test("end to end: create and fetch, and a payment for another invoice leaves it open", async () => {
  await withServer(async ({ json }) => {
    const under = fixture("underpaid"), exact = fixture("exact");
    // The fixture invoices carry the memos the real transactions used, so
    // the store is seeded by creating through the API and then the verify
    // path is exercised with real hashes against mismatched and matched data.
    const created = await json("/api/invoices", { destination: DEST, amount: "12.5", description: "Logo work", payeeName: "Studio" });
    assert.equal(created.status, 201);
    assert.match(created.body.paymentUri, /^web\+stellar:pay\?/);
    const id = created.body.invoice.id;

    const fetched = await json(`/api/invoices/${id}`);
    assert.equal(fetched.body.invoice.status, "open");
    assert.equal((await json("/api/invoices")).body.invoices.length, 1);

    const wrong = await json(`/api/invoices/${id}/verify`, { transactionHash: exact.transaction.hash });
    assert.equal(wrong.status, 422);
    assert.match(wrong.body.reasons.join(" "), /memo does not match/);

    const missing = await json(`/api/invoices/${id}/verify`, { transactionHash: "0".repeat(64) });
    assert.equal(missing.status, 422);
    assert.match(missing.body.reasons.join(" "), /not found/);
    assert.equal((await json(`/api/invoices/${id}`)).body.invoice.status, "open", "a refused payment must not close the invoice");
    assert.ok(under.transaction.hash);
  });
});

test("end to end: a real recorded payment settles its own invoice and survives a restart", async () => {
  const dataFile = join(mkdtempSync(join(tmpdir(), "orbit-")), "invoices.json");
  const exact = fixture("exact");
  const { writeFileSync, mkdirSync } = await import("node:fs");
  mkdirSync(join(dataFile, ".."), { recursive: true });
  writeFileSync(dataFile, JSON.stringify([exact.invoice]));

  await withServer(async ({ json }) => {
    const settled = await json(`/api/invoices/${exact.invoice.id}/verify`, { transactionHash: exact.transaction.hash });
    assert.equal(settled.status, 200);
    assert.equal(settled.body.invoice.status, "paid");
    assert.equal(settled.body.invoice.payment.ledger, exact.transaction.ledger);
    const again = await json(`/api/invoices/${exact.invoice.id}/verify`, { transactionHash: fixture("overpaid").transaction.hash });
    assert.match(again.body.note, /first verified payment stands/);
  }, { dataFile });

  await withServer(async ({ json }) => {
    const after = await json(`/api/invoices/${exact.invoice.id}`);
    assert.equal(after.body.invoice.status, "paid", "receipt must come back after a restart");
  }, { dataFile });
});

test("the three screens and their assets are served, unknown routes are not", async () => {
  await withServer(async ({ call, json }) => {
    for (const path of ["/", "/pay/abc123", "/receipt/abc123"]) {
      const page = await call(path);
      assert.equal(page.status, 200, path);
      assert.match(page.type, /text\/html/);
      assert.match(page.text, /Orbit/);
    }
    assert.match((await call("/styles.css")).type, /text\/css/);
    assert.match((await call("/app.js")).type, /javascript/);
    assert.equal((await json("/api/invoices/nope")).status, 404);
    assert.equal((await json("/health")).body.network, "testnet");
    const bad = await json("/api/invoices", { destination: DEST.slice(0, 55) + (DEST[55] === "A" ? "B" : "A"), amount: "1" });
    assert.equal(bad.status, 400, "a broken StrKey checksum must be refused");
  });
});

test("StrKey checksums and transaction signing are deterministic and self consistent", () => {
  const keypair = keypairFromSeedBytes(Buffer.alloc(32, 7));
  assert.equal(isValidAccountId(keypair.publicKey), true);
  assert.equal(isValidAccountId(keypair.publicKey.toLowerCase()), false);
  const tx = buildPaymentTransaction({ source: keypair, destination: DEST, amountStroops: 1n, memo: "OI1-test", sequence: 42n });
  const signed = signTransaction(tx, keypair);
  assert.match(signed.hash, /^[0-9a-f]{64}$/);
  assert.equal(signTransaction(tx, keypair).envelopeXdr, signed.envelopeXdr, "Ed25519 signing is deterministic");
  assert.throws(() => buildPaymentTransaction({ source: keypair, destination: DEST, amountStroops: 1n, memo: "x".repeat(29), sequence: 1n }), /28 bytes/);
});

test("a fresh store seeds the three testnet proof invoices, and seed off stays empty", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-seed-"));
  await withServer(async ({ json }) => {
    const { body } = await json("/api/invoices");
    assert.equal(body.invoices.length, 3);
    // The Worker bundle seeds from src/seed.js; it must never drift.
    assert.deepEqual([...workerSeed].sort((a, b) => a.id.localeCompare(b.id)),
      [...body.invoices].sort((a, b) => a.id.localeCompare(b.id)));
    const byId = Object.fromEntries(body.invoices.map((i) => [i.id, i]));
    assert.equal(byId["KHo93njuNnGa"].status, "paid");
    assert.equal(byId["HVP-apUNtcnh"].status, "open"); // a stroop short never closed it
    assert.equal(byId["na5d4lY7XOFP"].payment.overpaidBy, "1.25");
    // The open one still refuses its real recorded payment, with the reason.
    const refused = await json("/api/invoices/HVP-apUNtcnh/verify",
      { transactionHash: "256f3b42f5860079425540144f18b075464f5877f9c68f4d15650a355efbcb9e" });
    assert.equal(refused.status, 422);
    assert.match(refused.body.reasons[0], /underpaid: received 19\.9999999 XLM of 20 XLM due/);
  }, { dataFile: join(dir, "invoices.json") });
  await withServer(async ({ json }) => {
    assert.equal((await json("/api/invoices")).body.invoices.length, 0);
  }, { dataFile: join(dir, "empty.json"), seed: false });
});
