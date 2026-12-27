#!/usr/bin/env node
// Orbit Invoice as an MCP server (stdio, JSON-RPC 2.0, newline delimited).
// This is the agent path made real rather than described: Claude, Cursor or
// any MCP client can create an invoice, then ask whether Horizon says it is
// settled, and get stable reason codes plus the exact shortfall back.
// Zero dependencies, like the rest of the repo. It talks to a running Orbit
// Invoice server (ORBIT_URL, default http://localhost:3000), so the agent,
// the screens and the tests all judge payments through one decision function.
import { createInterface } from "node:readline";

const BASE = (process.env.ORBIT_URL ?? "http://localhost:3000").replace(/\/$/, "");
const TOOLS = [
  { name: "orbit_create_invoice",
    description: "Create a Stellar testnet payment request. Returns the invoice, its unique memo and a prefilled SEP-0007 wallet link. Never send a secret seed: destinations starting with S are refused.",
    inputSchema: { type: "object", required: ["destination", "amount"], properties: {
      destination: { type: "string", description: "Stellar public account id starting with G" },
      amount: { type: "string", description: "Decimal string, at most 7 places, for example 12.5" },
      description: { type: "string" }, payeeName: { type: "string" }, dueAt: { type: "string" },
      assetCode: { type: "string", description: "Default XLM. For an issued asset such as USDC, also give assetIssuer." },
      assetIssuer: { type: "string", description: "Issuer account id, required for any asset other than native XLM" } } } },
  { name: "orbit_check_invoice",
    description: "Ask Horizon testnet whether an invoice is settled, with no transaction hash needed. Adds up every transaction carrying the invoice memo, so installments and top-ups count. On refusal returns reason codes and, when underpaid, the exact shortfall and a top-up payment link.",
    inputSchema: { type: "object", required: ["invoiceId"], properties: { invoiceId: { type: "string" } } } },
  { name: "orbit_get_invoice",
    description: "Read one invoice and its receipt if it is paid.",
    inputSchema: { type: "object", required: ["invoiceId"], properties: { invoiceId: { type: "string" } } } },
  { name: "orbit_quote_payment",
    description: "x402-style quote: creates an invoice and returns HTTP 402 payment requirements (asset, amount in stroops, payTo, memo, SEP-0007 link, settle path) an agent can pay from, then settle with orbit_check_invoice. A short payment comes back with reason codes and the exact shortfall.",
    inputSchema: { type: "object", required: ["destination", "amount"], properties: {
      destination: { type: "string" }, amount: { type: "string" },
      description: { type: "string" }, assetCode: { type: "string" }, assetIssuer: { type: "string" } } } },
  { name: "orbit_get_paid_resource",
    description: "Retry an x402 paid resource with an X-PAYMENT proof header carrying the payment transaction hash. The server judges the hash on Horizon: a payment that does not settle the invoice answers 402 with reason codes, a settling payment answers 200 with the resource and a settlement header.",
    inputSchema: { type: "object", required: ["invoiceId", "transactionHash"], properties: {
      invoiceId: { type: "string" }, transactionHash: { type: "string", description: "64 hex transaction hash of the payment" } } } },
  { name: "orbit_list_invoices",
    description: "List invoices this server knows about, newest first.",
    inputSchema: { type: "object", properties: {} } },
];
async function call(name, a = {}) {
  const routes = {
    orbit_create_invoice: ["POST", "/api/invoices", a],
    orbit_check_invoice: ["POST", `/api/invoices/${encodeURIComponent(a.invoiceId ?? "")}/check`, {}],
    orbit_get_invoice: ["GET", `/api/invoices/${encodeURIComponent(a.invoiceId ?? "")}`],
    orbit_quote_payment: ["POST", "/api/x402/quote", a],
    orbit_get_paid_resource: ["GET", `/api/x402/resource/${encodeURIComponent(a.invoiceId ?? "")}`, undefined,
      { "x-payment": String(a.transactionHash ?? "") }],
    orbit_list_invoices: ["GET", "/api/invoices"],
  };
  const route = routes[name];
  if (!route) throw new Error(`unknown tool ${name}`);
  const [method, path, body, extraHeaders] = route;
  let res;
  try {
    res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(extraHeaders ?? {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch { throw new Error(`Orbit Invoice server is not reachable at ${BASE}. Run npm start first, or set ORBIT_URL.`); }
  const data = await res.json().catch(() => ({}));
  // A 422 refusal is a successful answer, not a tool error: the codes and
  // the shortfall are exactly what the calling agent needs to act on.
  return { status: res.status, settled: res.status === 200 && data.invoice?.status === "paid", ...data };
}
export async function handle(msg) {
  const { id, method, params } = msg ?? {};
  if (id === undefined || id === null) return null; // notification
  try {
    if (method === "initialize") return { jsonrpc: "2.0", id, result: {
      protocolVersion: params?.protocolVersion ?? "2024-11-05",
      capabilities: { tools: {} }, serverInfo: { name: "orbit-invoice", version: "0.3.0" } } };
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    if (method === "tools/call") {
      const out = await call(params?.name, params?.arguments ?? {});
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
        structuredContent: out, isError: out.status >= 400 && out.status !== 422 && out.status !== 402 } };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } };
  } catch (e) { return { jsonrpc: "2.0", id, error: { code: -32603, message: e.message } }; }
}
if (import.meta.url === `file://${process.argv[1]}`) {
  // Requests run one at a time, in arrival order: a create followed by a
  // list in the same flush must see the invoice it just created.
  let queue = Promise.resolve();
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (!line.trim()) return;
    queue = queue.then(async () => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      const out = await handle(msg);
      if (out) process.stdout.write(JSON.stringify(out) + "\n");
    });
  });
}
