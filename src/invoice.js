import { randomBytes } from "node:crypto";
import { isValidAccountId } from "./stellar.js";

// Destinations go through full StrKey validation, CRC16 checksum included,
// so a mistyped character is caught here rather than on the ledger. Secret
// seeds carry a different version byte, so one cannot pass by construction.
const AMOUNT = /^(0|[1-9]\d*)(\.\d{1,7})?$/;

export function toStroops(amount) {
  if (typeof amount !== "string" || !AMOUNT.test(amount)) {
    throw new TypeError("amount must be a decimal string with at most 7 places, for example 12.5");
  }
  const [whole, frac = ""] = amount.split(".");
  const stroops = BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0") || "0");
  if (stroops <= 0n) throw new RangeError("amount must be greater than zero");
  return stroops;
}

export function fromStroops(stroops) {
  const value = BigInt(stroops);
  const whole = value / 10_000_000n;
  const frac = (value % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

// Native XLM by default. An issued asset (USDC is the case a freelancer
// feels first) must name its issuer: code alone is not an asset on Stellar,
// and a lookalike USDC from another issuer must never settle an invoice.
export function normalizeAsset(input = {}) {
  const code = String(input.assetCode ?? input.asset?.code ?? "XLM").trim();
  const issuer = input.assetIssuer ?? input.asset?.issuer ?? null;
  if (!/^[A-Za-z0-9]{1,12}$/.test(code)) throw new TypeError("assetCode must be 1 to 12 alphanumeric characters");
  if (code === "XLM") {
    if (issuer) throw new TypeError("XLM is native and has no issuer; omit assetIssuer");
    return { code: "XLM", issuer: null };
  }
  if (typeof issuer !== "string" || !isValidAccountId(issuer)) {
    throw new TypeError(`assetIssuer must be the Stellar public account id issuing ${code}`);
  }
  return { code, issuer };
}

export function createInvoice(input, now = new Date()) {
  const { destination, amount, description = "", dueAt = null, payeeName = "" } = input ?? {};
  const asset = normalizeAsset(input ?? {});
  if (typeof destination !== "string" || !isValidAccountId(destination)) {
    throw new TypeError("destination must be a Stellar public account id starting with G. Never send a secret seed.");
  }
  const stroops = toStroops(amount);
  if (typeof description !== "string" || description.length > 280) {
    throw new TypeError("description must be text of at most 280 characters");
  }
  if (dueAt !== null && Number.isNaN(Date.parse(dueAt))) throw new TypeError("dueAt must be an ISO date");
  const id = randomBytes(9).toString("base64url"); // 12 chars
  // Memo text is capped at 28 bytes on Stellar. OI1- plus 12 chars is 16.
  const memo = `OI1-${id}`;
  return {
    schema: "orbit-invoice/1",
    id,
    network: "testnet",
    asset,
    destination,
    payeeName: String(payeeName).slice(0, 80),
    description,
    amount: fromStroops(stroops),
    amountStroops: stroops.toString(),
    memo,
    status: "open",
    createdAt: now.toISOString(),
    dueAt: dueAt ? new Date(dueAt).toISOString() : null,
    payment: null,
  };
}

// SEP-0007 payment request URI, so any compatible wallet can open the
// request prefilled instead of the payer copying fields by hand.
export function paymentUri(invoice) {
  const q = new URLSearchParams({
    destination: invoice.destination,
    amount: invoice.amount,
    memo: invoice.memo,
    memo_type: "MEMO_TEXT",
    network_passphrase: "Test SDF Network ; September 2015",
    msg: invoice.description || "Orbit Invoice payment",
    origin_domain: "orbit-invoice.local",
    ...(invoice.asset?.issuer ? { asset_code: invoice.asset.code, asset_issuer: invoice.asset.issuer } : {}),
  });
  return `web+stellar:pay?${q.toString()}`;
}
