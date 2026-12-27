import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInvoice, paymentUri } from "./invoice.js";
import { verifyByHash, checkInvoice, withCodes, HorizonError } from "./verify.js";
import { openApiSpec } from "./openapi.js";
import { quoteBody, parsePaymentProof, paidResourceBody, settlementHeader } from "./x402.js";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const STATIC = {
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
};

const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body, null, 2));
};
const readJson = (req) => new Promise((resolve, reject) => {
  let data = "";
  req.on("data", (c) => { data += c; if (data.length > 64_000) reject(new Error("body too large")); });
  req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("body must be JSON")); } });
});

// The verifier is injectable so the end to end tests can run the real HTTP
// layer against a recorded Horizon response, with no network in the test.
// Invoices persist to one JSON file, written atomically, so a restart does
// not forget a receipt. That is enough for a single process demo and honest
// about its limit: two servers sharing the file would need a real database.
function loadStore(dataFile, seed = true) {
  if (!dataFile) return { invoices: new Map(), save() {} };
  let invoices = new Map();
  try { invoices = new Map(JSON.parse(readFileSync(dataFile, "utf8")).map((i) => [i.id, i])); } catch { /* first run */ }
  if (invoices.size === 0 && seed) {
    // A fresh clone should show the proof, not an empty form. The seed is
    // the three real testnet invoices from demo/evidence.json: one paid
    // exactly, one still open because it was paid a stroop short, and one
    // overpaid. Set ORBIT_SEED=off for a genuinely empty store.
    try {
      const seeded = JSON.parse(readFileSync(join(PUBLIC, "..", "demo", "seed-invoices.json"), "utf8"));
      invoices = new Map(seeded.map((i) => [i.id, i]));
    } catch { /* seed is a convenience, never a reason to fail startup */ }
  }
  return {
    invoices,
    save() {
      mkdirSync(dirname(dataFile), { recursive: true });
      writeFileSync(dataFile + ".tmp", JSON.stringify([...invoices.values()], null, 2));
      renameSync(dataFile + ".tmp", dataFile);
    },
  };
}

export function makeServer({ verify = verifyByHash, check = checkInvoice, dataFile = null, seed = true } = {}) {
  const { invoices, save } = loadStore(dataFile, seed);
  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (req.method === "GET" && (url.pathname === "/" || /^\/(pay|receipt)\/[\w-]+$/.test(url.pathname))) {
        const html = await readFile(join(PUBLIC, "index.html"));
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return res.end(html);
      }
      if (req.method === "GET" && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        res.writeHead(200, { "content-type": type });
        return res.end(await readFile(join(PUBLIC, file)));
      }
      if (req.method === "POST" && url.pathname === "/api/invoices") {
        const invoice = createInvoice(await readJson(req));
        invoices.set(invoice.id, invoice);
        save();
        return send(res, 201, { invoice, paymentUri: paymentUri(invoice) });
      }
      if (req.method === "GET" && url.pathname === "/api/invoices") {
        return send(res, 200, { invoices: [...invoices.values()].reverse() });
      }
      // x402-style door: quote answers 402 with machine readable payment
      // requirements, settle re-asks Horizon through the same checker.
      if (req.method === "POST" && url.pathname === "/api/x402/quote") {
        const invoice = createInvoice(await readJson(req));
        invoices.set(invoice.id, invoice);
        save();
        return send(res, 402, quoteBody(invoice));
      }
      // Paid resource, the retry half of the x402 shape: POST creates the
      // invoice and answers 402; GET on the resource answers 402 until the
      // retry carries an X-PAYMENT proof header whose hash Horizon judges
      // as settling this invoice. Wrong proof is 402 again, with reasons.
      if (req.method === "POST" && url.pathname === "/api/x402/resource") {
        const invoice = createInvoice(await readJson(req));
        invoices.set(invoice.id, invoice);
        save();
        return send(res, 402, quoteBody(invoice, { resource: `/api/x402/resource/${invoice.id}` }));
      }
      // Facilitator shape: POST /api/x402/verify and /api/x402/settle with
      // {invoiceId, transactionHash?} in the body, the two calls an x402
      // facilitator client already knows. Verify is a dry run and never
      // marks the invoice paid; settle judges on Horizon and records the
      // receipt. Neither holds keys nor moves money, payment stays wallet
      // to wallet, so this server can sit behind any agent framework.
      if (req.method === "POST" && (url.pathname === "/api/x402/verify" || url.pathname === "/api/x402/settle")) {
        const body = await readJson(req);
        const invoice = invoices.get(body.invoiceId);
        if (!invoice) return send(res, 404, { isValid: false, invalidReason: "invoice not found" });
        if (invoice.status === "paid") return send(res, 200, { isValid: true, settled: true, invoice });
        const raw = body.transactionHash ? await verify(invoice, body.transactionHash) : await check(invoice);
        const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
        if (!result.ok) return send(res, 402, { isValid: false, settled: false,
          invalidReason: result.reasons?.[0] ?? "payment does not settle this invoice",
          reasons: result.reasons, reasonCodes: result.reasonCodes, invoice });
        if (url.pathname.endsWith("/verify")) return send(res, 200, { isValid: true, settled: false,
          dryRun: true, payment: result.payment, invoice });
        invoice.status = "paid";
        invoice.payment = result.payment;
        save();
        return send(res, 200, { isValid: true, settled: true, invoice },
          { "x-payment-response": settlementHeader(invoice) });
      }
      const resource = url.pathname.match(/^\/api\/x402\/resource\/([\w-]+)$/);
      if (resource && req.method === "GET") {
        const invoice = invoices.get(resource[1]);
        if (!invoice) return send(res, 404, { error: "invoice not found" });
        const unlock = () => send(res, 200, paidResourceBody(invoice),
          { "x-payment-response": settlementHeader(invoice) });
        if (invoice.status === "paid") return unlock();
        const proof = parsePaymentProof(req.headers["x-payment"]);
        if (!proof) return send(res, 402, quoteBody(invoice, { resource: url.pathname }));
        if (proof.invalid) return send(res, 402, { ...quoteBody(invoice, { resource: url.pathname }),
          settled: false, reasons: ["X-PAYMENT proof header is not a transaction hash or base64 JSON carrying one"],
          reasonCodes: [{ code: "PAYMENT_PROOF_INVALID", message: "X-PAYMENT proof header is not a transaction hash or base64 JSON carrying one" }] });
        const raw = await verify(invoice, proof.transactionHash);
        const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
        if (!result.ok) return send(res, 402, { ...quoteBody(invoice, { resource: url.pathname }),
          settled: false, reasons: result.reasons, reasonCodes: result.reasonCodes });
        invoice.status = "paid";
        invoice.payment = result.payment;
        save();
        return unlock();
      }
      const x402 = url.pathname.match(/^\/api\/x402\/(quote|settle)\/([\w-]+)$/);
      if (x402) {
        const invoice = invoices.get(x402[2]);
        if (!invoice) return send(res, 404, { error: "invoice not found" });
        if (invoice.status === "paid") return send(res, 200, { settled: true, invoice });
        if (req.method === "GET" && x402[1] === "quote") return send(res, 402, quoteBody(invoice));
        if (req.method === "POST" && x402[1] === "settle") {
          const raw = await check(invoice);
          const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
          if (!result.ok) {
            const under = result.reasonCodes.find((r) => r.code === "UNDERPAID");
            return send(res, 402, { ...quoteBody(invoice), settled: false,
              reasons: result.reasons, reasonCodes: result.reasonCodes,
              installments: result.parts ?? [],
              ...(under ? { topUp: { amount: under.shortfall, shortfallStroops: under.shortfallStroops,
                memo: invoice.memo, destination: invoice.destination,
                paymentUri: paymentUri({ ...invoice, amount: under.shortfall }) } } : {}) });
          }
          invoice.status = "paid";
          invoice.payment = result.payment;
          save();
          return send(res, 200, { settled: true, invoice });
        }
      }
      const match = url.pathname.match(/^\/api\/invoices\/([\w-]+)(\/verify|\/check)?$/);
      if (match) {
        const invoice = invoices.get(match[1]);
        if (!invoice) return send(res, 404, { error: "invoice not found" });
        if (req.method === "GET" && !match[2]) return send(res, 200, { invoice, paymentUri: paymentUri(invoice) });
        if (req.method === "POST" && match[2]) {
          if (invoice.status === "paid") return send(res, 200, { invoice, note: "already paid, first verified payment stands" });
          // /verify judges one hash a human pasted. /check needs no hash:
          // it finds every transaction with this memo on Horizon and adds
          // them up, so installments and a one-stroop top-up both settle.
          const raw = match[2] === "/check" ? await check(invoice)
            : await verify(invoice, (await readJson(req)).transactionHash);
          const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
          if (!result.ok) {
            const under = result.reasonCodes.find((r) => r.code === "UNDERPAID");
            return send(res, 422, { error: "payment does not settle this invoice", reasons: result.reasons,
              reasonCodes: result.reasonCodes, installments: result.parts ?? [],
              ...(under ? { topUp: { amount: under.shortfall, shortfallStroops: under.shortfallStroops,
                memo: invoice.memo, destination: invoice.destination,
                paymentUri: paymentUri({ ...invoice, amount: under.shortfall }) } } : {}) });
          }
          invoice.status = "paid";
          invoice.payment = result.payment;
          save();
          return send(res, 200, { invoice });
        }
      }
      if (req.method === "GET" && url.pathname === "/openapi.json") return send(res, 200, openApiSpec);
      if (url.pathname === "/health") return send(res, 200, { ok: true, network: "testnet" });
      return send(res, 404, { error: "not found", routes: ["POST /api/invoices", "GET /api/invoices", "GET /api/invoices/:id", "POST /api/invoices/:id/verify", "POST /api/invoices/:id/check", "POST /api/x402/quote", "GET /api/x402/quote/:id", "POST /api/x402/verify", "POST /api/x402/settle", "POST /api/x402/settle/:id", "POST /api/x402/resource", "GET /api/x402/resource/:id", "GET /openapi.json", "GET /health"] });
    } catch (error) {
      // Upstream Horizon failure is not the caller's bad input and not a
      // refusal: 502 with a stable code, so agents retry instead of
      // telling a payer their settled payment failed.
      if (error instanceof HorizonError) return send(res, 502, { error: error.message, code: error.code, retry: true });
      return send(res, 400, { error: error.message });
    }
  });
}

export const server = makeServer({
  dataFile: process.env.ORBIT_DATA === "off" ? null
    : process.env.ORBIT_DATA ?? join(PUBLIC, "..", "data", "invoices.json"),
  seed: process.env.ORBIT_SEED !== "off",
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, () => console.log(`Orbit Invoice on http://localhost:${port} (Stellar testnet)`));
}
