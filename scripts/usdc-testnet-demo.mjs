// Live USDC proof on Stellar testnet, through the x402 paid resource door.
//
//   node scripts/usdc-testnet-demo.mjs
//
// Testnet only, no real money. It reuses the Friendbot demo accounts from
// scripts/testnet-demo.mjs, adds USDC trustlines where missing, buys
// testnet USDC with XLM through a path payment (the testnet order book and
// pools quote it on Horizon), then runs the agent flow end to end:
// POST /api/x402/resource answers 402, a wrong proof header answers 402
// again, the real 5 USDC payment is sent with the invoice memo, and the
// retry carrying that hash in X-PAYMENT unlocks the resource with 200.
// Every hash lands in demo/evidence-usdc.json and in demo/evidence.json
// under usdcCase. Secret seeds stay in the mode 600 file outside the repo.
//
// The asset is testnet USDC issued by Circle's testnet issuer account
// below. That is the same issuer string a mainnet style integration would
// pin, on the test network, and the script verifies the asset exists on
// Horizon before trusting it.
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeServer } from "../src/server.js";
import { toStroops, fromStroops } from "../src/invoice.js";
import {
  buildPaymentTransaction, buildTransaction, changeTrustOperation,
  keypairFromSeedString, pathPaymentStrictSendOperation, signTransaction,
} from "../src/stellar.js";

const HORIZON = "https://horizon-testnet.stellar.org";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEYS = process.env.ORBIT_TESTNET_KEYS ?? join(homedir(), ".config", "orbit-invoice", "testnet-keys.json");
export const USDC_TESTNET_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC = { code: "USDC", issuer: USDC_TESTNET_ISSUER };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, options = {}, attempts = 6) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { ...options, headers: { connection: "close", ...(options.headers ?? {}) }, signal: AbortSignal.timeout(60_000) });
      if (res.status >= 500 && i < attempts) { await sleep(1500 * i); continue; }
      return res;
    } catch (error) {
      last = error;
      if (i === attempts) break;
      await sleep(1500 * i);
    }
  }
  throw new Error(`request to ${url} failed after ${attempts} attempts: ${last?.cause?.code ?? last?.message}`);
}
const getJson = async (url) => { const r = await request(url); return { status: r.status, body: await r.json().catch(() => null) }; };
const account = async (publicKey) => (await getJson(`${HORIZON}/accounts/${publicKey}`)).body;
const usdcBalance = (acct) => acct?.balances?.find(
  (b) => b.asset_code === "USDC" && b.asset_issuer === USDC_TESTNET_ISSUER)?.balance ?? null;

// Submit with the same guard as the XLM demo: check the hash on Horizon
// before any retry, so a dropped socket can never pay twice.
async function submit(keypair, transaction, label) {
  const { envelopeXdr, hash } = signTransaction(transaction, keypair);
  for (let attempt = 1; attempt <= 6; attempt++) {
    const seen = await getJson(`${HORIZON}/transactions/${hash}`);
    if (seen.status === 200) { console.log(`${label}: ${hash} ledger ${seen.body.ledger}`); return { hash, tx: seen.body }; }
    try {
      const res = await fetch(`${HORIZON}/transactions`, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", connection: "close" },
        body: new URLSearchParams({ tx: envelopeXdr }), signal: AbortSignal.timeout(90_000),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) { console.log(`${label}: ${hash} ledger ${body.ledger}`); return { hash, tx: body }; }
      const codes = body?.extras?.result_codes;
      if (codes) throw new Error(`${label} rejected by Horizon: ${JSON.stringify(codes)}`);
      console.log(`  ${label} submit attempt ${attempt} got ${res.status}, checking hash before retry`);
    } catch (error) {
      if (/rejected/.test(error.message)) throw error;
      console.log(`  ${label} submit attempt ${attempt} lost socket (${error.cause?.code ?? error.message}), checking hash before retry`);
    }
    await sleep(3000);
  }
  throw new Error(`${label} transaction ${hash} never appeared on Horizon`);
}

async function nextSequence(keypair) {
  return BigInt((await account(keypair.publicKey)).sequence) + 1n;
}

async function ensureTrustline(keypair, label, record) {
  const acct = await account(keypair.publicKey);
  if (!acct) throw new Error(`${label} account ${keypair.publicKey} not found on Horizon testnet; run scripts/testnet-demo.mjs first`);
  if (usdcBalance(acct) !== null) { console.log(`${label} already trusts USDC, balance ${usdcBalance(acct)}`); return; }
  const { hash, tx } = await submit(keypair, buildTransaction({
    source: keypair, sequence: await nextSequence(keypair),
    operations: [changeTrustOperation({ asset: USDC })],
  }), `${label} changeTrust USDC`);
  record.push({ label, transactionHash: hash, ledger: tx.ledger });
}

const saved = JSON.parse(await readFile(KEYS, "utf8"));
const payer = keypairFromSeedString(saved.payer);
const payee = keypairFromSeedString(saved.payee);
console.log(`payer ${payer.publicKey}\npayee ${payee.publicKey}`);

const assetCheck = await getJson(`${HORIZON}/assets?asset_code=USDC&asset_issuer=${USDC_TESTNET_ISSUER}`);
if (assetCheck.status !== 200 || !assetCheck.body?._embedded?.records?.length) {
  throw new Error(`USDC asset from issuer ${USDC_TESTNET_ISSUER} not found on Horizon testnet`);
}
console.log("asset verified on Horizon: USDC issued by", USDC_TESTNET_ISSUER);

const evidence = {
  network: "Stellar testnet", horizon: HORIZON, runAt: new Date().toISOString(),
  asset: USDC, payer: payer.publicKey, payee: payee.publicKey,
  trustlines: [], steps: [],
};
await ensureTrustline(payer, "payer", evidence.trustlines);
await ensureTrustline(payee, "payee", evidence.trustlines);

let balance = usdcBalance(await account(payer.publicKey));
console.log(`payer USDC balance before: ${balance}`);
const balanceStroops = balance && balance !== "0.0000000" ? toStroops(balance) : 0n;
if (balanceStroops < toStroops("5")) {
  const quote = await getJson(`${HORIZON}/paths/strict-send?source_asset_type=native&source_amount=20&destination_assets=USDC:${USDC_TESTNET_ISSUER}`);
  const quoted = quote.body?._embedded?.records?.[0]?.destination_amount;
  if (!quoted) throw new Error("no XLM to USDC path quoted on Horizon testnet");
  const destMin = (toStroops(quoted) * 85n) / 100n;
  console.log(`path quote: 20 XLM buys about ${quoted} USDC, destMin floor ${fromStroops(destMin)} USDC`);
  if (destMin < toStroops("6")) throw new Error(`quoted USDC ${quoted} too low to fund the 5 USDC invoice safely`);
  const { hash, tx } = await submit(payer, buildTransaction({
    source: payer, sequence: await nextSequence(payer),
    operations: [pathPaymentStrictSendOperation({
      destination: payer.publicKey, sendAmountStroops: toStroops("20"),
      destAsset: USDC, destMinStroops: destMin })],
  }), "path payment 20 XLM to USDC");
  evidence.pathPayment = { transactionHash: hash, ledger: tx.ledger, sentXlm: "20", quotedUsdc: quoted,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}` };
  balance = usdcBalance(await account(payer.publicKey));
  console.log(`payer USDC balance after path payment: ${balance}`);
}
evidence.payerUsdcBeforeInvoice = balance;

const server = makeServer({ dataFile: join(ROOT, "data", "invoices.json") });
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  const created = await fetch(`${base}/api/x402/resource`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ destination: payee.publicKey, amount: "5", assetCode: "USDC",
      assetIssuer: USDC_TESTNET_ISSUER, description: "Agent report, paid in testnet USDC" }) });
  const quote = await created.json();
  if (created.status !== 402) throw new Error(`paid resource creation gave ${created.status}, expected 402`);
  const invoice = quote.invoice;
  console.log(`402 quote: invoice ${invoice.id} memo ${invoice.memo} due 5 USDC payTo ${payee.publicKey}`);
  evidence.invoice = { id: invoice.id, memo: invoice.memo, amount: "5", asset: USDC };
  evidence.steps.push({ step: "POST /api/x402/resource", status: 402,
    accepts: quote.accepts[0] });

  const bare = await fetch(`${base}/api/x402/resource/${invoice.id}`);
  evidence.steps.push({ step: "GET resource without proof", status: bare.status });
  console.log(`GET resource without proof: ${bare.status}`);
  if (bare.status !== 402) throw new Error("resource without proof did not answer 402");

  // Wrong proof: the real exact XLM payment hash from the first demo. It
  // settled another invoice in another asset, so it must unlock nothing.
  const prior = JSON.parse(await readFile(join(ROOT, "demo", "evidence.json"), "utf8").catch(() => "{}"));
  const wrongHash = prior.cases?.[0]?.transactionHash ?? "0".repeat(64);
  const wrong = await fetch(`${base}/api/x402/resource/${invoice.id}`,
    { headers: { "x-payment": wrongHash } });
  const wrongBody = await wrong.json();
  evidence.steps.push({ step: "GET resource with wrong proof hash", status: wrong.status,
    proofHash: wrongHash, reasonCodes: wrongBody.reasonCodes });
  console.log(`GET resource with wrong proof: ${wrong.status} ${JSON.stringify(wrongBody.reasonCodes?.map((r) => r.code))}`);
  if (wrong.status !== 402) throw new Error("wrong proof did not answer 402");

  const { hash, tx } = await submit(payer, buildPaymentTransaction({
    source: payer, destination: payee.publicKey, amountStroops: toStroops("5"),
    memo: invoice.memo, sequence: await nextSequence(payer), asset: USDC,
  }), "pay 5 USDC invoice");
  evidence.payment = { transactionHash: hash, ledger: tx.ledger, closedAt: tx.created_at,
    amount: "5", asset: USDC,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}`,
    horizonUrl: `${HORIZON}/transactions/${hash}` };

  const proof = Buffer.from(JSON.stringify({ transactionHash: hash })).toString("base64");
  const unlocked = await fetch(`${base}/api/x402/resource/${invoice.id}`,
    { headers: { "x-payment": proof } });
  const unlockedBody = await unlocked.json();
  evidence.steps.push({ step: "GET resource with X-PAYMENT proof", status: unlocked.status,
    settlementHeader: unlocked.headers.get("x-payment-response"),
    resource: unlockedBody.resource });
  console.log(`GET resource with proof: ${unlocked.status} settled=${unlockedBody.settled}`);
  if (unlocked.status !== 200 || !unlockedBody.settled) {
    throw new Error(`paid resource did not unlock: ${JSON.stringify(unlockedBody).slice(0, 400)}`);
  }
  evidence.appResult = { status: "paid", payment: unlockedBody.invoice.payment };
} finally { server.close(); }

evidence.payeeUsdcAfter = usdcBalance(await account(payee.publicKey));
await writeFile(join(ROOT, "demo", "evidence-usdc.json"), JSON.stringify(evidence, null, 2));
const main = JSON.parse(await readFile(join(ROOT, "demo", "evidence.json"), "utf8"));
main.usdcCase = evidence;
await writeFile(join(ROOT, "demo", "evidence.json"), JSON.stringify(main, null, 2));
console.log("\ndemo/evidence-usdc.json written, usdcCase merged into demo/evidence.json");
console.log(`USDC payment hash: ${evidence.payment.transactionHash}`);
