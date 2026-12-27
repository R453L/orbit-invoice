// Three screens, one small script: create at /, pay at /pay/:id, receipt at
// /receipt/:id. Everything talks to the same JSON API an agent would use, so
// the screens prove the API rather than sitting beside it.
const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "no due date";
const unit = (i) => esc(i?.asset?.code ?? "XLM");
const short = (s) => s && s.length > 20 ? `${s.slice(0, 10)}…${s.slice(-8)}` : s;

async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}
const post = (path, data) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });

function wireCopyButtons() {
  document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(button.dataset.copy); button.textContent = "Copied"; }
    catch { button.textContent = "Select it above"; }
    setTimeout(() => { button.textContent = "Copy"; }, 1800);
  }));
}
const field = (label, value, cls = "") =>
  `<div class="field"><dt>${esc(label)}</dt><dd class="${cls}">${esc(value)}</dd><button class="copy" data-copy="${esc(value)}">Copy</button></div>`;


// The three seeded testnet cases, linked from the home page so a judge can
// reach the proof in one click. Shown only when the seed is actually in the
// store, checked through the same API, so an empty store never links nowhere.
async function judgeTour() {
  const cases = [
    ["KHo93njuNnGa", "Paid exactly", "12.5 XLM due, 12.5 sent. Receipt verified on Horizon.", "/receipt/KHo93njuNnGa"],
    ["HVP-apUNtcnh", "One stroop short, refused", "20 XLM due, 19.9999999 sent. One click re-asks Horizon live, no hash needed, and names the missing stroop.", "/pay/HVP-apUNtcnh?check=1"],
    ["na5d4lY7XOFP", "Overpaid, bonus kept", "8 XLM due, 9.25 sent. The extra 1.25 is recorded, not swallowed.", "/receipt/na5d4lY7XOFP"],
  ];
  const { ok, body } = await api("/api/invoices");
  if (!ok) return;
  const have = new Set((body.invoices ?? []).map((i) => i.id));
  const shown = cases.filter(([id]) => have.has(id));
  const slot = document.getElementById("judge-tour");
  if (!slot || !shown.length) return;
  slot.innerHTML = `<div class="mine"><h3>Real testnet proof, three cases</h3>${shown.map(([, title, note, href]) =>
    `<a href="${esc(href)}"><span><b>${esc(title)}</b><br><small>${esc(note)}</small></span><span class="amt">Open</span></a>`).join("")}</div>`;
}

/* ---------- create ---------- */
function createScreen() {
  const mine = JSON.parse(localStorage.getItem("orbit-invoices") ?? "[]");
  app.innerHTML = `
  <div class="split">
    <section>
      <p class="kicker">Payment requests on Stellar</p>
      <h1>Invoice a client abroad. <span class="accent">Prove</span> you were paid.</h1>
      <p class="lede">You write the amount and what it is for. Orbit Invoice hands back a payment link with its own memo, then reads the ledger itself before it ever says the word paid.</p>
      <ol class="how">
        <li><div><b>Send the link</b><span>The memo ties one payment to one invoice, so two clients paying the same amount never get mixed up.</span></div></li>
        <li><div><b>The client pays from any wallet</b><span>Nothing is held here. The money goes straight to your account on Stellar.</span></div></li>
        <li><div><b>Horizon settles the argument</b><span>Memo, destination, asset and amount are checked to the stroop. One stroop short is refused, with the reason named.</span></div></li>
      </ol>
      <div id="judge-tour"></div>
      ${mine.length ? `<div class="mine"><h3>From this browser</h3>${mine.slice(0, 6).map((i) =>
        `<a href="/pay/${esc(i.id)}"><span>${esc(i.description || "Untitled invoice")}</span><span class="amt">${esc(i.amount)} ${unit(i)}</span></a>`).join("")}</div>` : ""}
    </section>
    <section class="sheet">
      <h2>New invoice</h2>
      <p class="sub">Testnet only for now. A fresh account gets free funds from <a href="https://laboratory.stellar.org/#account-creator?network=test" target="_blank" rel="noreferrer">Friendbot</a>.</p>
      <form id="create">
        <label for="payeeName">Your name or studio <span class="opt">(optional)</span></label>
        <input id="payeeName" maxlength="80" placeholder="Orbit Studio" autocomplete="organization">
        <label for="destination">Your Stellar account</label>
        <input id="destination" class="mono" required spellcheck="false" placeholder="G…" autocomplete="off">
        <p class="hint">The public address starting with G. A secret seed is refused outright, and a mistyped character fails the checksum here instead of on the ledger.</p>
        <div class="row2">
          <div><label for="amount">Amount due</label><div class="amount-wrap"><input id="amount" required inputmode="decimal" placeholder="12.5"><span>XLM</span></div></div>
          <div><label for="dueAt">Due <span class="opt">(optional)</span></label><input id="dueAt" type="date"></div>
        </div>
        <div class="row2">
          <div><label for="assetCode">Asset</label><input id="assetCode" maxlength="12" value="XLM" spellcheck="false"></div>
          <div><label for="assetIssuer">Issuer <span class="opt">(issued assets, e.g. USDC)</span></label><input id="assetIssuer" class="mono" spellcheck="false" placeholder="G… issuer, blank for XLM"></div>
        </div>
        <p class="hint">XLM is native. For USDC or any issued asset, name the issuer too: a same-code asset from another issuer will not settle the invoice.</p>
        <label for="description">What is it for?</label>
        <textarea id="description" maxlength="280" placeholder="Logo and brand sheet, December"></textarea>
        <div id="problem"></div>
        <button class="wide btn-rust" type="submit">Create the payment request</button>
      </form>
    </section>
  </div>`;
  judgeTour();
  document.getElementById("create").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    button.disabled = true; button.textContent = "Creating…";
    const value = (id) => document.getElementById(id).value.trim();
    const { ok, body } = await post("/api/invoices", {
      payeeName: value("payeeName"), destination: value("destination"),
      amount: value("amount"), description: value("description"),
      dueAt: value("dueAt") ? new Date(value("dueAt") + "T23:59:59").toISOString() : null,
      assetCode: value("assetCode") || "XLM",
      ...(value("assetIssuer") ? { assetIssuer: value("assetIssuer") } : {}),
    });
    if (!ok) {
      document.getElementById("problem").innerHTML = `<div class="error"><b>That invoice was not created.</b>${esc(body.error ?? "Something went wrong.")}</div>`;
      button.disabled = false; button.textContent = "Create the payment request";
      return;
    }
    const { invoice } = body;
    localStorage.setItem("orbit-invoices", JSON.stringify([invoice, ...mine].slice(0, 20)));
    location.href = `/pay/${invoice.id}`;
  });
}

/* ---------- pay ---------- */
async function payScreen(id) {
  const { ok, body } = await api(`/api/invoices/${encodeURIComponent(id)}`);
  if (!ok) return missing();
  const { invoice: i, paymentUri } = body;
  if (i.status === "paid") return receiptScreen(id, body);
  app.innerHTML = `
  <div class="paper">
    <a class="back" href="/">← New invoice</a>
    <section class="sheet">
      <div class="paper-head">
        <div><p class="kicker">Invoice</p><p class="who">${esc(i.payeeName || "Orbit Invoice")}</p></div>
        <p class="id">Invoice<b>${esc(i.id)}</b>Issued ${esc(when(i.createdAt))}</p>
      </div>
      <div class="due">
        <div><p class="label">Amount due</p><p class="big">${esc(i.amount)} <small>${unit(i)}</small></p></div>
        <span class="pill pill-open">Awaiting payment</span>
      </div>
      ${i.description ? `<p class="desc">${esc(i.description)}</p>` : ""}
      <dl class="fields">
        ${field("Memo, exactly", i.memo, "memo-big")}
        ${field("Pay to", i.destination)}
        ${i.asset?.issuer ? field(`Asset issuer (${i.asset.code})`, i.asset.issuer) : ""}
        <div class="field"><dt>Due</dt><dd class="plain">${esc(when(i.dueAt))}</dd><span></span></div>
        ${field("Share this page", location.href)}
      </dl>
      <div class="note">The memo is what makes this payment yours. A payment without it, or one stroop short, will not settle the invoice, and the checker below will say exactly why.</div>
      <div class="actions">
        <a class="btn btn-rust" href="${esc(paymentUri)}">Open in a Stellar wallet</a>
        <button class="btn-ghost" data-copy="${esc(paymentUri)}">Copy SEP-0007 link</button>
      </div>
      <div class="verify">
        <h3>Already paid?</h3>
        <p>No hash needed. Orbit Invoice asks Horizon for every transaction carrying this memo and adds them up, so installments and a one-stroop top-up both count.</p>
        <button class="wide btn-rust" id="check" type="button">Check Horizon automatically</button>
        <p class="hint" style="margin:14px 0 8px">Or judge one transaction by its hash:</p>
        <form id="verify">
          <input id="hash" class="mono" required spellcheck="false" placeholder="64 character transaction hash">
          <button type="submit">Verify on Horizon</button>
        </form>
        <div id="result"></div>
      </div>
    </section>
  </div>`;
  wireCopyButtons();
  const showRefusal = (result) => {
    document.getElementById("result").innerHTML = result.reasons
      ? `<div class="error"><b>This does not settle the invoice yet.</b><ul>${(result.reasonCodes ?? result.reasons.map((r) => ({message:r}))).map((r) => `<li>${r.code ? `<code>${esc(r.code)}</code> ` : ""}${esc(r.message)}</li>`).join("")}</ul>${result.topUp ? `<p style="margin:10px 0 0">Short by <b>${esc(result.topUp.amount)} ${unit(i)}</b>. <a href="${esc(result.topUp.paymentUri)}">Open a top-up payment for exactly that</a>, same memo, then check again.</p>` : ""}</div>`
      : `<div class="error"><b>Could not check Horizon.</b>${esc(result.error ?? "")}</div>`;
  };
  document.getElementById("check").addEventListener("click", async (event) => {
    const b = event.target; b.disabled = true; b.textContent = "Asking Horizon…";
    const { status, body: result } = await post(`/api/invoices/${encodeURIComponent(id)}/check`, {});
    if (status === 200) return void (location.href = `/receipt/${id}`);
    showRefusal(result); b.disabled = false; b.textContent = "Check Horizon automatically";
  });
  const wanted = new URLSearchParams(location.search);
  if (/^[0-9a-f]{64}$/i.test(wanted.get("hash") ?? "")) {
    document.getElementById("hash").value = wanted.get("hash");
  }
  document.getElementById("verify").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    button.disabled = true; button.textContent = "Asking Horizon…";
    const { status, body: result } = await post(`/api/invoices/${encodeURIComponent(id)}/verify`,
      { transactionHash: document.getElementById("hash").value.trim() });
    if (status === 200) return void (location.href = `/receipt/${id}`);
    document.getElementById("result").innerHTML = result.reasons
      ? `<div class="error"><b>This payment does not settle the invoice.</b><ul>${result.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></div>`
      : `<div class="error"><b>Could not check that hash.</b>${esc(result.error ?? "")}</div>`;
    button.disabled = false; button.textContent = "Verify on Horizon";
  });
  if (wanted.get("check") === "1") document.getElementById("check").click();
  if (wanted.get("verify") === "1" && document.getElementById("hash").value) {
    document.getElementById("verify").requestSubmit();
  }
}

/* ---------- receipt ---------- */
async function receiptScreen(id, prefetched) {
  const { ok, body } = prefetched ? { ok: true, body: prefetched } : await api(`/api/invoices/${encodeURIComponent(id)}`);
  if (!ok) return missing();
  const i = body.invoice;
  if (i.status !== "paid") return void (location.replace(`/pay/${id}`));
  const p = i.payment;
  app.innerHTML = `
  <div class="paper">
    <a class="back" href="/">← New invoice</a>
    <section class="sheet">
      <div class="stamp">Paid</div>
      <div class="paper-head">
        <div><p class="kicker">Receipt</p><p class="who">${esc(i.payeeName || "Orbit Invoice")}</p></div>
        <p class="id">Invoice<b>${esc(i.id)}</b>Settled ${esc(when(p.closedAt))}</p>
      </div>
      <div class="due">
        <div><p class="label">Received</p><p class="big">${esc(p.amountPaid)} <small>${unit(i)}</small></p></div>
        <span class="pill pill-paid">Verified on Horizon</span>
      </div>
      ${i.description ? `<p class="desc">${esc(i.description)}</p>` : ""}
      <div style="margin-top:22px">
        <div class="receipt-line"><span>Amount due</span><b>${esc(i.amount)} ${unit(i)}</b></div>
        <div class="receipt-line"><span>Amount received</span><b>${esc(p.amountPaid)} ${unit(i)}</b></div>
        ${p.overpaidBy !== "0" ? `<div class="receipt-line"><span>Paid over the invoice</span><b>+${esc(p.overpaidBy)} ${unit(i)}</b></div>` : ""}
        <div class="receipt-line"><span>Ledger</span><b>${esc(p.ledger)}</b></div>
      </div>
      <dl class="fields">
        ${field("Transaction hash", p.transactionHash)}
        ${field("Paid by", p.from)}
        ${field("Paid to", i.destination)}
        ${field("Memo", i.memo)}
      </dl>
      <p class="hint" style="margin-top:16px">Anyone can check this receipt without trusting Orbit Invoice: the hash above resolves on Horizon and on the public explorer, and the memo ties it to this invoice.</p>
      <div class="actions">
        <a class="btn btn-rust" href="${esc(p.explorerUrl)}" target="_blank" rel="noreferrer">See it on the explorer</a>
        <button class="btn-ghost" id="print">Print receipt</button>
        <a class="btn btn-ghost" href="/api/invoices/${esc(i.id)}" target="_blank" rel="noreferrer">JSON for agents</a>
      </div>
    </section>
  </div>`;
  wireCopyButtons();
  document.getElementById("print").addEventListener("click", () => window.print());
}

function missing() {
  app.innerHTML = `<div class="paper"><section class="sheet"><p class="kicker">Not found</p>
    <h2>This invoice is not here.</h2>
    <p class="sub">Check the link, or create a fresh one. A payment that already landed on Stellar is still on the ledger either way, and its hash still proves it.</p>
    <a class="btn btn-rust" href="/">Create a new invoice</a></section></div>`;
}

const [, screen, id] = location.pathname.match(/^\/(pay|receipt)\/([\w-]+)$/) ?? [];
if (screen === "pay") payScreen(id);
else if (screen === "receipt") receiptScreen(id);
else createScreen();
