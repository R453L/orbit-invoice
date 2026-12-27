// One run testnet proof. No account, no real money, no dependencies.
//
//   node scripts/testnet-demo.mjs
//
// It makes two local keypairs (or reuses the ones it made last time), funds
// them from Friendbot, starts the real server on a spare port, then runs
// three invoices through the public API: one paid exactly, one underpaid by
// a single stroop so the app must refuse it, and one overpaid. Every hash,
// receipt and refusal lands in demo/evidence.json, and the raw Horizon
// responses become the recorded fixtures the tests run against.
//
// Secret seeds stay in a file outside this repository, mode 600. They are
// never printed and never written into the evidence.
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeServer } from "../src/server.js";
import { toStroops } from "../src/invoice.js";
import { buildPaymentTransaction, keypairFromSeedString, randomKeypair, seedString, signTransaction } from "../src/stellar.js";

const HORIZON = "https://horizon-testnet.stellar.org";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEYS = process.env.ORBIT_TESTNET_KEYS ?? join(homedir(), ".config", "orbit-invoice", "testnet-keys.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The public testnet endpoints drop a socket now and then. Retrying the
// same request is safe here, and transaction submission below checks the
// hash first so a retry can never pay twice.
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

async function loadKeys() {
  try {
    const saved = JSON.parse(await readFile(KEYS, "utf8"));
    return { payer: keypairFromSeedString(saved.payer), payee: keypairFromSeedString(saved.payee), reused: true };
  } catch {
    const payer = randomKeypair(), payee = randomKeypair();
    await mkdir(dirname(KEYS), { recursive: true, mode: 0o700 });
    await writeFile(KEYS, JSON.stringify({ network: "testnet", payer: seedString(payer), payee: seedString(payee) }, null, 2), { mode: 0o600 });
    await chmod(KEYS, 0o600);
    return { payer, payee, reused: false };
  }
}

async function ensureFunded(keypair, label) {
  const existing = await getJson(`${HORIZON}/accounts/${keypair.publicKey}`);
  if (existing.status === 200) { console.log(`${label} already funded: ${keypair.publicKey}`); return existing.body; }
  const res = await request(`https://friendbot.stellar.org/?addr=${keypair.publicKey}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Friendbot refused ${label}: ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  console.log(`${label} funded by Friendbot, tx ${body.hash}`);
  for (let i = 0; i < 10; i++) {
    const account = await getJson(`${HORIZON}/accounts/${keypair.publicKey}`);
    if (account.status === 200) return account.body;
    await sleep(1500);
  }
  throw new Error(`${label} funded but Horizon does not show the account yet`);
}

async function payOnTestnet(payer, invoice, amount) {
  const account = (await getJson(`${HORIZON}/accounts/${payer.publicKey}`)).body;
  const transaction = buildPaymentTransaction({
    source: payer, destination: invoice.destination,
    amountStroops: toStroops(amount), memo: invoice.memo,
    sequence: BigInt(account.sequence) + 1n,
  });
  const { envelopeXdr, hash } = signTransaction(transaction, payer);
  for (let attempt = 1; attempt <= 6; attempt++) {
    const seen = await getJson(`${HORIZON}/transactions/${hash}`);
    if (seen.status === 200) return { hash, transaction: seen.body };
    try {
      const res = await fetch(`${HORIZON}/transactions`, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", connection: "close" },
        body: new URLSearchParams({ tx: envelopeXdr }), signal: AbortSignal.timeout(90_000),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) return { hash, transaction: body };
      const codes = body?.extras?.result_codes;
      if (codes) throw new Error(`Horizon rejected the transaction: ${JSON.stringify(codes)}`);
      console.log(`  submit attempt ${attempt} got ${res.status}, checking the hash before any retry`);
    } catch (error) {
      if (/rejected/.test(error.message)) throw error;
      console.log(`  submit attempt ${attempt} lost its socket (${error.cause?.code ?? error.message}), checking the hash before any retry`);
    }
    await sleep(3000);
  }
  throw new Error(`transaction ${hash} never appeared on Horizon`);
}

const { payer, payee, reused } = await loadKeys();
console.log(`keys ${reused ? "reused from" : "created in"} ${KEYS} (seeds never leave that file)`);
await ensureFunded(payer, "payer");
await ensureFunded(payee, "payee");

const server = makeServer({ dataFile: join(ROOT, "data", "invoices.json") });
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (path, body) => {
  const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

const cases = [
  { name: "exact", amount: "12.5", pay: "12.5", expect: 200, description: "Logo and brand sheet, December" },
  { name: "underpaid", amount: "20", pay: "19.9999999", expect: 422, description: "Landing page build, paid one stroop short on purpose" },
  { name: "overpaid", amount: "8", pay: "9.25", expect: 200, description: "Rush banner set, client added a bonus" },
];

const evidence = {
  network: "Stellar testnet", horizon: HORIZON, runAt: new Date().toISOString(),
  payer: payer.publicKey, payee: payee.publicKey, cases: [],
};
try {
  for (const c of cases) {
    const created = await api("/api/invoices", { destination: payee.publicKey, amount: c.amount, description: c.description, payeeName: "Orbit Studio (demo)" });
    if (created.status !== 201) throw new Error(`invoice creation failed: ${JSON.stringify(created.body)}`);
    const invoice = created.body.invoice;
    console.log(`${c.name}: invoice ${invoice.id}, memo ${invoice.memo}, due ${c.amount} XLM, paying ${c.pay}`);
    const { hash } = await payOnTestnet(payer, invoice, c.pay);
    console.log(`  hash ${hash}`);
    const verified = await api(`/api/invoices/${invoice.id}/verify`, { transactionHash: hash });
    console.log(`  verify -> HTTP ${verified.status} (expected ${c.expect}) ${verified.body.reasons?.join("; ") ?? verified.body.invoice.status}`);
    if (verified.status !== c.expect) throw new Error(`${c.name} case gave ${verified.status}, expected ${c.expect}`);
    const tx = (await getJson(`${HORIZON}/transactions/${hash}`)).body;
    const ops = (await getJson(`${HORIZON}/transactions/${hash}/operations?limit=100`)).body;
    await mkdir(join(ROOT, "test", "fixtures"), { recursive: true });
    await writeFile(join(ROOT, "test", "fixtures", `horizon-${c.name}.json`),
      JSON.stringify({ recordedAt: new Date().toISOString(), invoice, transaction: tx, operations: ops._embedded.records }, null, 2));
    evidence.cases.push({
      name: c.name, invoiceId: invoice.id, memo: invoice.memo, amountDue: c.amount, amountSent: c.pay,
      transactionHash: hash, ledger: tx.ledger, closedAt: tx.created_at,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}`,
      horizonUrl: `${HORIZON}/transactions/${hash}`,
      appResult: verified.status === 200 ? { status: "paid", payment: verified.body.invoice.payment } : { status: "refused", reasons: verified.body.reasons },
    });
  }
} finally { server.close(); }

await mkdir(join(ROOT, "demo"), { recursive: true });
await writeFile(join(ROOT, "demo", "evidence.json"), JSON.stringify(evidence, null, 2));
console.log("\ndemo/evidence.json and three Horizon fixtures written");
