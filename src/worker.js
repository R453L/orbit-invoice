// Cloudflare Worker entry for the hosted judge demo. It serves the same
// screens and the same JSON API as src/server.js, reusing the same invoice
// and verification modules, so the live link judges payments with the exact
// code the tests cover. Static files come from the ASSETS binding (public/).
//
// Storage honesty: invoices live in module memory, seeded with the three
// real testnet proof invoices. A fresh isolate reseeds, so the proof cases
// are always there, and an invoice created on the hosted demo may not
// survive an isolate restart. The Node server (npm start) is the persistent
// version. Testnet only, no keys, no secrets anywhere in this bundle.
import { createInvoice, paymentUri } from "./invoice.js";
import { verifyByHash, checkInvoice, withCodes, HorizonError } from "./verify.js";
import { openApiSpec } from "./openapi.js";
import seedInvoices from "./seed.js";
import { quoteBody, parsePaymentProof, paidResourceBody, settlementHeader } from "./x402.js";

const invoices = new Map(seedInvoices.map((i) => [i.id, structuredClone(i)]));

const send = (code, body, headers = {}) => new Response(JSON.stringify(body, null, 2), {
  status: code,
  headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (req.method === "GET" && (url.pathname === "/" || /^\/(pay|receipt)\/[\w-]+$/.test(url.pathname))) {
        const asset = await env.ASSETS.fetch(new URL("/index.html", url));
        return new Response(asset.body, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      }
      if (req.method === "POST" && url.pathname === "/api/invoices") {
        const invoice = createInvoice(await req.json().catch(() => ({})));
        invoices.set(invoice.id, invoice);
        return send(201, { invoice, paymentUri: paymentUri(invoice) });
      }
      if (req.method === "GET" && url.pathname === "/api/invoices") {
        return send(200, { invoices: [...invoices.values()].reverse() });
      }
      if (req.method === "POST" && url.pathname === "/api/x402/quote") {
        const invoice = createInvoice(await req.json().catch(() => ({})));
        invoices.set(invoice.id, invoice);
        return send(402, quoteBody(invoice));
      }
      if (req.method === "POST" && url.pathname === "/api/x402/resource") {
        const invoice = createInvoice(await req.json().catch(() => ({})));
        invoices.set(invoice.id, invoice);
        return send(402, quoteBody(invoice, { resource: `/api/x402/resource/${invoice.id}` }));
      }
      if (req.method === "POST" && (url.pathname === "/api/x402/verify" || url.pathname === "/api/x402/settle")) {
        const body = await req.json().catch(() => ({}));
        const invoice = invoices.get(body.invoiceId);
        if (!invoice) return send(404, { isValid: false, invalidReason: "invoice not found" });
        if (invoice.status === "paid") return send(200, { isValid: true, settled: true, invoice });
        const raw = body.transactionHash ? await verifyByHash(invoice, body.transactionHash) : await checkInvoice(invoice);
        const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
        if (!result.ok) return send(402, { isValid: false, settled: false,
          invalidReason: result.reasons?.[0] ?? "payment does not settle this invoice",
          reasons: result.reasons, reasonCodes: result.reasonCodes, invoice });
        if (url.pathname.endsWith("/verify")) return send(200, { isValid: true, settled: false,
          dryRun: true, payment: result.payment, invoice });
        invoice.status = "paid";
        invoice.payment = result.payment;
        return send(200, { isValid: true, settled: true, invoice },
          { "x-payment-response": settlementHeader(invoice) });
      }
      const resource = url.pathname.match(/^\/api\/x402\/resource\/([\w-]+)$/);
      if (resource && req.method === "GET") {
        const invoice = invoices.get(resource[1]);
        if (!invoice) return send(404, { error: "invoice not found" });
        const unlock = () => send(200, paidResourceBody(invoice),
          { "x-payment-response": settlementHeader(invoice) });
        if (invoice.status === "paid") return unlock();
        const proof = parsePaymentProof(req.headers.get("x-payment"));
        if (!proof) return send(402, quoteBody(invoice, { resource: url.pathname }));
        if (proof.invalid) return send(402, { ...quoteBody(invoice, { resource: url.pathname }),
          settled: false, reasons: ["X-PAYMENT proof header is not a transaction hash or base64 JSON carrying one"],
          reasonCodes: [{ code: "PAYMENT_PROOF_INVALID", message: "X-PAYMENT proof header is not a transaction hash or base64 JSON carrying one" }] });
        const raw = await verifyByHash(invoice, proof.transactionHash);
        const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
        if (!result.ok) return send(402, { ...quoteBody(invoice, { resource: url.pathname }),
          settled: false, reasons: result.reasons, reasonCodes: result.reasonCodes });
        invoice.status = "paid";
        invoice.payment = result.payment;
        return unlock();
      }
      const x402 = url.pathname.match(/^\/api\/x402\/(quote|settle)\/([\w-]+)$/);
      if (x402) {
        const invoice = invoices.get(x402[2]);
        if (!invoice) return send(404, { error: "invoice not found" });
        if (invoice.status === "paid") return send(200, { settled: true, invoice });
        if (req.method === "GET" && x402[1] === "quote") return send(402, quoteBody(invoice));
        if (req.method === "POST" && x402[1] === "settle") {
          const raw = await checkInvoice(invoice);
          const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
          if (!result.ok) {
            const under = result.reasonCodes.find((r) => r.code === "UNDERPAID");
            return send(402, { ...quoteBody(invoice), settled: false,
              reasons: result.reasons, reasonCodes: result.reasonCodes,
              installments: result.parts ?? [],
              ...(under ? { topUp: { amount: under.shortfall, shortfallStroops: under.shortfallStroops,
                memo: invoice.memo, destination: invoice.destination,
                paymentUri: paymentUri({ ...invoice, amount: under.shortfall }) } } : {}) });
          }
          invoice.status = "paid";
          invoice.payment = result.payment;
          return send(200, { settled: true, invoice });
        }
      }
      const match = url.pathname.match(/^\/api\/invoices\/([\w-]+)(\/verify|\/check)?$/);
      if (match) {
        const invoice = invoices.get(match[1]);
        if (!invoice) return send(404, { error: "invoice not found" });
        if (req.method === "GET" && !match[2]) return send(200, { invoice, paymentUri: paymentUri(invoice) });
        if (req.method === "POST" && match[2]) {
          if (invoice.status === "paid") return send(200, { invoice, note: "already paid, first verified payment stands" });
          const raw = match[2] === "/check" ? await checkInvoice(invoice)
            : await verifyByHash(invoice, (await req.json().catch(() => ({}))).transactionHash);
          const result = raw.reasonCodes ? raw : withCodes(raw, invoice);
          if (!result.ok) {
            const under = result.reasonCodes.find((r) => r.code === "UNDERPAID");
            return send(422, { error: "payment does not settle this invoice", reasons: result.reasons,
              reasonCodes: result.reasonCodes, installments: result.parts ?? [],
              ...(under ? { topUp: { amount: under.shortfall, shortfallStroops: under.shortfallStroops,
                memo: invoice.memo, destination: invoice.destination,
                paymentUri: paymentUri({ ...invoice, amount: under.shortfall }) } } : {}) });
          }
          invoice.status = "paid";
          invoice.payment = result.payment;
          return send(200, { invoice });
        }
      }
      if (req.method === "GET" && url.pathname === "/openapi.json") return send(200, openApiSpec);
      if (url.pathname === "/health") return send(200, { ok: true, network: "testnet" });
      if (req.method === "GET") return env.ASSETS.fetch(req);
      return send(404, { error: "not found", routes: ["POST /api/invoices", "GET /api/invoices", "GET /api/invoices/:id", "POST /api/invoices/:id/verify", "POST /api/invoices/:id/check", "POST /api/x402/quote", "GET /api/x402/quote/:id", "POST /api/x402/verify", "POST /api/x402/settle", "POST /api/x402/settle/:id", "POST /api/x402/resource", "GET /api/x402/resource/:id", "GET /openapi.json", "GET /health"] });
    } catch (error) {
      if (error instanceof HorizonError) return send(502, { error: error.message, code: error.code, retry: true });
      return send(400, { error: error.message });
    }
  },
};
