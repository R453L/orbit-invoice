import test from "node:test";
import assert from "node:assert/strict";
import { createInvoice } from "../src/invoice.js";
import { evaluatePayment, evaluateTransactions, verifyByHash, checkInvoice, HorizonError } from "../src/verify.js";
import { makeServer } from "../src/server.js";
import worker from "../src/worker.js";
import { keypairFromSeedBytes } from "../src/stellar.js";

const DEST = keypairFromSeedBytes(Buffer.alloc(32, 1)).publicKey;
const FROM = keypairFromSeedBytes(Buffer.alloc(32, 2)).publicKey;
const ISSUER = keypairFromSeedBytes(Buffer.alloc(32, 3)).publicKey;
const noSleep = async () => {};
const txFor = (invoice, hash = "a".repeat(64)) => ({
  hash, successful: true, memo_type: "text", memo: invoice.memo,
  ledger: 7000000, created_at: "2026-12-26T00:00:00Z",
});

test("path payments settle: wallet swaps XLM, freelancer receives USDC", () => {
  const invoice = createInvoice({ destination: DEST, amount: "5", assetCode: "USDC", assetIssuer: ISSUER });
  // Horizon shape for path_payment_strict_send: amount and asset_* are the
  // destination side, source_* is what the payer spent.
  const op = { type: "path_payment_strict_send", transaction_successful: true, from: FROM, to: DEST,
    amount: "5.0000000", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: ISSUER,
    source_amount: "28.4000000", source_asset_type: "native" };
  const settled = evaluatePayment(invoice, txFor(invoice), [op]);
  assert.equal(settled.ok, true);
  assert.equal(settled.payment.amountPaid, "5");

  const strictReceive = { ...op, type: "path_payment_strict_receive" };
  assert.equal(evaluateTransactions(invoice, [{ tx: txFor(invoice), operations: [strictReceive] }]).ok, true);

  // A lookalike USDC arriving by path payment is still refused by name.
  const lookalike = { ...op, asset_issuer: FROM };
  const refused = evaluatePayment(invoice, txFor(invoice), [lookalike]);
  assert.equal(refused.ok, false);
  assert.match(refused.reasons.join(" "), /payment asset is not USDC issued by/);

  // One stroop short by path payment names the exact shortfall too.
  const short = evaluateTransactions(invoice, [{ tx: txFor(invoice), operations: [{ ...op, amount: "4.9999999" }] }]);
  assert.equal(short.ok, false);
  assert.equal(short.reasonCodes[0].code, "UNDERPAID");
  assert.equal(short.reasonCodes[0].shortfallStroops, "1");
});

test("Horizon 429 and 5xx are retried, 404 is a real answer, exhaustion is HorizonError", async () => {
  const invoice = createInvoice({ destination: DEST, amount: "1" });
  const hash = "b".repeat(64);
  let calls = 0;
  const flaky = async (url) => {
    calls++;
    if (calls <= 2) return { ok: false, status: calls === 1 ? 429 : 503, json: async () => ({}) };
    if (url.endsWith("/operations?limit=100")) return { ok: true, status: 200,
      json: async () => ({ _embedded: { records: [{ type: "payment", transaction_successful: true,
        from: FROM, to: DEST, amount: "1.0000000", asset_type: "native" }] } }) };
    return { ok: true, status: 200, json: async () => txFor(invoice, hash) };
  };
  const settled = await verifyByHash(invoice, hash, flaky, "https://horizon.test", { sleep: noSleep });
  assert.equal(settled.ok, true);
  assert.equal(calls, 4, "two retries, then transaction and operations");

  let notFoundCalls = 0;
  const missing = await verifyByHash(invoice, hash, async () => {
    notFoundCalls++; return { ok: false, status: 404, json: async () => ({}) };
  }, "https://horizon.test", { sleep: noSleep });
  assert.equal(missing.ok, false);
  assert.equal(notFoundCalls, 1, "404 must not be retried");

  await assert.rejects(
    verifyByHash(invoice, hash, async () => { throw new Error("socket reset"); },
      "https://horizon.test", { sleep: noSleep }),
    (e) => e instanceof HorizonError && e.code === "HORIZON_UNAVAILABLE");
});

test("a failed operations read never masquerades as no payment", async () => {
  const invoice = createInvoice({ destination: DEST, amount: "1" });
  const fetchImpl = async (url) => url.includes("/operations")
    ? { ok: false, status: 500, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => ({ _embedded: { records: [txFor(invoice)] }, _links: {} }) };
  await assert.rejects(checkInvoice(invoice, fetchImpl, "https://horizon.test", { sleep: noSleep }),
    (e) => e instanceof HorizonError);
});

test("API: Horizon outage is 502 with a retry code, OpenAPI describes every door", async () => {
  const server = makeServer({ check: async () => { throw new HorizonError("Horizon testnet unreachable"); } });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const created = await (await fetch(base + "/api/invoices", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: DEST, amount: "1" }) })).json();
    const res = await fetch(`${base}/api/invoices/${created.invoice.id}/check`, { method: "POST" });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.code, "HORIZON_UNAVAILABLE");
    assert.equal(body.retry, true);

    const spec = await (await fetch(base + "/openapi.json")).json();
    assert.equal(spec.openapi, "3.1.0");
    for (const path of ["/api/invoices", "/api/invoices/{id}/verify", "/api/invoices/{id}/check",
      "/api/x402/quote", "/api/x402/settle/{id}", "/api/x402/resource", "/api/x402/resource/{id}"]) {
      assert.ok(spec.paths[path], `OpenAPI must describe ${path}`);
    }
  } finally { server.close(); }
});

test("worker parity: OpenAPI served, unknown API route lists it", async () => {
  const env = { ASSETS: { fetch: async () => new Response("asset", { status: 200 }) } };
  const spec = await worker.fetch(new Request("https://demo.test/openapi.json"), env);
  assert.equal(spec.status, 200);
  assert.equal((await spec.json()).info.title, "Orbit Invoice");
  const missing = await worker.fetch(new Request("https://demo.test/api/nope", { method: "POST" }), env);
  assert.equal(missing.status, 404);
  assert.ok((await missing.json()).routes.includes("GET /openapi.json"));
});

test("MCP over real stdio: create, list, quote and unknown tool", async () => {
  const { spawn } = await import("node:child_process");
  const server = makeServer({});
  await new Promise((r) => server.listen(0, r));
  const child = spawn(process.execPath, ["src/mcp.js"], {
    env: { ...process.env, ORBIT_URL: `http://127.0.0.1:${server.address().port}` },
    stdio: ["pipe", "pipe", "pipe"],
  });
  try {
    const lines = [];
    child.stdout.on("data", (d) => lines.push(...d.toString().trim().split("\n").filter(Boolean)));
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "orbit_create_invoice",
      arguments: { destination: DEST, amount: "3.5", description: "Agent work" } } });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "orbit_quote_payment",
      arguments: { destination: DEST, amount: "5", assetCode: "USDC", assetIssuer: ISSUER } } });
    send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "orbit_list_invoices", arguments: {} } });
    send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope", arguments: {} } });
    const deadline = Date.now() + 10_000;
    while (lines.length < 5 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    const byId = Object.fromEntries(lines.map((l) => { const m = JSON.parse(l); return [m.id, m]; }));
    assert.equal(byId[1].result.serverInfo.version, "0.3.0");
    assert.equal(byId[2].result.structuredContent.status, 201);
    assert.match(byId[2].result.structuredContent.invoice.memo, /^OI1-/);
    assert.equal(byId[3].result.structuredContent.status, 402, "quote is a successful tool answer");
    assert.equal(byId[3].result.isError, false);
    assert.equal(byId[4].result.structuredContent.invoices.length, 2);
    assert.equal(byId[5].error.code, -32603);
  } finally { child.kill(); server.close(); }
});

test("worker persistence: POST then GET through the Durable Object store", async () => {
  const rows = new Map();
  const stub = { fetch: async (url, init) => {
    const u = new URL(url);
    const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (u.pathname === "/get") return json(rows.get(u.searchParams.get("id")) ?? null);
    if (u.pathname === "/put") { const inv = JSON.parse(init.body); rows.set(inv.id, inv); return json(inv); }
    return json([...rows.values()].reverse());
  } };
  const env = { ASSETS: { fetch: async () => new Response("asset", { status: 200 }) },
    INVOICE_STORE: { idFromName: () => "invoices", get: () => stub } };
  const created = await worker.fetch(new Request("https://demo.test/api/invoices", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ destination: "GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR",
      amount: "1.5", description: "persistence test" }) }), env);
  assert.equal(created.status, 201);
  const { invoice } = await created.json();
  for (let n = 0; n < 3; n++) {
    const got = await worker.fetch(new Request(`https://demo.test/api/invoices/${invoice.id}`), env);
    assert.equal(got.status, 200);
    assert.equal((await got.json()).invoice.id, invoice.id);
  }
  const listed = await (await worker.fetch(new Request("https://demo.test/api/invoices"), env)).json();
  assert.ok(listed.invoices.some((i) => i.id === invoice.id));
  assert.ok(listed.invoices.some((i) => i.id === "HVP-apUNtcnh"), "seeded proof invoices still listed");
});
