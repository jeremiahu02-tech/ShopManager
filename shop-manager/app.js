const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

// Money: kobo in, "₦" display out
const fmt = (kobo) =>
  "₦" + (Number(kobo || 0) / 100).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
// Naira text from a form field -> integer kobo, or NaN if invalid
const toKobo = (value) => {
  if (String(value ?? "").trim() === "") return NaN;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const daysAgoISO = (n) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toISOString();
};
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" }) : "never");
const fmtLong = (ms) => new Date(ms).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
const today = () => new Date().toISOString().slice(0, 10);

let cart = [];
let current = "sell";

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2500);
}

function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// International WhatsApp link. Nigerian numbers starting with 0 become 234.
function waLink(phone, text) {
  const digits = (phone || "").replace(/\D/g, "");
  const intl = digits.startsWith("0") ? "234" + digits.slice(1) : digits;
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

// Runs a business write. If the license blocks it, explain and point to the Plan screen.
function write(fn) {
  try {
    fn();
    return true;
  } catch (e) {
    toast(e.message || "Something went wrong");
    if (e.locked) showView("plan");
    return false;
  } finally {
    refresh();
  }
}

// ---------- Chrome: top badge, lock banner, low-stock badge, read-only controls ----------
function renderLicense() {
  const s = LICENSE.status();
  const d = s.daysLeft === 1 ? "1 day left" : `${s.daysLeft} days left`;
  let text, cls;
  if (s.state === "clock") { text = "Clock error · fix date & time"; cls = "lic-expired"; }
  else if (s.state === "expired") { text = "Subscription Expired"; cls = "lic-expired"; }
  else {
    text = `${s.state === "beta" ? "Founding Beta" : "Subscribed"} · ${d}`;
    cls = s.warn ? "lic-warn" : "lic-ok";
  }
  const badge = $("#license-badge");
  badge.textContent = text;
  badge.className = "license " + cls;

  $("#lock-banner").hidden = !s.locked;
  $("#lock-banner-text").textContent = s.state === "clock"
    ? "Your phone's date looks wrong. Fix the date and time to continue. Your records are safe."
    : "Read-only mode. Your records and exports are still available. Renew to add sales and stock.";
}

function updateBadge() {
  const low = DB.products().filter((p) => p.qty <= p.reorderLevel).length;
  const badge = $("#low-badge");
  badge.hidden = low === 0;
  badge.textContent = low;
}

function applyLock() {
  const locked = LICENSE.status().locked;
  document.body.classList.toggle("locked", locked);
  $$("[data-write]").forEach((el) => (el.disabled = locked));
  $$("[data-write-form] input, [data-write-form] select, [data-write-form] textarea, [data-write-form] button")
    .forEach((el) => (el.disabled = locked));
}

function chrome() {
  renderLicense();
  updateBadge();
  applyLock();
  $("#shop-title").textContent = DB.settings().shopName;
}

// ---------- Navigation ----------
const RENDER = {};

function showView(name) {
  current = name;
  $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + name));
  $$("nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  RENDER[name]();
  chrome();
  window.scrollTo(0, 0);
}

// Re-renders the current screen without touching typed-in inputs
function refresh() {
  RENDER[current]();
  chrome();
}

// ---------- Sell ----------
RENDER.sell = function renderSell() {
  const q = $("#sell-search").value.trim().toLowerCase();
  const products = DB.products().filter((p) => p.name.toLowerCase().includes(q));
  $("#product-grid").innerHTML = products.length
    ? products.map((p) => {
      const status = p.qty <= 0 ? "out" : p.qty <= p.reorderLevel ? "low" : "ok";
      const label = { ok: "In stock", low: "Low", out: "Out" }[status];
      return `
          <button class="tile tile-${status}" data-id="${p.id}" ${status === "out" ? "disabled" : "data-write"}>
            <span class="status status-${status}">${label}</span>
            <strong class="tile-name">${esc(p.name)}</strong>
            <span class="tile-price">${fmt(p.price)}</span>
            <span class="tile-qty">${status === "out" ? "Out of stock" : p.qty + " left"}</span>
          </button>`;
    }).join("")
    : `<p class="muted">No products yet. Add them in the Stock tab.</p>`;
  $("#product-grid").querySelectorAll("button[data-id]").forEach((b) => (b.onclick = () => addToCart(b.dataset.id)));
  renderCart();
};

function addToCart(id) {
  const p = DB.product(id);
  const inCart = cart.find((i) => i.productId === id);
  const available = p.qty - (inCart ? inCart.qty : 0);
  if (available <= 0) return toast("Not enough stock");
  if (inCart) inCart.qty++;
  else cart.push({ productId: id, name: p.name, qty: 1, price: p.price, cost: p.cost });
  renderCart();
}

function renderCart() {
  const total = cart.reduce((s, i) => s + i.qty * i.price, 0);
  $("#cart").innerHTML = cart.length
    ? cart.map((i, idx) => `
        <div class="row">
          <span>${esc(i.name)} × ${i.qty}</span>
          <span>${fmt(i.qty * i.price)} <button class="link" data-rm="${idx}">✕</button></span>
        </div>`).join("")
    : `<p class="muted">Cart is empty.</p>`;
  $("#cart").querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => {
    const i = +b.dataset.rm;
    cart[i].qty--;
    if (cart[i].qty <= 0) cart.splice(i, 1);
    renderCart();
  }));
  $("#cart-total").textContent = fmt(total);
}

function completeSale() {
  if (!cart.length) return toast("Add items to the cart first");
  const payment = $("#sale-payment").value;
  const rawPhone = $("#sale-phone").value.trim();
  const consent = $("#sale-consent").checked;
  let sale = null;
  const ok = write(() => {
    let customerId = null;
    if (rawPhone) {
      const c = DB.findOrCreateCustomer(rawPhone);
      // Consent is recorded only when the staff member ticks the box after the customer agrees
      if (consent) DB.setConsent(c.id, true);
      customerId = c.id;
    }
    sale = DB.recordSale({ items: cart.map((i) => ({ ...i })), payment, customerId });
  });
  if (!ok) return;
  cart = [];
  $("#sale-phone").value = "";
  $("#sale-consent").checked = false;
  renderCart();
  showReceipt(sale);
  toast("Sale recorded");
}

function receiptText(sale) {
  const lines = sale.items.map((i) => `${i.name} x${i.qty}  ${fmt(i.qty * i.price)}`);
  return [
    DB.settings().shopName,
    new Date(sale.date).toLocaleString("en-NG"),
    "-----------",
    ...lines,
    "-----------",
    `TOTAL  ${fmt(sale.total)}`,
    `Paid: ${sale.payment}`,
    "Thank you for your patronage!",
  ].join("\n");
}

function showReceipt(sale) {
  const text = receiptText(sale);
  const customer = sale.customerId ? DB.customer(sale.customerId) : null;
  $("#receipt").hidden = false;
  $("#receipt-body").textContent = text;
  $("#receipt-wa").href = waLink(customer ? customer.phone : "", text);
  $("#receipt").scrollIntoView({ behavior: "smooth" });
}

// ---------- Stock ----------
RENDER.stock = function renderStock() {
  const products = DB.products();
  $("#stock-list").innerHTML = products.length
    ? products.map((p) => {
      const low = p.qty <= p.reorderLevel;
      return `
          <div class="card row ${low ? "warn" : ""}">
            <div>
              <strong>${esc(p.name)}</strong>
              <div class="muted">Sell ${fmt(p.price)} · Cost ${fmt(p.cost)} · In stock: ${p.qty}${low ? " · LOW" : ""}</div>
            </div>
            <div class="btns">
              <button data-restock="${p.id}" data-write>+ Stock</button>
              <button class="danger" data-del="${p.id}" data-write>Delete</button>
            </div>
          </div>`;
    }).join("")
    : `<p class="muted">No products yet. Add your first one above.</p>`;

  const low = products.filter((p) => p.qty <= p.reorderLevel);
  $("#low-alert").hidden = low.length === 0;
  $("#low-alert").textContent = low.length ? "Low stock: " + low.map((p) => p.name).join(", ") : "";

  $("#stock-list").querySelectorAll("[data-restock]").forEach((b) => (b.onclick = () => write(() => {
    const n = parseInt(prompt("How many units did you receive?"), 10);
    if (!(n > 0)) throw new Error("Enter a number above 0");
    DB.restock(b.dataset.restock, n);
  })));
  $("#stock-list").querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => write(() => {
    if (confirm("Delete this product?")) DB.deleteProduct(b.dataset.del);
  })));
};

// ---------- Money ----------
function summaryBlock(label, s) {
  return `
    <div class="sum">
      <h3>${label}</h3>
      <div class="row"><span>Sales (${s.count})</span><strong>${fmt(s.total)}</strong></div>
      <div class="row"><span>Gross profit</span><strong>${fmt(s.profit)}</strong></div>
      <div class="row"><span>Business expenses</span><strong>−${fmt(s.expenses)}</strong></div>
      <div class="row total"><span>Net business profit</span><strong>${fmt(s.net)}</strong></div>
      <div class="row muted"><span>Owner withdrawals (not a cost)</span><span>${fmt(s.withdrawals)}</span></div>
    </div>`;
}

RENDER.money = function renderMoney() {
  $("#summary").innerHTML =
    summaryBlock("Today", DB.summary(daysAgoISO(0))) +
    summaryBlock("Last 7 days", DB.summary(daysAgoISO(6)));
  $("#shop-name-input").value = DB.settings().shopName;
  $("#settings-shop-id").textContent = LICENSE.status().shopId;
};

// ---------- Customers ----------
RENDER.customers = function renderCustomers() {
  const list = DB.customers().slice().sort((a, b) => (b.lastVisit || "").localeCompare(a.lastVisit || ""));
  $("#customer-list").innerHTML = list.length
    ? list.map((c) => `
        <div class="card row">
          <div>
            <strong>${esc(c.phone)}</strong>
            <div class="muted">${c.consent ? "✅ Agreed to reminders" : "🚫 No reminder consent"} · Last visit ${fmtDate(c.lastVisit)}</div>
          </div>
          <button data-consent="${c.id}" data-val="${c.consent ? 0 : 1}" data-write>${c.consent ? "Remove consent" : "Mark consent"}</button>
        </div>`).join("")
    : `<p class="muted">No customers yet. Add a phone number at checkout.</p>`;

  $("#customer-list").querySelectorAll("[data-consent]").forEach((b) => (b.onclick = () => {
    const on = b.dataset.val === "1";
    if (on && !confirm("Confirm this customer agreed to receive reminders from this shop?")) return;
    write(() => DB.setConsent(b.dataset.consent, on));
    toast(on ? "Consent recorded" : "Consent removed");
  }));
};

// ---------- Reminders ----------
RENDER.reminders = function renderReminders() {
  const days = Math.max(1, +$("#remind-days").value || 14);
  const cutoff = daysAgoISO(days);
  const tpl = $("#remind-msg").value;
  const due = DB.customers().filter((c) => c.consent && (!c.lastVisit || c.lastVisit < cutoff));

  $("#reminder-list").innerHTML = due.length
    ? due.map((c) => `
        <div class="card row">
          <div>
            <strong>${esc(c.phone)}</strong>
            <div class="muted">Last visit ${fmtDate(c.lastVisit)}${c.lastReminded ? " · Reminded " + fmtDate(c.lastReminded) : ""}</div>
          </div>
          <a class="btn" target="_blank" rel="noopener" data-remind="${c.id}"
             href="${waLink(c.phone, tpl.replace("{shop}", DB.settings().shopName))}">Send</a>
        </div>`).join("")
    : `<p class="muted">No customers due for a reminder.</p>`;

  $("#reminder-list").querySelectorAll("[data-remind]").forEach((a) => (a.onclick = () => DB.markReminded(a.dataset.remind)));
};

// ---------- Plan and renewal ----------
RENDER.plan = function renderPlan() {
  const s = LICENSE.status();
  $("#plan-shop-id").textContent = s.shopId;
  const statusText = {
    beta: `Founding Beta · ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"} left`,
    active: `Subscribed · ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"} left`,
    expired: "Expired (read-only)",
    clock: "Locked: fix your phone's date and time",
  }[s.state];
  $("#plan-status").textContent = statusText;
  $("#plan-expiry").textContent = s.state === "clock" ? "—" : fmtLong(s.expiry);

  const wa = LICENSE.RENEWAL_WHATSAPP;
  $("#renew-wa").hidden = !wa;
  if (wa) {
    $("#renew-wa").href = `https://wa.me/${wa}?text=${encodeURIComponent(
      `Hello, I want to renew Shop Manager. My Shop ID is ${s.shopId}.`
    )}`;
  }
};

// ---------- Wire up ----------
function init() {
  $$("nav button").forEach((b) => (b.onclick = () => showView(b.dataset.view)));
  $("#banner-renew").onclick = () => showView("plan");
  $("#sell-search").oninput = () => RENDER.sell();
  $("#complete-sale").onclick = completeSale;
  $("#clear-cart").onclick = () => { cart = []; renderCart(); };
  $("#receipt-print").onclick = () => window.print();

  $("#product-form").onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const price = toKobo(f.price);
    const cost = toKobo(f.cost);
    const qty = parseInt(f.qty, 10);
    const reorderLevel = parseInt(f.reorderLevel || "0", 10) || 0;
    if (!f.name.trim() || Number.isNaN(price) || Number.isNaN(cost) || !(qty >= 0)) {
      return toast("Check the product details");
    }
    const saved = write(() => DB.addProduct({ name: f.name.trim(), price, cost, qty, reorderLevel }));
    if (saved) { e.target.reset(); toast("Product saved"); }
  };

  $("#expense-form").onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const amount = toKobo(f.amount);
    if (!f.description.trim() || Number.isNaN(amount)) return toast("Check the expense details");
    const saved = write(() => DB.addExpense({ description: f.description.trim(), amount }));
    if (saved) { e.target.reset(); toast("Expense recorded"); }
  };

  $("#withdrawal-form").onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const amount = toKobo(f.amount);
    if (Number.isNaN(amount)) return toast("Enter a valid amount");
    const saved = write(() => DB.addWithdrawal({ amount, note: (f.note || "").trim() }));
    if (saved) { e.target.reset(); toast("Withdrawal recorded"); }
  };

  $("#save-shop-name").onclick = () => {
    const n = $("#shop-name-input").value.trim();
    if (n) { DB.setShopName(n); chrome(); toast("Name saved"); }
  };

  // Exports stay available when locked
  $("#export-json").onclick = () =>
    download(`shop-backup-${today()}.json`, DB.exportJSON(), "application/json");
  $("#export-sales").onclick = () =>
    download(`sales-${today()}.csv`, "\uFEFF" + DB.csv.sales(), "text/csv;charset=utf-8");
  $("#export-stock").onclick = () =>
    download(`stock-${today()}.csv`, "\uFEFF" + DB.csv.products(), "text/csv;charset=utf-8");
  $("#export-expenses").onclick = () =>
    download(`expenses-${today()}.csv`, "\uFEFF" + DB.csv.expenses(), "text/csv;charset=utf-8");

  $("#remind-days").oninput = () => RENDER.reminders();
  $("#remind-msg").oninput = () => RENDER.reminders();

  $("#activate-form").onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("#renew-msg");
    msg.textContent = "Checking code…";
    try {
      const r = await LICENSE.applyCode($("#renew-code").value);
      $("#renew-code").value = "";
      msg.textContent = `Renewed for ${r.days} days. Access runs until ${fmtLong(r.expiry)}.`;
      toast("Subscription renewed");
      refresh();
    } catch (err) {
      msg.textContent = err.message;
    }
  };

  showView("sell");
  setInterval(chrome, 60 * 1000); // re-checks the timer and the clock without resetting typed text
}

init();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js");
}