// OpenAPI 3.1 description of the JSON API, served at /openapi.json by
// both the Node server and the Cloudflare Worker, so an agent or a judge
// can discover every door from the running app itself instead of reading
// source. Amounts are decimal strings, never floats. A refusal is data:
// 422 and 402 bodies carry stable reasonCodes and the exact shortfall.
const invoice = {
  type: "object",
  properties: {
    id: { type: "string" }, memo: { type: "string", example: "OI1-abc123" },
    destination: { type: "string", description: "Stellar public account id, G..." },
    amount: { type: "string", example: "12.5" },
    amountStroops: { type: "string", example: "125000000" },
    asset: { type: "object", properties: { code: { type: "string" }, issuer: { type: ["string", "null"] } } },
    status: { type: "string", enum: ["open", "paid"] },
    description: { type: "string" }, createdAt: { type: "string", format: "date-time" },
    dueAt: { type: ["string", "null"] }, payment: { type: ["object", "null"] },
  },
};
const reasonCodes = {
  type: "array",
  items: { type: "object", properties: {
    code: { type: "string", enum: ["UNDERPAID", "MEMO_MISMATCH", "MEMO_TYPE", "TX_FAILED",
      "WRONG_DESTINATION", "WRONG_ASSET", "NO_PAYMENT", "TX_NOT_FOUND", "NO_MATCHING_PAYMENT",
      "PAYMENT_PROOF_INVALID", "REFUSED"] },
    message: { type: "string" }, shortfallStroops: { type: "string" },
    shortfall: { type: "string" }, action: { type: "string" } } },
};
const createBody = {
  type: "object", required: ["destination", "amount"],
  properties: {
    destination: { type: "string", description: "G... public account id. A secret seed (S...) is refused." },
    amount: { type: "string", description: "Decimal string, at most 7 places" },
    description: { type: "string", maxLength: 280 }, payeeName: { type: "string" },
    dueAt: { type: "string", format: "date-time" },
    assetCode: { type: "string", description: "Default XLM. Issued assets also need assetIssuer." },
    assetIssuer: { type: "string" } },
};
const json = (schema) => ({ "application/json": { schema } });
const refusal = { description: "Payment does not settle this invoice; reasons are named",
  content: json({ type: "object", properties: { error: { type: "string" },
    reasons: { type: "array", items: { type: "string" } }, reasonCodes,
    topUp: { type: "object", description: "Exact shortfall plus a prefilled SEP-0007 top-up link" } } }) };
const quote = { description: "Payment required: machine readable x402 style requirements",
  content: json({ type: "object", properties: { error: { type: "string" }, invoice,
    x402Version: { type: "integer" }, accepts: { type: "array", items: { type: "object" } },
    reasonCodes } }) };
const idParam = [{ name: "id", in: "path", required: true, schema: { type: "string" } }];

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "Orbit Invoice",
    version: "0.3.0",
    description: "Agent ready Stellar testnet payment requests. Settlement is judged from Horizon: memo, destination, asset code and issuer, and amount down to the stroop. Plain payments and path payments both settle. The server holds no keys.",
    license: { name: "MIT" },
  },
  paths: {
    "/health": { get: { summary: "Liveness and network", responses: { 200: { description: "ok, testnet" } } } },
    "/openapi.json": { get: { summary: "This document", responses: { 200: { description: "OpenAPI 3.1" } } } },
    "/api/invoices": {
      post: { summary: "Create an invoice", requestBody: { required: true, content: json(createBody) },
        responses: { 201: { description: "Invoice plus SEP-0007 paymentUri", content: json({ type: "object", properties: { invoice, paymentUri: { type: "string" } } }) },
          400: { description: "Invalid destination, amount or asset" } } },
      get: { summary: "List invoices, newest first", responses: { 200: { description: "Invoices" } } },
    },
    "/api/invoices/{id}": { get: { summary: "Read one invoice and its receipt", parameters: idParam,
      responses: { 200: { description: "Invoice plus paymentUri" }, 404: { description: "Not found" } } } },
    "/api/invoices/{id}/verify": { post: { summary: "Judge one pasted transaction hash on Horizon", parameters: idParam,
      requestBody: { required: true, content: json({ type: "object", required: ["transactionHash"],
        properties: { transactionHash: { type: "string", pattern: "^[0-9a-fA-F]{64}$" } } }) },
      responses: { 200: { description: "Settled, receipt attached" }, 422: refusal,
        502: { description: "Horizon unavailable, code HORIZON_UNAVAILABLE; retry, do not treat as refusal" } } } },
    "/api/invoices/{id}/check": { post: { summary: "Find every memo transaction on Horizon and add them up; installments and top-ups settle", parameters: idParam,
      responses: { 200: { description: "Settled" }, 422: refusal, 502: { description: "Horizon unavailable" } } } },
    "/api/x402/quote": { post: { summary: "Create an invoice and answer 402 with payment requirements", requestBody: { required: true, content: json(createBody) },
      responses: { 402: quote } } },
    "/api/x402/quote/{id}": { get: { summary: "Re-read the quote; stops asking once paid", parameters: idParam,
      responses: { 200: { description: "Settled" }, 402: quote } } },
    "/api/x402/settle/{id}": { post: { summary: "Re-ask Horizon; 200 settled, 402 again with exact shortfall", parameters: idParam,
      responses: { 200: { description: "Settled with receipt" }, 402: quote, 502: { description: "Horizon unavailable" } } } },
    "/api/x402/verify": { post: { summary: "Facilitator shape dry run: judge {invoiceId, transactionHash?} on Horizon without marking paid",
      requestBody: { required: true, content: json({ type: "object", required: ["invoiceId"],
        properties: { invoiceId: { type: "string" }, transactionHash: { type: "string" } } }) },
      responses: { 200: { description: "isValid true, dryRun, payment preview" }, 402: quote, 404: { description: "Invoice not found" } } } },
    "/api/x402/settle": { post: { summary: "Facilitator shape settle: judge {invoiceId, transactionHash?} and record the receipt",
      requestBody: { required: true, content: json({ type: "object", required: ["invoiceId"],
        properties: { invoiceId: { type: "string" }, transactionHash: { type: "string" } } }) },
      responses: { 200: { description: "isValid and settled, X-PAYMENT-RESPONSE header" }, 402: quote, 404: { description: "Invoice not found" } } } },
    "/api/x402/resource": { post: { summary: "Create a paid resource invoice, answer 402", requestBody: { required: true, content: json(createBody) },
      responses: { 402: quote } } },
    "/api/x402/resource/{id}": { get: { summary: "Retry with X-PAYMENT proof header; Horizon judges the hash, the header is never trusted", parameters: [...idParam,
        { name: "X-PAYMENT", in: "header", required: false, schema: { type: "string" },
          description: "Transaction hash, or base64 JSON carrying transactionHash" } ],
      responses: { 200: { description: "Resource plus X-PAYMENT-RESPONSE settlement header" }, 402: quote,
        502: { description: "Horizon unavailable" } } } },
  },
};
