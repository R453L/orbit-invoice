// Minimal Stellar primitives, no dependencies.
//
// The app itself only needs StrKey validation, so a destination with a
// broken checksum is refused before an invoice exists. The testnet demo
// script also uses the transaction builder here, which keeps the whole
// repository install free: a judge clones it and runs it, nothing else.
//
// This is deliberately narrow. It encodes the four operations this project
// sends on testnet: a native or issued asset payment, a trustline, and a
// path payment that buys testnet USDC with XLM, each with a text memo.
// It is not an SDK, and the README says so.
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from "node:crypto";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const VERSION = { account: 6 << 3, seed: 18 << 3 };
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(buffer) {
  let crc = 0;
  for (const byte of buffer) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function base32Encode(buffer) {
  let bits = 0, value = 0, out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  let bits = 0, value = 0; const out = [];
  for (const ch of text) {
    const index = BASE32.indexOf(ch);
    if (index < 0) throw new TypeError("not base32");
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function encodeStrKey(version, payload) {
  const body = Buffer.concat([Buffer.from([version]), payload]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16(body), 0);
  return base32Encode(Buffer.concat([body, checksum]));
}

export function decodeStrKey(text, expectedVersion) {
  if (typeof text !== "string" || text.length !== 56) throw new TypeError("StrKey must be 56 characters");
  const raw = base32Decode(text);
  if (raw.length !== 35) throw new TypeError("StrKey has the wrong length");
  if (raw[0] !== expectedVersion) throw new TypeError("StrKey has the wrong version byte");
  if (raw.readUInt16LE(33) !== crc16(raw.subarray(0, 33))) throw new TypeError("StrKey checksum does not match");
  return raw.subarray(1, 33);
}

export function isValidAccountId(text) {
  try { decodeStrKey(text, VERSION.account); return true; } catch { return false; }
}

// Node can rebuild an Ed25519 private key from a 32 byte seed through the
// fixed PKCS8 prefix for that algorithm, so no crypto package is needed.
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

export function keypairFromSeedBytes(seed) {
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicBytes = spki.subarray(spki.length - 32);
  return {
    publicKey: encodeStrKey(VERSION.account, publicBytes),
    publicBytes,
    seedBytes: seed,
    sign: (message) => sign(null, message, privateKey),
  };
}

export function randomKeypair() { return keypairFromSeedBytes(randomBytes(32)); }
export function seedString(keypair) { return encodeStrKey(VERSION.seed, keypair.seedBytes); }
export function keypairFromSeedString(text) { return keypairFromSeedBytes(decodeStrKey(text, VERSION.seed)); }

// XDR helpers. Every value is big endian and padded to a 4 byte boundary.
const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n, 0); return b; };
const uint32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
const int64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(n), 0); return b; };
const pad4 = (b) => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]));
const opaque = (b) => Buffer.concat([uint32(b.length), pad4(b)]);
const xdrString = (s) => opaque(Buffer.from(s, "utf8"));
const muxedAccount = (publicBytes) => Buffer.concat([int32(0), publicBytes]); // KEY_TYPE_ED25519

// Asset XDR: native is a bare discriminant; an issued asset carries its
// code padded to 4 or 12 bytes plus the issuer account, so USDC from one
// issuer can never be confused with a same-code asset from another.
export function assetXdr(asset = { code: "XLM", issuer: null }) {
  if (!asset?.issuer) return int32(0); // ASSET_TYPE_NATIVE
  const code = Buffer.from(asset.code, "utf8");
  const issuer = Buffer.concat([int32(0), decodeStrKey(asset.issuer, VERSION.account)]);
  if (code.length <= 4) {
    return Buffer.concat([int32(1), Buffer.concat([code, Buffer.alloc(4 - code.length)]), issuer]);
  }
  return Buffer.concat([int32(2), Buffer.concat([code, Buffer.alloc(12 - code.length)]), issuer]);
}

const operation = (type, body) => Buffer.concat([uint32(0), int32(type), body]);

export function paymentOperation({ destination, amountStroops, asset }) {
  return operation(1, Buffer.concat([ // PAYMENT
    muxedAccount(decodeStrKey(destination, VERSION.account)),
    assetXdr(asset),
    int64(amountStroops),
  ]));
}

export function changeTrustOperation({ asset, limitStroops = 9223372036854775807n }) {
  return operation(6, Buffer.concat([assetXdr(asset), int64(limitStroops)])); // CHANGE_TRUST
}

// Buy an issued asset with native XLM through the testnet order book and
// liquidity pools. Strict send fixes what leaves the account; destMin is
// the floor the ledger enforces, so a moved price fails instead of
// quietly delivering less USDC than the demo needs.
export function pathPaymentStrictSendOperation({ destination, sendAmountStroops, destAsset, destMinStroops }) {
  return operation(13, Buffer.concat([ // PATH_PAYMENT_STRICT_SEND
    assetXdr(null), int64(sendAmountStroops),
    muxedAccount(decodeStrKey(destination, VERSION.account)),
    assetXdr(destAsset), int64(destMinStroops),
    uint32(0), // empty path: Horizon finds the route, the ledger enforces destMin
  ]));
}

export function buildTransaction({ source, operations, memo = "", sequence, fee = 1000 }) {
  if (Buffer.byteLength(memo) > 28) throw new RangeError("text memo must fit in 28 bytes");
  if (!operations?.length) throw new RangeError("a transaction needs at least one operation");
  return Buffer.concat([
    muxedAccount(source.publicBytes),
    uint32(fee * operations.length),
    int64(sequence),
    int32(0), // PRECOND_NONE
    ...(memo ? [int32(1), xdrString(memo)] : [int32(0)]), // MEMO_TEXT or MEMO_NONE
    uint32(operations.length), ...operations,
    int32(0), // extension
  ]);
}

export function buildPaymentTransaction({ source, destination, amountStroops, memo, sequence, fee = 1000, asset }) {
  return buildTransaction({
    source, memo, sequence, fee,
    operations: [paymentOperation({ destination, amountStroops, asset })],
  });
}

export function signTransaction(transaction, keypair, passphrase = TESTNET_PASSPHRASE) {
  const networkId = createHash("sha256").update(passphrase).digest();
  const payload = Buffer.concat([networkId, int32(2), transaction]); // ENVELOPE_TYPE_TX
  const hash = createHash("sha256").update(payload).digest();
  const signature = keypair.sign(hash);
  const envelope = Buffer.concat([
    int32(2), transaction,
    uint32(1), keypair.publicBytes.subarray(28), opaque(signature),
  ]);
  return { envelopeXdr: envelope.toString("base64"), hash: hash.toString("hex") };
}
