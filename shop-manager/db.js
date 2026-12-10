/* Local data layer. All money is stored as integer kobo (100 kobo = 1 naira) to avoid rounding errors.
   Data lives in localStorage under "shopmanager.v2". Version 1 data is migrated once; the v1 key is left untouched. */
const DB = (() => {
  const KEY = "shopmanager.v2";
  const OLD_KEY = "shopmanager.v1";
  const SCHEMA = 2;

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
  const blank = () => ({
    schema: SCHEMA,
    settings: { shopName: "My Shop" },
    products: [],
    sales: [],
    expenses: [],
    withdrawals: [],
    customers: [],
  });

  // Converts v1 naira values to kobo
  function migrateV1(old) {
    const k = (n) => Math.round((Number(n) || 0) * 100);
    const s = blank();
    if (old.settings) s.settings = old.settings;
    s.products = (old.products || []).map((p) => ({ ...p, price: k(p.price), cost: k(p.cost) }));
    s.sales = (old.sales || []).map((x) => ({
      ...x,
      total: k(x.total),
      profit: k(x.profit),
      items: (x.items || []).map((i) => ({ ...i, price: k(i.price), cost: k(i.cost) })),
    }));
    s.expenses = (old.expenses || []).map((e) => ({ ...e, amount: k(e.amount) }));
    s.withdrawals = (old.withdrawals || []).map((w) => ({ ...w, amount: k(w.amount) }));
    s.customers = old.customers || [];
    return s;
  }

  function load() {
    try {
      const v2 = localStorage.getItem(KEY);
      if (v2) return JSON.parse(v2);
      const v1 = localStorage.getItem(OLD_KEY);
      if (v1) return migrateV1(JSON.parse(v1));
    } catch (e) {
      /* unreadable data: start from a blank store */
    }
    return blank();
  }

  let state = load();

  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      throw new Error("Phone storage is full. Download a backup, then free up space.");
    }
  };
  save();

  // Blocks every business write when the license is expired or the clock is wrong.
  // Reading, dashboards, and exports are never blocked.
  function guard() {
    const s = LICENSE.status();
    if (!s.locked) return;
    const err = new Error(
      s.state === "clock"
        ? "Fix your phone's date and time to continue."
        : "Renew to add sales and stock. Your records are still available."
    );
    err.locked = true;
    throw err;
  }

  // CSV helpers. Cells starting with = + - @ are prefixed to block spreadsheet formula injection.
  const csvCell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const naira = (kobo) => (Number(kobo || 0) / 100).toFixed(2);
  const toCSV = (headers, rows) => [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");

  return {
    // Settings
    settings: () => state.settings,
    setShopName(name) { state.settings.shopName = name; save(); },

    // Products and stock
    products: () => state.products,
    product: (id) => state.products.find((p) => p.id === id),
    addProduct(p) {
      guard();
      state.products.push({ id: uid(), reorderLevel: 0, ...p });
      save();
    },
    deleteProduct(id) {
      guard();
      state.products = state.products.filter((p) => p.id !== id);
      save();
    },
    restock(id, n) {
      guard();
      const p = state.products.find((x) => x.id === id);
      if (p) { p.qty += n; save(); }
    },

    // Customers and consent
    customers: () => state.customers,
    customer: (id) => state.customers.find((c) => c.id === id),
    findOrCreateCustomer(phone) {
      guard();
      const digits = phone.replace(/\D/g, "");
      let c = state.customers.find((x) => x.phone === digits);
      if (!c) {
        c = { id: uid(), phone: digits, consent: false, consentDate: null, lastVisit: null, lastReminded: null };
        state.customers.push(c);
      }
      return c;
    },
    setConsent(id, on) {
      guard();
      const c = state.customers.find((x) => x.id === id);
      if (c) {
        c.consent = on;
        c.consentDate = on ? new Date().toISOString() : null;
        save();
      }
    },
    // Only updates a reminder timestamp, so it is allowed when locked
    markReminded(id) {
      const c = state.customers.find((x) => x.id === id);
      if (c) { c.lastReminded = new Date().toISOString(); save(); }
    },

    // Sales. Amounts are integer kobo; profit uses the cost captured at the time of sale.
    sales: () => state.sales,
    recordSale({ items, payment, customerId }) {
      guard();
      if (!items.length) throw new Error("Cart is empty");
      for (const i of items) {
        const p = state.products.find((x) => x.id === i.productId);
        if (!p || p.qty < i.qty) throw new Error(`Not enough ${i.name} in stock`);
      }
      const total = sum(items, (i) => i.qty * i.price);
      const profit = sum(items, (i) => i.qty * (i.price - (i.cost || 0)));
      items.forEach((i) => {
        const p = state.products.find((x) => x.id === i.productId);
        p.qty -= i.qty;
      });
      const sale = { id: uid(), date: new Date().toISOString(), items, total, profit, payment, customerId };
      state.sales.push(sale);
      if (customerId) {
        const c = state.customers.find((x) => x.id === customerId);
        if (c) c.lastVisit = sale.date;
      }
      save();
      return sale;
    },

    // Expenses and owner withdrawals, kept separate
    addExpense(e) {
      guard();
      state.expenses.push({ id: uid(), date: new Date().toISOString(), ...e });
      save();
    },
    addWithdrawal(w) {
      guard();
      state.withdrawals.push({ id: uid(), date: new Date().toISOString(), ...w });
      save();
    },

    // Totals for everything on or after fromISO (all values in kobo)
    summary(fromISO) {
      const inRange = (x) => x.date >= fromISO;
      const sales = state.sales.filter(inRange);
      const expenses = sum(state.expenses.filter(inRange), (e) => e.amount);
      const withdrawals = sum(state.withdrawals.filter(inRange), (w) => w.amount);
      const total = sum(sales, (s) => s.total);
      const profit = sum(sales, (s) => s.profit);
      return { count: sales.length, total, profit, expenses, withdrawals, net: profit - expenses };
    },

    // Exports (never locked)
    exportJSON: () => JSON.stringify(state, null, 2),
    csv: {
      sales: () => toCSV(
        ["Date", "Items", "Payment", "Total (NGN)", "Profit (NGN)"],
        state.sales.map((s) => [
          new Date(s.date).toISOString(),
          s.items.map((i) => `${i.name} x${i.qty}`).join("; "),
          s.payment,
          naira(s.total),
          naira(s.profit),
        ])
      ),
      products: () => toCSV(
        ["Name", "Selling price (NGN)", "Cost (NGN)", "In stock", "Alert below"],
        state.products.map((p) => [p.name, naira(p.price), naira(p.cost), p.qty, p.reorderLevel])
      ),
      expenses: () => toCSV(
        ["Date", "Description", "Amount (NGN)"],
        state.expenses.map((e) => [new Date(e.date).toISOString(), e.description, naira(e.amount)])
      ),
      withdrawals: () => toCSV(
        ["Date", "Note", "Amount (NGN)"],
        state.withdrawals.map((w) => [new Date(w.date).toISOString(), w.note || "", naira(w.amount)])
      ),
    },
  };
})();