import { toStroops, fromStroops } from "./invoice.js";

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";

// Pure decision function. The network layer hands it the Horizon
// transaction record and its operations; tests hand it fixtures. An
// invoice is paid only when every check passes, and every failure is
// named, so a receipt page can say exactly why a payment did not count.
export const assetOf = (invoice) => invoice.asset ?? { code: "XLM", issuer: null };
// Horizon spells native as asset_type native with no code or issuer, and an
// issued asset as credit_alphanum4/12 plus asset_code and asset_issuer.
// Both code AND issuer must match, so a same-code lookalike never counts.
// A payer whose wallet swaps assets on the way (pay XLM, freelancer
// receives USDC) sends a path payment, not a plain payment. Horizon
// records the destination amount in `amount` and the destination asset
// in asset_type/asset_code/asset_issuer for both strict-send and
// strict-receive, so both settle an invoice exactly like a payment.
export const PAYMENT_OP_TYPES = new Set(["payment", "path_payment_strict_send", "path_payment_strict_receive"]);
export const isPaymentOp = (op) => PAYMENT_OP_TYPES.has(op?.type);

export function matchesAsset(op, asset) {
  if (!asset.issuer) return op.asset_type === "native";
  return op.asset_type !== "native" && op.asset_code === asset.code && op.asset_issuer === asset.issuer;
}

export function evaluatePayment(invoice, tx, operations) {
  const asset = assetOf(invoice);
  const reasons = [];
  if (!tx || typeof tx !== "object") return { ok: false, reasons: ["transaction not found"] };
  if (tx.successful !== true) reasons.push("transaction did not succeed on the ledger");
  if (tx.memo_type !== "text") reasons.push(`memo type is ${tx.memo_type ?? "missing"}, expected text`);
  if (tx.memo !== invoice.memo) reasons.push("memo does not match this invoice");

  const payments = (operations ?? []).filter(
    (op) => isPaymentOp(op) && op.transaction_successful !== false
  );
  const toDestination = payments.filter((op) => op.to === invoice.destination);
  if (payments.length === 0) reasons.push("transaction contains no payment operation");
  else if (toDestination.length === 0) reasons.push("no payment operation pays the invoice destination");

  const native = toDestination.filter((op) => matchesAsset(op, asset));
  if (toDestination.length > 0 && native.length === 0) {
    reasons.push(asset.issuer
      ? `payment asset is not ${asset.code} issued by ${asset.issuer}`
      : "payment asset is not native XLM");
  }

  const paidStroops = native.reduce((sum, op) => {
    try { return sum + toStroops(op.amount); } catch { return sum; }
  }, 0n);
  const dueStroops = BigInt(invoice.amountStroops);
  if (native.length > 0 && paidStroops < dueStroops) {
    reasons.push(`underpaid: received ${fromStroops(paidStroops)} ${asset.code} of ${invoice.amount} ${asset.code} due`);
  }

  if (reasons.length > 0) return { ok: false, reasons, paidStroops: paidStroops.toString() };
  return {
    ok: true,
    reasons: [],
    payment: {
      transactionHash: tx.hash,
      ledger: tx.ledger,
      closedAt: tx.created_at,
      from: native[0].from,
      amountPaid: fromStroops(paidStroops),
      overpaidBy: fromStroops(paidStroops - dueStroops),
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${tx.hash}`,
      verifiedFrom: "Horizon testnet",
      asset,
    },
  };
}

// Horizon is a public endpoint: it rate limits (429) and blips (5xx).
// Retry those, and network failures, a bounded number of times with
// backoff; never retry a 4xx answer, which is a real answer. Exhaustion
// raises HorizonError so the API can say 502 upstream, not 400 bad input
// and never a false refusal of a payment that may well have settled.
export class HorizonError extends Error {
  constructor(message, status = null) { super(message); this.name = "HorizonError"; this.status = status; this.code = "HORIZON_UNAVAILABLE"; }
}
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function horizonFetch(fetchImpl, url, { retries = 2, sleep = realSleep } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(300 * 2 ** (attempt - 1));
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) { lastError = new HorizonError(`Horizon answered ${res.status}`, res.status); continue; }
      return res;
    } catch (error) { lastError = error; if (attempt === retries) break; }
  }
  throw new HorizonError(`Horizon testnet unreachable after ${retries + 1} attempts: ${lastError?.message ?? "unknown"}`);
}

export async function verifyByHash(invoice, hash, fetchImpl = fetch, base = HORIZON_TESTNET, opts = {}) {
  if (!/^[0-9a-f]{64}$/i.test(hash ?? "")) throw new TypeError("transaction hash must be 64 hex characters");
  const txRes = await horizonFetch(fetchImpl, `${base}/transactions/${hash.toLowerCase()}`, opts);
  if (txRes.status === 404) return { ok: false, reasons: ["transaction not found on Horizon testnet"] };
  if (!txRes.ok) throw new HorizonError(`Horizon transaction lookup failed with ${txRes.status}`, txRes.status);
  const tx = await txRes.json();
  const opsRes = await horizonFetch(fetchImpl, `${base}/transactions/${hash.toLowerCase()}/operations?limit=100`, opts);
  if (!opsRes.ok) throw new HorizonError(`Horizon operations lookup failed with ${opsRes.status}`, opsRes.status);
  const ops = await opsRes.json();
  return evaluatePayment(invoice, tx, ops?._embedded?.records ?? []);
}

// ---- Reason codes + multi-transaction settlement (2026-12-20 upgrade) ----
// A human reads the sentence; a program needs a stable code. Every refusal
// carries both, plus the exact shortfall in stroops so an agent can top up
// the difference with the same memo instead of asking a person.
const CODE_FOR = [
  [/underpaid/, "UNDERPAID"], [/memo does not match/, "MEMO_MISMATCH"],
  [/memo type/, "MEMO_TYPE"], [/did not succeed/, "TX_FAILED"],
  [/no payment operation pays/, "WRONG_DESTINATION"], [/no payment operation/, "NO_PAYMENT"],
  [/payment asset is not/, "WRONG_ASSET"], [/not found/, "TX_NOT_FOUND"],
  [/no transaction.*memo|nothing.*memo/i, "NO_MATCHING_PAYMENT"],
];
export function withCodes(result, invoice) {
  if (result.ok) return { ...result, reasonCodes: [] };
  const due = BigInt(invoice.amountStroops);
  const paid = BigInt(result.paidStroops ?? "0");
  const reasonCodes = [...new Set(result.reasons ?? [])].map((message) => {
    const code = CODE_FOR.find(([re]) => re.test(message))?.[1] ?? "REFUSED";
    const entry = { code, message };
    if (code === "UNDERPAID" && paid < due) {
      entry.shortfallStroops = (due - paid).toString();
      entry.shortfall = fromStroops(due - paid);
      entry.receivedStroops = paid.toString();
      entry.dueStroops = due.toString();
      entry.action = "send shortfall to the same destination with the same memo, then check again";
    }
    return entry;
  });
  return { ...result, reasons: [...new Set(result.reasons ?? [])], reasonCodes };
}

// Aggregate every successful transaction carrying this invoice's memo.
// This is what makes a one-stroop top-up, or payment in installments,
// actually settle: the memo is the invoice's identity, not one hash.
export function evaluateTransactions(invoice, entries) {
  const asset = assetOf(invoice);
  const seenTx = new Set();
  const matching = (entries ?? []).filter(({ tx }) => {
    if (!tx || tx.successful !== true || tx.memo_type !== "text" || tx.memo !== invoice.memo) return false;
    if (tx.hash && seenTx.has(tx.hash)) return false; // Horizon pages can overlap; count each tx once
    if (tx.hash) seenTx.add(tx.hash);
    return true;
  });
  if (!matching.length) {
    return withCodes({ ok: false, paidStroops: "0",
      reasons: [`no transaction with memo ${invoice.memo} found for this destination on Horizon testnet`] }, invoice);
  }
  let paid = 0n; const parts = [];
  for (const { tx, operations } of matching) {
    const ops = (operations ?? []).filter((op) => isPaymentOp(op) &&
      op.transaction_successful !== false && op.to === invoice.destination && matchesAsset(op, asset));
    const seenOps = new Set();
    for (const op of ops) {
      if (op.id && seenOps.has(op.id)) continue;
      if (op.id) seenOps.add(op.id);
      try { const s = toStroops(op.amount); paid += s;
        parts.push({ transactionHash: tx.hash, ledger: tx.ledger, closedAt: tx.created_at,
          from: op.from, amount: fromStroops(s),
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${tx.hash}` }); } catch { /* skip malformed */ }
    }
  }
  if (!parts.length) return withCodes({ ok: false, paidStroops: "0",
    reasons: [`no payment operation pays the invoice destination in ${asset.code}${asset.issuer ? ` issued by ${asset.issuer}` : ""}`] }, invoice);
  const due = BigInt(invoice.amountStroops);
  parts.sort((a, b) => a.ledger - b.ledger);
  if (paid < due) return withCodes({ ok: false, paidStroops: paid.toString(), parts,
    reasons: [`underpaid: received ${fromStroops(paid)} ${asset.code} of ${invoice.amount} ${asset.code} due`] }, invoice);
  const last = parts[parts.length - 1];
  return { ok: true, reasons: [], reasonCodes: [], payment: {
    transactionHash: last.transactionHash, ledger: last.ledger, closedAt: last.closedAt,
    from: last.from, amountPaid: fromStroops(paid), overpaidBy: fromStroops(paid - due),
    explorerUrl: last.explorerUrl, verifiedFrom: "Horizon testnet", asset,
    installments: parts, installmentCount: parts.length } };
}

// Auto-detect: nobody pastes a hash. Ask Horizon for the destination's
// recent transactions, keep the ones with this memo, fetch their operations.
export async function checkInvoice(invoice, fetchImpl = fetch, base = HORIZON_TESTNET, opts = {}) {
  // Page through up to 5 pages (250 transactions) instead of only the newest
  // 50, so a busy destination does not push an unpaid invoice out of reach.
  // Bounded on purpose: an unbounded scan is a denial-of-service on ourselves.
  let next = `${base}/accounts/${invoice.destination}/transactions?order=desc&limit=50`;
  const found = [];
  for (let page = 0; next && page < 5; page++) {
    const res = await horizonFetch(fetchImpl, next, opts);
    if (res.status === 404) return withCodes({ ok: false, paidStroops: "0",
      reasons: ["destination account not found on Horizon testnet"] }, invoice);
    if (!res.ok) throw new HorizonError(`Horizon account lookup failed with ${res.status}`, res.status);
    const body = await res.json();
    found.push(...(body?._embedded?.records ?? []));
    const href = body?._links?.next?.href;
    next = href && href.startsWith(base) && (body._embedded?.records ?? []).length ? href : null;
  }
  const txs = found.filter((tx) => tx.memo_type === "text" && tx.memo === invoice.memo);
  const entries = [];
  for (const tx of txs) {
    const opsRes = await horizonFetch(fetchImpl, `${base}/transactions/${tx.hash}/operations?limit=100`, opts);
    // A failed operations read must not masquerade as "no payment":
    // that would falsely refuse a settled invoice. Surface it as 502.
    if (!opsRes.ok) throw new HorizonError(`Horizon operations lookup failed with ${opsRes.status}`, opsRes.status);
    entries.push({ tx, operations: (await opsRes.json())?._embedded?.records ?? [] });
  }
  return evaluateTransactions(invoice, entries);
}
