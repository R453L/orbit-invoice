import { paymentUri } from "./invoice.js";

// x402-style quote-and-settle, stated honestly: this is not a claim of full
// x402 protocol compliance and there is no facilitator. It borrows the shape
// agents already understand, HTTP 402 plus machine readable payment
// requirements, and settles through the same Horizon decision function as
// the screens, the JSON API and the MCP tools. One checker, four doors.
export function paymentRequirements(invoice, { resource = null } = {}) {
  const asset = invoice.asset ?? { code: "XLM", issuer: null };
  return {
    x402Version: 1,
    scheme: "stellar-testnet-memo",
    network: "stellar-testnet",
    resource: resource ?? `/api/x402/quote/${invoice.id}`,
    description: invoice.description || "Orbit Invoice payment",
    mimeType: "application/json",
    accepts: [{
      scheme: "stellar-testnet-memo",
      network: "stellar-testnet",
      asset: asset.issuer ? `${asset.code}:${asset.issuer}` : "XLM",
      assetCode: asset.code,
      assetIssuer: asset.issuer,
      maxAmountRequired: invoice.amountStroops,
      amount: invoice.amount,
      amountUnit: asset.code,
      payTo: invoice.destination,
      memo: invoice.memo,
      memoType: "MEMO_TEXT",
      invoiceId: invoice.id,
      paymentUri: paymentUri(invoice),
      settle: `/api/x402/settle/${invoice.id}`,
      resource: `/api/x402/resource/${invoice.id}`,
      proofHeader: "X-PAYMENT",
      proofFormat: "transaction hash, or base64 JSON {\"transactionHash\": \"...\"}; retry GET resource with this header after paying",
      extra: {
        settlement: "pay the exact amount to payTo with memo, then POST settle; installments and top-ups with the same memo add up",
        refusal: "a short payment returns HTTP 402 again with reasonCodes and the exact shortfallStroops, never a bare not paid",
        custody: "none, payment goes wallet to wallet, this server holds no keys",
      },
    }],
  };
}

export function quoteBody(invoice, options = {}) {
  return {
    error: "payment required",
    invoice,
    paymentUri: paymentUri(invoice),
    ...paymentRequirements(invoice, options),
  };
}

// ---- Paid resource: the retry half of the x402 shape ----
// First request answers 402 with the requirements above. The agent pays
// wallet to wallet, then retries the same resource URL carrying the
// transaction hash in an X-PAYMENT proof header. The server judges that
// hash on Horizon through verify.js, never trusting the header itself:
// a wrong, short or lookalike payment answers 402 again with the reasons,
// and only a payment that settles this invoice unlocks the resource.
export function parsePaymentProof(header) {
  if (typeof header !== "string" || !header.trim()) return null;
  const text = header.trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return { transactionHash: text.toLowerCase() };
  // x402 clients send a base64 JSON payload; plain JSON is accepted too.
  let decoded = "";
  try { decoded = atob(text); } catch { /* not base64 either */ }
  for (const candidate of [text, decoded]) {
    try {
      const parsed = JSON.parse(candidate);
      const hash = parsed?.transactionHash ?? parsed?.txHash ?? parsed?.hash;
      if (typeof hash === "string" && /^[0-9a-f]{64}$/i.test(hash)) {
        return { transactionHash: hash.toLowerCase() };
      }
    } catch { /* not JSON, fall through to refusal */ }
  }
  return { invalid: true };
}

export function paidResourceBody(invoice) {
  return {
    settled: true,
    resource: {
      kind: "paid-invoice-report",
      invoiceId: invoice.id,
      description: invoice.description || "Orbit Invoice payment",
      amount: invoice.amount,
      asset: invoice.asset ?? { code: "XLM", issuer: null },
      payTo: invoice.destination,
      memo: invoice.memo,
      status: invoice.status,
      payment: invoice.payment,
      note: "This resource was unlocked by a payment judged on Horizon testnet, not by the proof header alone.",
    },
    invoice,
  };
}

// Settlement receipt header, base64 JSON in the x402 style, so an agent
// can log the outcome without parsing the body.
export function settlementHeader(invoice) {
  return btoa(JSON.stringify({
    success: true,
    network: "stellar-testnet",
    invoiceId: invoice.id,
    transactionHash: invoice.payment?.transactionHash ?? null,
    amountPaid: invoice.payment?.amountPaid ?? null,
    asset: invoice.asset ?? { code: "XLM", issuer: null },
  }));
}
