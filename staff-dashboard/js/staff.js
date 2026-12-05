/* Staff Portal: one dashboard with tabs.
   Overview · Orders · Inventory · Low stock · Reorders · Trade-ins · Stock log  */
(async () => {
  const { $, $$, esc, money, ico, art, badge, statusBadge, donut, when, date, toast, dialog, modal, errorText, busy, theme, shrinkPhoto } = PH.ui;
  // not logged in as staff -> go to the staff login
  if (!PH.session.staff()) { location.href = "login.html"; return; }
  const staff = PH.session.staff();
  // the tabs at the top: [address, name]
  const TABS = [["overview", "Overview"], ["orders", "Orders"], ["inventory", "Inventory"], ["low-stock", "Low stock"], ["reorders", "Reorders"], ["trade-ins", "Trade-ins"], ["stock-log", "Stock log"]];
  const S = PH.api.STATUSES;
  const CAT = { part: "PC Parts", accessory: "Accessories", prebuilt: "Prebuilt" };
  const REASON = { sale: "Sale", cancel: "Cancel", supplier: "Supplier", tradeIn: "Trade-in", restock: "Restock" };
  const st = { orderFilter: "Open", orderQ: "", invCat: "All", invQ: "", logReason: "all", tradeFilter: "All" };
  const TRADE_FILTERS = { All: () => true, "To review": (t) => t.status === "Under review", "Waiting for customer": (t) => t.status === "Offer sent",
    "To receive": (t) => t.status === "Accepted", "To add to stock": (t) => t.status === "Received", Done: (t) => t.status === "In stock", Declined: (t) => ["Declined", "Rejected"].includes(t.status) };

  document.body.insertAdjacentHTML("afterbegin", `<header class="nav"><a class="logo" href="index.html">${PH.ui.logo(false)}<span class="logo-word hide-xs">POWER<em>HOUSE</em></span> <span class="staff-tag">Staff</span></a>
    <div class="nav-right"><span class="hide-sm">${badge("gray", "Warehouse Staff")}</span><b class="hide-sm">${esc(staff)}</b>
      <button class="btn xs icon" id="theme" aria-label="Switch dark mode">${ico("moon", 16)}</button>
      <a href="../store-web/index.html" class="hide-sm small">View store</a><button class="btn xs" id="logout" aria-label="Log out">${ico("logout", 16)}<span class="hide-xs">Log out</span></button></div></header>`);
  $("#theme").onclick = () => theme.set(theme.get() === "dark" ? "light" : "dark");
  $("#logout").onclick = () => { PH.session.staffLogout(); location.href = "login.html"; };

  // last known to-do counts are drawn right away; badges() refreshes them after every page change
  const tabBadge = (id) => { const n = lastCounts && lastCounts[id]; return n ? `<span class="tbadge">${n > 99 ? "99+" : n}</span>` : ""; };
  const tabsHtml = (on) => `<nav class="tabs" aria-label="Dashboard sections">${TABS.map(([id, l]) => `<a class="tab ${id === on ? "on" : ""}" href="#${id}" ${id === on ? 'aria-current="page"' : ""}>${l}${tabBadge(id)}</a>`).join("")}</nav>`;
  // the number tiles at the top of the Overview
  async function kpis() {
    const [orders, inv, trades] = await Promise.all([PH.api.allOrders(), PH.api.inventory(), PH.api.allTradeIns()]);
    const today = new Date().toDateString();
    return `<div class="kpis">
      <div class="card kpi"><div class="muted">New orders today</div><div class="n">${orders.filter((o) => new Date(o.createdAt).toDateString() === today).length}</div></div>
      <div class="card kpi"><div class="muted">To pack</div><div class="n">${orders.filter((o) => ["Placed", "Packing"].includes(o.status)).length}</div></div>
      <div class="card kpi"><div class="muted">Low-stock items</div><div class="n" style="color:var(--low)">▲ ${inv.filter((p) => p.low).length}</div></div>
      <div class="card kpi"><div class="muted">Trade-ins to review</div><div class="n">${trades.filter((t) => t.status === "Under review").length}</div></div></div>`;
  }
  const page = (title, tab, inner, withKpis = false) => `<h2>${title}</h2>${tabsHtml(tab)}${withKpis ? "<div id='kpis'></div>" : ""}${inner}`;
  // a small bar showing stock compared with the target
  const stockBar = (p) => {
    const target = p.targetStock || Math.max(p.lowStockLevel * 3, p.stock, 1);
    const pct = Math.min(100, (p.stock / target) * 100), mark = Math.min(100, (p.lowStockLevel / target) * 100);
    const col = p.stock <= 0 ? "#B4173A" : p.low ? "#D97706" : "#F5C800";
    return `<div class="stockbar" title="Stock ${p.stock}, low level ${p.lowStockLevel}, target ${target}"><div class="track"><div class="fillbar" style="width:${pct}%;background:${col}"></div>${p.lowStockLevel ? `<div class="mark" style="left:${mark}%"></div>` : ""}</div><span class="stocknum"><b>${p.stock}</b><span class="small muted">${p.stock > target ? `target ${target} · ${p.stock - target} over` : p.stock === target ? `target ${target} · full` : `target ${target} · ${target - p.stock} to go`}</span></span></div>`; // e.g. 13 · target 9 · 4 over
  };
  // the stock badge: Hidden, Sold out, Low or In stock
  const invBadge = (p) => p.archived ? badge("gray", "Hidden") : p.stock <= 0 ? badge("out", "Sold out") : p.low ? badge("low", p.stock === p.lowStockLevel ? "At low level" : "Low") : p.condition === "used" ? badge("used", "Used") : badge("ok", "In stock");
  // one row of the stock log
  const moveRow = (m, products) => {
    const p = products.find((x) => x.sku === m.sku);
    return `<div class="row keep center" style="gap:14px;padding:11px 0;border-bottom:1px solid var(--line)"><b style="width:52px;font:700 18px var(--font-head);color:${m.change > 0 ? "var(--action-ink)" : "var(--danger)"}">${m.change > 0 ? "+" : "−"}${Math.abs(m.change)}</b>
      <div class="grow"><b class="small">${esc(m.sku)}</b> <span class="small muted">${p ? "· " + esc(p.name) : ""}</span><div class="small muted">${REASON[m.reason] || esc(m.reason)} · ${esc(m.refId)}</div></div><span class="small muted">${when(m.at)}</span></div>`;
  };

  /* ---------- tabs ---------- */
  // one function per tab; each one loads its data from the API and returns the page HTML
  const views = {
    // Overview: to-do tiles, stock chart and recent activity
    async overview() {
      const [orders, all, trades, pos, moves] = await Promise.all([PH.api.allOrders(), PH.api.inventory(), PH.api.allTradeIns(), PH.api.purchaseOrders(), PH.api.stockMovements()]);
      const inv = all.filter((p) => !p.archived); // hidden products are not sold any more
      const value = inv.reduce((s, p) => s + p.price * Math.max(p.stock, 0), 0);
      const units = inv.reduce((s, p) => s + Math.max(p.stock, 0), 0);
      const c = { ok: inv.filter((p) => p.stock > 0 && !p.low && p.condition === "new").length, low: inv.filter((p) => p.low && p.stock > 0).length, out: inv.filter((p) => p.stock <= 0).length, used: inv.filter((p) => p.condition === "used" && p.stock > 0).length };
      const toPack = orders.filter((o) => ["Placed", "Packing"].includes(o.status));
      const oldest = toPack.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      const lowList = inv.filter((p) => p.low);
      const ship = pos.filter((p) => p.status === "SHIPPED");
      const review = trades.filter((t) => t.status === "Under review");
      const weekIn = moves.filter((m) => m.change > 0 && m.reason !== "cancel" && Date.now() - new Date(m.at) < 7 * 864e5).reduce((s, m) => s + m.change, 0);
      const h = new Date().getHours();
      const tiles = [
        ["#orders", "box", toPack.length, "orders to pack", oldest ? `oldest ${when(oldest.createdAt)}` : "all packed"],
        ["#low-stock", "alert", lowList.length, "low on stock", [...new Set(lowList.map((p) => p.type))].slice(0, 3).join(", ") || "all good"],
        ["#stock-log", "truck", ship.length, ship.length === 1 ? "delivery on the way" : "deliveries on the way", ship[0] ? ship[0].poNumber : "none right now"],
        ["#trade-ins", "swap", review.length, "trade-ins to review", review.slice(0, 2).map((t) => t.type).join(", ") || "none waiting"],
        ["#inventory", "plus", "+", "add a product", "new SKU"],
        ["#inventory", "chart", units, "units in stock", `${inv.length} SKUs`]
      ];
      return `<div class="small muted">${new Date().toLocaleDateString("en-PH", { weekday: "long", month: "short", day: "numeric", year: "numeric" })} · Power House Warehouse (sample)</div>
        <h2 style="font-size:36px">${h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"}, ${esc(staff)}</h2>${tabsHtml("overview")}
        <div class="row stack-md" style="margin-top:22px;align-items:stretch">
          <section class="card row keep center" style="width:min(560px,100%);gap:24px;flex-wrap:wrap">
            <div class="grow" style="min-width:230px"><div class="muted">Stock value (retail)</div><div style="font:700 42px var(--font-head)" data-count="${value}" data-money>${money(value)}</div>
              <div class="row keep center" style="gap:10px"><span class="small muted">+${weekIn} units received this week</span></div>
              <div class="g2" style="gap:8px 16px;margin-top:18px">${[["var(--ok-col)", c.ok + " in stock"], ["#D97706", c.low + " low"], ["#B4173A", c.out + " sold out"], ["#9CA3AF", c.used + " used"]].map(([col, t]) => `<span class="small row keep center" style="gap:8px"><i style="width:12px;height:12px;border-radius:3px;background:${col};display:inline-block"></i>${t}</span>`).join("")}</div></div>
            ${donut([[c.ok, "var(--ok-col)"], [c.low, "#D97706"], [c.out, "#B4173A"], [c.used, "#9CA3AF"]], 170, 22, inv.length, "SKUs")}
          </section>
          <section class="grow tiles">${tiles.map(([href, i, n, t, d]) => `<a class="card tile" href="${href}" ${t === "add a product" ? 'data-newproduct' : ""} style="padding:18px"><div class="row keep between center"><span class="circ">${ico(i, 20)}</span><b style="font:700 30px var(--font-head)" ${typeof n === "number" ? `data-count="${n}"` : ""}>${n}</b></div><b style="display:block;margin-top:12px">${t}</b><span class="small muted">${esc(d)}</span></a>`).join("")}</section>
        </div>
        <div class="row stack-md" style="margin-top:22px;align-items:stretch">
          <section class="card" style="width:min(560px,100%)"><h3>Quick actions</h3><div class="row keep between wrapflex" style="gap:16px;margin-top:16px">
            ${[["#stock-log", "truck", "Receive delivery"], ["#inventory", "plus", "Restock"], ["#low-stock", "bolt", "Reorder"], ["#orders", "box", "Pack orders"]].map(([h2, i, t]) => `<a class="qa" href="${h2}" style="width:100px"><span class="circ lg">${ico(i, 26)}</span>${t}</a>`).join("")}
</div></section>
          <section class="card grow"><div class="row keep between center"><h3>Latest stock movements</h3><a class="small" href="#stock-log">Open stock log →</a></div>${moves.slice(0, 4).map((m) => moveRow(m, inv)).join("")}</section>
        </div>`;
    },

    // Orders: every customer order, with filters and the next-step button
    async orders() {
      const orders = await PH.api.allOrders();
      const filters = ["Open", "All", ...S, "Cancelled"];
      const count = (f) => orders.filter((o) => f === "All" || (f === "Open" ? !["Received", "Cancelled"].includes(o.status) : o.status === f)).length;
      const q = st.orderQ.toLowerCase();
      const list = orders.filter((o) => (st.orderFilter === "All" || (st.orderFilter === "Open" ? !["Received", "Cancelled"].includes(o.status) : o.status === st.orderFilter)) && (!q || (o.id + " " + o.customerId).toLowerCase().includes(q)));
      return page("Orders", "orders", `
        <div class="row between center wrapflex" style="margin-top:20px;gap:14px"><div class="chips">${filters.map((f) => `<button class="chip ${f === st.orderFilter ? "on" : ""}" data-ofilter="${f}">${f} · ${count(f)}</button>`).join("")}</div>
        <div style="width:280px" class="search"><label class="sr-only" for="oq">Search orders</label>${ico("search", 18)}<input id="oq" type="search" placeholder="Order or customer ID" value="${esc(st.orderQ)}"></div></div>
        <div class="card table-card" style="margin-top:18px"><div class="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th><th>Updated</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
        ${list.map((o) => {
          const i = S.indexOf(o.status), next = i >= 0 ? S[i + 1] : null, last = o.history[o.history.length - 1];
          return `<tr><td class="nowrap"><b>${esc(o.id)}</b></td><td class="nowrap">${esc(o.customerId)}</td><td class="small">${o.items.map((x) => `${esc(x.name)} ×${x.qty}`).join("<br>")}</td><td>${money(o.total)}</td>
            <td>${o.paymentMethod === "COD" ? "COD" : `GCash <span class="badge sim">SIM</span>`}</td><td>${statusBadge(o.status)}${o.status === "Cancelled" ? `<div class="small muted">${PH.ui.cancelledBy(o)}</div>` : ""}</td><td class="small">${when(last.at)}</td>
            <td><div class="row keep" style="gap:8px;justify-content:flex-end">${next ? `<button class="btn p xs" data-next="${o.id}" data-to="${next}">Mark as ${next}</button>` : ""}${["Placed", "Packing"].includes(o.status) ? `<button class="btn dg xs" data-ocancel="${o.id}">Cancel</button>` : ""}${!next && !["Placed", "Packing"].includes(o.status) ? '<span class="small muted">Closed</span>' : ""}</div></td></tr>`;
        }).join("") || `<tr><td colspan="8" class="muted" style="text-align:center;padding:28px">No orders match.</td></tr>`}
        </tbody></table></div></div>
        <p class="small muted">Status moves one step at a time: ${S.join(" → ")}. Cancel is only possible before Shipping, and it puts the stock back.</p>`, true);
    },

    // Inventory: all products (most urgent first), add / edit / restock / delete
    async inventory() {
      const inv = await PH.api.inventory();
      const hidden = inv.filter((p) => p.archived);
      if (st.invCat === "hidden" && !hidden.length) st.invCat = "All"; // the last hidden product was put back
      const cats = ["All", "part", "accessory", "prebuilt", "used", ...(hidden.length ? ["hidden"] : [])];
      const label = (c) => (c === "All" ? "All" : c === "used" ? "Used" : c === "hidden" ? "Hidden" : CAT[c]);
      const inCat = (p, c) => (c === "hidden" ? p.archived : !p.archived && (c === "All" || (c === "used" ? p.condition === "used" : p.category === c)));
      const n = (c) => inv.filter((p) => inCat(p, c)).length;
      const q = st.invQ.toLowerCase();
      const urgency = (p) => (p.stock <= 0 ? 0 : p.low ? 1 : 2);
      const list = inv.filter((p) => inCat(p, st.invCat) && (!q || (p.sku + " " + p.name).toLowerCase().includes(q))).sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name));
      return `<h2>Warehouse</h2>${tabsHtml("inventory")}
        <div class="row between center wrapflex" style="margin-top:20px;gap:14px"><div class="row keep center wrapflex" style="gap:12px">
          <div class="search" style="width:260px"><label class="sr-only" for="iq">Search stock</label>${ico("search", 18)}<input id="iq" type="search" placeholder="Search SKU or name" value="${esc(st.invQ)}"></div>
          <div class="chips">${cats.map((c) => `<button class="chip ${c === st.invCat ? "on" : ""}" data-icat="${c}">${label(c)} · ${n(c)}</button>`).join("")}</div></div>
          <button class="btn p sm" id="newp">${ico("plus", 18, "currentColor")}New product</button></div>
        <div class="card table-card" style="margin-top:18px"><div class="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th data-label="Stock">Stock <span class="small muted" style="font-weight:400">(full bar = target, line = low level)</span></th><th>Low level</th><th>Price</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
        ${list.map((p) => `<tr><td><div class="row keep center" style="gap:12px"><div class="art" style="width:64px;height:44px;flex-shrink:0">${art(p.art, p.name)}</div><div><b>${esc(p.name)}</b><div class="small muted">${esc(p.sku)}</div></div></div></td>
          <td>${esc(CAT[p.category] || p.category)}<div class="small muted">${esc(p.type)}</div></td><td>${stockBar(p)}</td><td>${p.lowStockLevel}</td><td>${money(p.price)}</td><td>${invBadge(p)}</td>
          <td><div class="row keep" style="gap:8px;justify-content:flex-end">${p.archived ? `<button class="btn p xs" data-restore="${esc(p.sku)}">Put back on store</button>` : `${p.low ? `<a class="btn p xs" href="#low-stock">Reorder</a>` : ""}<button class="btn xs" data-restock="${esc(p.sku)}">Restock</button>`}<button class="btn xs icon" data-edit="${esc(p.sku)}" aria-label="Edit ${esc(p.name)}">${ico("edit", 16)}</button></div></td></tr>`).join("") || `<tr><td colspan="7" class="muted" style="text-align:center;padding:28px">No products match.</td></tr>`}
        </tbody></table></div></div>
        <p class="small muted">${st.invCat === "hidden" ? "Hidden products are not on the store. They were in past orders, reorders or trade-ins, so they are kept for those records." : `Showing ${list.length} of ${inv.length - hidden.length} SKUs · most urgent first · target = how many you want after a restock (empty = 3 × low level)`}</p>`;
    },

    // Low stock: products at or below their low level, with a suggested reorder
    async "low-stock"() {
      const [low, set] = await Promise.all([PH.api.lowStock(), PH.api.settings()]);
      return page("Low stock", "low-stock", `
        ${set.supplierOnline ? "" : `<div class="note warn" style="margin-top:18px">${ico("alert", 16)} The supplier is switched off (simulated outage). Reorders will fail until you turn it back on in <a href="#reorders">Reorders</a>.</div>`}
        <div class="card table-card" style="margin-top:18px"><div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>Stock</th><th>Low level</th><th>Target</th><th>Supplier min.</th><th>Order qty</th><th>Est. cost</th><th><span class="sr-only">Action</span></th></tr></thead><tbody>
        ${low.map((p) => `<tr><td class="small nowrap">${esc(p.sku)}</td><td><b>${esc(p.name)}</b></td><td>${badge(p.stock <= 0 ? "out" : "low", String(p.stock))}</td><td>${p.lowStockLevel}</td><td>${p.targetStock}</td>
          <td>${p.supplier ? p.supplier.minOrderQty : "—"}</td>
          <td>${p.supplier ? `<label class="sr-only" for="q-${esc(p.sku)}">Order quantity</label><input type="number" id="q-${esc(p.sku)}" min="${p.supplier.minOrderQty}" value="${p.suggestedQty}" style="width:90px;height:40px" data-qty="${esc(p.sku)}" data-unit="${p.supplier.unitPrice}">` : "—"}</td>
          <td data-cost="${esc(p.sku)}">${p.supplier ? money(p.suggestedQty * p.supplier.unitPrice) : "—"}</td>
          <td>${p.supplier ? `<button class="btn p xs" data-approve="${esc(p.sku)}">Approve reorder</button>` : `<button class="btn xs" data-newreorder="${esc(p.sku)}">Reorder…</button><div class="small muted" style="margin-top:4px">Not in supplier catalog</div>`}${p.openPo ? `<div class="small muted" style="margin-top:4px">${esc(p.openPo)} already open</div>` : ""}</td></tr>`).join("") || `<tr><td colspan="9" style="text-align:center;padding:28px"><b>Nothing is low.</b> <span class="muted">Every product is above its own low-stock level.</span></td></tr>`}
        </tbody></table></div></div>
        <div class="note" style="margin-top:18px">Suggested order = the larger of the supplier minimum and (target stock − current stock). Staff can change it before approving. The order goes to the fictional supplier (SIMULATED).</div>`);
    },

    // Reorders: purchase orders to the SIMULATED supplier, and the supplier on/off switch
    async reorders() {
      const [pos, set, inv] = await Promise.all([PH.api.purchaseOrders(), PH.api.settings(), PH.api.inventory()]);
      return page("Reorders", "reorders", `
        <div class="note row keep between center wrapflex" style="margin-top:18px;gap:14px"><span><b>${esc(set.supplierName)}</b> · fictional company, SIMULATED supplier (mock API, not a real company)</span>
          <label class="row keep center" style="gap:10px;margin:0;color:var(--ink)">Supplier online <span class="toggle"><input type="checkbox" id="sup" ${set.supplierOnline ? "checked" : ""}><span></span></span></label></div>
        <div class="row keep between center wrapflex" style="margin-top:18px;gap:12px"><span class="small muted">Pick any product from the inventory to order more of it.</span><button class="btn p sm" data-newreorder="">${ico("plus", 18, "currentColor")}New reorder</button></div>
        <div class="card table-card" style="margin-top:18px"><div class="table-wrap"><table><thead><tr><th>PO</th><th>Our SKU</th><th>Supplier SKU</th><th>Qty</th><th>Unit price</th><th>Total</th><th>Status</th><th>Approved</th><th><span class="sr-only">Action</span></th></tr></thead><tbody>
        ${pos.map((po) => `<tr><td class="nowrap"><b>${esc(po.poNumber)}</b></td><td class="small nowrap">${esc(po.sku)}<div class="muted">${esc((inv.find((p) => p.sku === po.sku) || {}).name || "")}</div></td><td class="small">${esc(po.supplierSku)}</td><td>${po.qty}</td><td>${money(po.unitPrice)}</td><td>${money(po.qty * po.unitPrice)}</td>
          <td>${statusBadge(po.status)}${po.status === "DELIVERED" ? ` <span class="small muted">+${po.qty} stock</span>` : ""}</td><td class="small">${date(po.createdAt)} · ${esc(po.approvedBy)}</td>
          <td>${po.status === "CONFIRMED" ? `<button class="btn o xs" data-ship="${po.poNumber}">Mark shipped (simulated)</button>` : po.status === "SHIPPED" ? `<button class="btn p xs" data-receive="${po.poNumber}">Simulate delivery</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="9" class="muted" style="text-align:center;padding:28px">No purchase orders yet. Approve one in Low stock.</td></tr>`}
        </tbody></table></div></div>
        <p class="small muted">Supplier status flow: Confirmed → Shipped → Delivered. Delivery adds the quantity to our stock and logs it in the Stock log. Turn the supplier off to test the "supplier unavailable" case.</p>`);
    },

    // Trade-ins: items customers want to sell us; send an offer or decline
    async "trade-ins"() {
      const all = await PH.api.allTradeIns();
      const list = all.filter(TRADE_FILTERS[st.tradeFilter]);
      return page("Trade-ins", "trade-ins", `
        <div class="chips" style="margin-top:20px">${Object.keys(TRADE_FILTERS).map((f) => `<button class="chip ${f === st.tradeFilter ? "on" : ""}" data-tfilter="${f}">${f} · ${all.filter(TRADE_FILTERS[f]).length}</button>`).join("")}</div>
        <div class="card table-card" style="margin-top:18px"><div class="table-wrap"><table><thead><tr><th>Trade-in</th><th>Customer</th><th>Item</th><th>Condition</th><th>Asking</th><th>Suggested</th><th>Offer</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
        ${list.map((t) => {
          let act = "", offer = t.offer ? money(t.offer) : "—";
          if (t.status === "Under review") { offer = `<label class="sr-only" for="o-${t.id}">Offer</label><input type="number" id="o-${t.id}" value="${t.suggestedOffer ? Math.min(t.suggestedOffer, t.askingPrice) : t.askingPrice}" placeholder="₱" style="width:92px;height:38px">`; act = `<button class="btn p xs" data-offer="${t.id}">Send offer</button><button class="btn dg xs" data-reject="${t.id}">Decline</button>`; }
          if (t.status === "Offer sent") act = '<span class="small muted">Waiting for customer</span>';
          if (t.status === "Accepted") act = `<button class="btn p xs" data-recv="${t.id}">Mark received</button>`;
          if (t.status === "Received") act = `<label class="sr-only" for="r-${t.id}">Resale price</label><input type="number" id="r-${t.id}" value="${Math.round((t.offer || 0) * 1.3)}" style="width:100%;height:36px" title="Resale price"><button class="btn p xs" data-tostock="${t.id}">Add to stock (used)</button>`;
          if (t.status === "Declined") act = '<span class="small muted">Customer said no</span>';
          if (t.status === "Rejected") act = `<span class="small muted">${esc(t.note || "Declined")}</span>`;
          if (t.status === "In stock") act = '<span class="small muted">Done</span>';
          const pct = PH.api.OFFER_PCT[t.condition];
          return `<tr><td class="nowrap"><b>${esc(t.id)}</b><div class="small muted">${date(t.createdAt)}</div></td><td class="nowrap">${esc(t.customerId)}</td><td><b class="nowrap">${esc(t.model)}</b><div class="small muted nowrap">${esc(t.type)}</div>${tradePhotos(t)}</td>
            <td>${esc(t.condition)}</td><td>${money(t.askingPrice)}</td><td>${t.suggestedOffer ? `${money(t.suggestedOffer)} <span class="small muted">(${Math.round(pct * 100)}%)</span>` : '<span class="small muted">price by hand</span>'}</td>
            <td>${offer}</td><td>${statusBadge(t.status, "trade")}</td><td><div class="acts">${act}</div></td></tr>`;
        }).join("") || `<tr><td colspan="9" class="muted" style="text-align:center;padding:28px">No trade-ins in “${esc(st.tradeFilter)}”.</td></tr>`}
        </tbody></table></div></div>
        <p class="small muted">Flow: Under review → Offer sent → Accepted (customer) → Received → In stock (as a used item with its own SKU). Suggested offer: Like new 60%, Good 45%, Fair 30% of our retail price.</p>`);
    },

    // Stock log: every stock change (sale, cancel, delivery, trade-in, restock)
    async "stock-log"() {
      const [moves, pos, inv, set] = await Promise.all([PH.api.stockMovements(), PH.api.purchaseOrders(), PH.api.inventory(), PH.api.settings()]);
      const incoming = pos.filter((p) => p.status !== "DELIVERED");
      const list = moves.filter((m) => st.logReason === "all" || m.reason === st.logReason);
      const routeCard = (po) => {
        const p = inv.find((x) => x.sku === po.sku) || { name: po.sku, stock: 0 };
        const shipped = po.status === "SHIPPED";
        return `<div style="border-radius:20px;background:#111111;color:#fff;padding:22px;margin-top:16px">
          <div class="row keep between"><div><div class="small" style="color:#A9B4C8">From</div><b style="font:700 18px var(--font-head)">${esc(set.supplierName)}</b><div class="small" style="color:#A9B4C8">Fictional company · SIMULATED</div></div>
          <div style="text-align:right"><div class="small" style="color:#A9B4C8">To</div><b style="font:700 18px var(--font-head)">Power House Warehouse</b><div class="small" style="color:#A9B4C8">${esc(po.poNumber)}</div></div></div>
          <div style="position:relative;height:40px;margin:20px 0 6px"><div style="position:absolute;top:18px;left:0;right:0;height:4px;border-radius:2px;background:#3A445C"></div><div style="position:absolute;top:18px;left:0;width:${shipped ? 70 : 15}%;height:4px;border-radius:2px;background:#F5C800"></div>
            <div style="position:absolute;left:calc(${shipped ? 70 : 15}% - 22px);top:0;width:44px;height:40px;border-radius:6px;background:#FFE500;color:#111111;display:flex;align-items:center;justify-content:center">${ico("truck", 22, "currentColor")}</div></div>
          <div class="row keep between"><span class="small" style="color:#A9B4C8">${shipped ? "Shipped " + date(po.shippedAt) : "Confirmed " + date(po.createdAt)}</span><b style="color:#DAFB71">${shipped ? "On the way" : "Being prepared"}</b></div></div>
          <div style="margin-top:14px"><div class="leader"><span>Items</span><span class="fill"></span><span>${esc(p.name)} × ${po.qty}</span></div><div class="leader"><span>Supplier SKU → our SKU</span><span class="fill"></span><span>${esc(po.supplierSku)} → ${esc(po.sku)}</span></div>
          <div class="leader"><span>Stock after receiving</span><span class="fill"></span><b>${p.stock} → ${p.stock + po.qty}</b></div></div>
          <div class="actions" style="margin-top:18px">${shipped ? `<button class="btn p grow" data-receive="${po.poNumber}">${ico("check", 18, "currentColor")}Receive and add ${po.qty} to stock</button>` : `<button class="btn o grow" data-ship="${po.poNumber}">Mark shipped (simulated)</button>`}</div>`;
      };
      return `<h2>Warehouse</h2>${tabsHtml("stock-log")}
        <div class="row stack-md" style="margin-top:22px;align-items:flex-start">
          <section class="card" style="width:min(620px,100%)"><div class="row keep between center"><h3>Incoming deliveries</h3>${badge(incoming.length ? "low" : "gray", incoming.length + " open")}</div>
            ${incoming.length ? incoming.map(routeCard).join('<div style="border-top:1px solid var(--line);margin:22px 0 0"></div>') : `<div style="text-align:center;padding:30px 10px"><span class="circ lg" style="margin:0 auto">${ico("truck", 26)}</span><b style="display:block;margin-top:12px">No deliveries on the way</b><p class="small muted">Approve a reorder in Low stock to order from the supplier.</p><a class="btn sm" href="#low-stock">Go to Low stock</a></div>`}</section>
          <section class="card grow"><div class="row keep between center wrapflex" style="gap:10px"><h3>Stock log</h3><div class="chips">${[["all", "All"], ...Object.entries(REASON)].map(([v, l]) => `<button class="chip ${st.logReason === v ? "on" : ""}" data-reason="${v}" style="padding:7px 12px;font-size:13px">${l}</button>`).join("")}</div></div>
            <div style="margin-top:8px">${list.slice(0, 40).map((m) => moveRow(m, inv)).join("") || '<p class="muted">No movements for this reason.</p>'}</div>
            <p class="small muted" style="margin-top:12px">Every stock change is logged with a reason, so the count can always be traced.</p></section></div>`;
    }
  };

  // show the tab from the address bar (#orders, #inventory, ...)
  async function route() {
    const tab = (location.hash.slice(1) || "overview").split("?")[0];
    const view = views[tab] || views.overview;
    try {
      $("#app").innerHTML = await view();
      if ($("#kpis")) $("#kpis").innerHTML = await kpis();
    } catch (e) {
      if (e.code === "STAFF_ONLY") { location.href = "login.html"; return; }
      $("#app").innerHTML = `<div class="note bad">${esc(errorText(e))}</div>`;
    }
    baseTitle = (TABS.find((t) => t[0] === tab) || TABS[0])[1] + " · Power House Staff Portal";
    badges();
  }

  /* to-do counts on the tabs (same numbers as the Overview tiles). Checked again every 30 s while the page is open,
     so a new order shows up without reloading. */
  let baseTitle = document.title, lastCounts = null;
  async function badges() {
    let c;
    try {
      const [orders, inv, trades, pos] = await Promise.all([PH.api.allOrders(), PH.api.inventory(), PH.api.allTradeIns(), PH.api.purchaseOrders()]);
      c = {
        orders: orders.filter((o) => ["Placed", "Packing"].includes(o.status)).length, // orders to pack
        "low-stock": inv.filter((p) => p.low).length, // low on stock
        "trade-ins": trades.filter((t) => t.status === "Under review").length, // trade-ins to review
        "stock-log": pos.filter((p) => p.status === "SHIPPED").length // deliveries on the way
      };
    } catch (e) { return; } // offline or logged out: leave the badges as they are
    const label = { orders: "to pack", "low-stock": "low", "trade-ins": "to review", "stock-log": "on the way" };
    for (const [id, n] of Object.entries(c)) {
      const a = $(`.tabs a[href="#${id}"]`); if (!a) continue;
      let b = a.querySelector(".tbadge");
      if (!n) { if (b) b.remove(); continue; }
      if (!b) { b = document.createElement("span"); b.className = "tbadge"; a.appendChild(b); }
      b.textContent = n > 99 ? "99+" : n; b.setAttribute("aria-label", `${n} ${label[id]}`);
      if (lastCounts && n > (lastCounts[id] || 0)) { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); }
    }
    if (lastCounts && c.orders > lastCounts.orders) toast(`New order! ${c.orders} to pack.`);
    if (lastCounts && c["trade-ins"] > lastCounts["trade-ins"]) toast("New trade-in to review.");
    const changed = lastCounts && Object.keys(c).some((k) => c[k] !== lastCounts[k]);
    lastCounts = c;
    if (changed && ["", "#overview"].includes(location.hash)) route(); // the Overview tiles show the same numbers: redraw them (other tabs keep what staff are typing)
    document.title = (c.orders ? `(${c.orders}) ` : "") + baseTitle; // the browser tab shows orders to pack too
  }
  setInterval(() => { if (document.visibilityState === "visible") badges(); }, 30000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") badges(); });
  const refresh = () => route();

  /* trade-in photos from the customer: small thumbnails, click to see them big */
  const tradePhotos = (t) => t.photoSrc && t.photoSrc.length
    ? `<div class="tthumbs">${t.photoSrc.map((u, i) => `<button type="button" class="tthumb" data-tphoto="${esc(t.id)}" data-i="${i}" aria-label="Open photo ${i + 1} of ${esc(t.model)}"><img src="${esc(u)}" alt="" loading="lazy"></button>`).join("")}</div>`
    : `<div class="small muted nowrap">${t.photos ? `${t.photos} sample photos (no files)` : "No photos · check at the counter"}</div>`;

  /* ---------- modals ---------- */
  // Add / Edit product pop-up (name, price, photo, specs, low level, target)
  function productForm(p) {
    if (document.querySelector(".overlay")) return; // already open (e.g. a double click)
    const isNew = !p;
    p = p || { sku: "", name: "", category: "part", type: "", price: "", stock: 0, lowStockLevel: 5 };
    modal(`<h2>${isNew ? "New product" : "Edit product"}</h2><form id="pf" novalidate style="margin-top:18px">
      <div class="field"><span class="lab" id="f-photo-l">Photo</span><div class="photo-pick">
        <div class="art photo-prev" id="f-prev" title="Drop a photo here">${art(p.art || "box", p.name || "New product")}</div>
        <div class="grow"><div class="row keep wrapflex" style="gap:8px"><input type="file" id="f-photo" class="sr-only" accept="image/jpeg,image/png,image/webp"><label class="btn sm" for="f-photo">${ico("plus", 16, "currentColor")}<span id="f-photo-t">${p.image ? "Change photo" : "Upload photo"}</span></label>
          <button type="button" class="btn xs dg ${p.image ? "" : "hidden"}" id="f-photo-rm">Remove</button></div>
          <div class="help">JPG, PNG or WebP. Customers see it on the store. A plain background looks best.</div></div></div></div>
      ${isNew ? `<div class="field"><label for="f-sku">SKU</label><input id="f-sku" placeholder="e.g. RAM-DDR5-32GB"><div class="help">Capital letters, numbers and dashes</div></div>` : `<p class="small muted">SKU ${esc(p.sku)}</p>`}
      <div class="field"><label for="f-name">Name</label><input id="f-name" value="${esc(p.name)}"></div>
      <div class="row" style="gap:16px"><div class="field grow"><label for="f-cat">Category</label><select id="f-cat" ${isNew ? "" : "disabled"}>${Object.entries(CAT).map(([v, l]) => `<option value="${v}" ${p.category === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field grow"><label for="f-type">Type</label><input id="f-type" value="${esc(p.type)}" placeholder="e.g. RAM"></div></div>
      <div class="row" style="gap:16px"><div class="field grow"><label for="f-price">Price (₱)</label><input id="f-price" type="number" min="1" value="${p.price}"></div>
      ${isNew ? `<div class="field grow"><label for="f-stock">Starting stock</label><input id="f-stock" type="number" min="0" value="0"></div>` : ""}</div>
      <div class="row" style="gap:16px"><div class="field grow"><label for="f-low">Low-stock level</label><input id="f-low" type="number" min="0" value="${p.lowStockLevel}"><div class="help">At or below this, it shows as Low.</div></div>
      <div class="field grow"><label for="f-target">Target stock</label><input id="f-target" type="number" min="1" value="${p.targetLevel ?? ""}" placeholder="Auto"><div class="help" id="f-target-h"></div></div></div>
      <div class="field"><span class="lab" id="f-specs-l">Specs</span>
        <div class="spec-rows" id="f-specs" role="group" aria-labelledby="f-specs-l"></div>
        <button type="button" class="btn xs" id="f-spec-add">${ico("plus", 14, "currentColor")}Add spec</button>
        <div class="help">Shown on the product page in this order, e.g. Socket → AM4. Empty rows are skipped.</div>
        <datalist id="spec-labels"></datalist></div>
      <div class="field"><label for="f-desc">Description <span class="small muted" style="font-weight:400">(optional)</span></label>
        <textarea id="f-desc" rows="4" maxlength="2000" placeholder="A few lines for customers: what it's good for, what's in the box…">${esc(p.description || "")}</textarea>
        <div class="help row keep between"><span>Customers see this on the product page.</span><span class="nowrap"><span id="f-desc-n">${(p.description || "").length}</span> / 2000</span></div></div>
      <div class="err hidden" id="f-err"></div>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn p grow" id="f-save">${isNew ? "Add product" : "Save changes"}</button></div>
      ${isNew ? "" : `<div class="danger-zone"><button type="button" class="btn xs dg" id="f-del">${ico("x", 14, "currentColor")}Delete product</button><span class="small muted">Never sold: deleted for good. In past orders: hidden from the store.</span></div>`}</form>`, (o, close) => {
      /* photo: null = no change, a Blob = upload on save, "remove" = back to the drawing on save */
      let photo = null;
      const prev = o.querySelector("#f-prev"), rm = o.querySelector("#f-photo-rm"), box = o.querySelector("#f-err");
      const showErr = (m) => { box.textContent = m; box.classList.toggle("hidden", !m); };
      // a photo was picked: check it, make it smaller, show a preview
      async function pick(file) {
        if (!file) return;
        if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { showErr("Use a JPG, PNG or WebP photo."); return; }
        if (file.size > 15 * 1024 * 1024) { showErr("That photo is over 15 MB. Pick a smaller one."); return; }
        try { photo = await shrinkPhoto(file); } catch (x) { showErr("Couldn't read that photo. Try another file."); return; }
        showErr(""); prev.innerHTML = `<img class="pphoto" src="${URL.createObjectURL(photo)}" alt="New photo">`; prev.classList.add("changed");
        rm.classList.remove("hidden"); o.querySelector("#f-photo-t").textContent = "Change photo";
      }
      o.querySelector("#f-photo").addEventListener("change", (e) => { pick(e.target.files[0]); e.target.value = ""; });
      prev.addEventListener("dragover", (e) => { e.preventDefault(); prev.classList.add("drop"); });
      prev.addEventListener("dragleave", () => prev.classList.remove("drop"));
      prev.addEventListener("drop", (e) => { e.preventDefault(); prev.classList.remove("drop"); pick(e.dataTransfer.files[0]); });
      rm.addEventListener("click", () => {
        photo = p.image ? "remove" : null;
        prev.innerHTML = art(p.drawing || "box", p.name); prev.classList.toggle("changed", !!p.image);
        rm.classList.add("hidden"); o.querySelector("#f-photo-t").textContent = "Upload photo";
      });
      /* specs editor: one row = label + value; ↑ moves a row up, × removes it */
      const rows = o.querySelector("#f-specs");
      const rowHtml = (k = "", v = "") => `<div class="spec-row"><input class="spec-k" aria-label="Spec label" placeholder="Label, e.g. Socket" list="spec-labels" maxlength="40" value="${esc(k)}"><input class="spec-v" aria-label="Spec value" placeholder="Value, e.g. AM4" maxlength="120" value="${esc(v)}"><button type="button" class="btn xs icon" data-spec-up aria-label="Move this spec up">↑</button><button type="button" class="btn xs icon" data-spec-rm aria-label="Remove this spec">${ico("x", 14)}</button></div>`;
      const addRow = (k, v, focus) => { rows.insertAdjacentHTML("beforeend", rowHtml(k, v)); if (focus) rows.lastElementChild.querySelector(".spec-k").focus(); };
      Object.entries(p.specs || {}).forEach(([k, v]) => addRow(k, v));
      if (!rows.children.length) addRow();
      o.querySelector("#f-spec-add").addEventListener("click", () => addRow("", "", true));
      rows.addEventListener("click", (e) => {
        const r = e.target.closest(".spec-row"); if (!r) return;
        if (e.target.closest("[data-spec-rm]")) { r.remove(); if (!rows.children.length) addRow(); }
        if (e.target.closest("[data-spec-up]") && r.previousElementSibling) rows.insertBefore(r, r.previousElementSibling);
      });
      const readSpecs = () => [...rows.children].map((r) => [r.querySelector(".spec-k").value.trim(), r.querySelector(".spec-v").value.trim()]).filter(([k, v]) => k || v);
      /* label ideas from the other products; a new product of a known type starts with that type's labels */
      PH.api.inventory().then((inv) => {
        const labels = [...new Set(inv.flatMap((x) => Object.keys(x.specs || {})))].sort();
        o.querySelector("#spec-labels").innerHTML = labels.map((l) => `<option value="${esc(l)}"></option>`).join("");
        const typeBox = o.querySelector("#f-type");
        typeBox.addEventListener("change", () => {
          if (readSpecs().length) return;
          const same = inv.find((x) => x.type.toLowerCase() === typeBox.value.trim().toLowerCase() && Object.keys(x.specs || {}).length);
          if (!same) return;
          rows.innerHTML = ""; Object.keys(same.specs).forEach((k) => addRow(k, ""));
        });
      }).catch(() => {});
      /* target help: reorders fill up to the target; empty = automatic 3 x low level (shown live) */
      const lowBox = o.querySelector("#f-low"), tBox = o.querySelector("#f-target");
      const tHelp = () => { const low = Number(lowBox.value) || 0, auto = Math.max(low * 3, low + 1); tBox.placeholder = `Auto: ${auto}`; o.querySelector("#f-target-h").textContent = tBox.value === "" ? `Reorders fill up to this. Empty = automatic (3 × low level = ${auto}).` : "Reorders fill up to this. Clear it to go back to automatic."; };
      lowBox.addEventListener("input", tHelp); tBox.addEventListener("input", tHelp); tHelp();
      const desc = o.querySelector("#f-desc");
      desc.addEventListener("input", () => { o.querySelector("#f-desc-n").textContent = desc.value.length; });
      const del = o.querySelector("#f-del");
      if (del) del.addEventListener("click", async () => {
        const ok = await dialog({ title: `Delete ${p.name}?`, body: "If it was never sold, reordered or traded in, it is deleted for good with its photo. If it was, it is hidden from the store instead, so past orders stay correct. You can put a hidden product back later.", confirm: "Delete product", cancel: "Keep it", danger: true, icon: "alert" });
        if (!ok) return;
        try { const r = await PH.api.deleteProduct(p.sku); close(); toast(r.deleted ? `${p.name} deleted` : `${p.name} is in past orders, so it was hidden from the store`); refresh(); }
        catch (x) { showErr(errorText(x)); }
      });
      o.querySelector("#pf").addEventListener("submit", async (e) => {
        e.preventDefault();
        const v = (id) => o.querySelector(id) && o.querySelector(id).value.trim();
        const specRows = readSpecs();
        const data = { name: v("#f-name"), type: v("#f-type"), price: Number(v("#f-price")), lowStockLevel: Number(v("#f-low")), targetLevel: v("#f-target") === "" ? null : Number(v("#f-target")), specs: Object.fromEntries(specRows), description: v("#f-desc") };
        const labels = specRows.map(([k]) => k.toLowerCase());
        let err = !data.name ? "Enter a name." : !data.type ? "Enter a type." : !(data.price > 0) ? "Price must be above ₱0." : !(data.lowStockLevel >= 0) ? "Low-stock level can't be negative." : "";
        if (!err && data.targetLevel !== null && !(Number.isInteger(data.targetLevel) && data.targetLevel > data.lowStockLevel)) err = `Target stock must be a whole number above the low-stock level (${data.lowStockLevel}), or leave it empty for automatic.`;
        if (!err && specRows.some(([k, x]) => !k || !x)) err = "Specs: every row needs a label and a value (or clear both).";
        if (!err && new Set(labels).size !== labels.length) err = "Specs: each label can only be used once.";
        if (isNew) { data.sku = v("#f-sku").toUpperCase(); data.category = v("#f-cat"); data.stock = Number(v("#f-stock")) || 0; if (!err && !/^[A-Z0-9-]{4,}$/.test(data.sku)) err = "SKU: at least 4 capital letters, numbers or dashes."; }
        showErr(err); if (err) return;
        const save = o.querySelector("#f-save"); busy(save, true, "Saving…");
        let saved = false;
        try {
          isNew ? await PH.api.createProduct(data) : await PH.api.updateProduct(p.sku, data); saved = true;
          const sku = isNew ? data.sku : p.sku;
          if (photo instanceof Blob) await PH.api.uploadProductImage(sku, photo);
          if (photo === "remove") await PH.api.removeProductImage(sku);
          close(); toast(isNew ? `${data.name} added` : "Changes saved"); refresh();
        } catch (x) {
          busy(save, false);
          if (saved && isNew) { close(); toast(`${data.name} added, but the photo did not upload (${errorText(x)}). Open Edit to try again.`, true); refresh(); return; }
          showErr(saved ? "Details saved, but the photo was not: " + errorText(x) : errorText(x));
        }
      });
    });
  }
  /* New reorder: staff pick ANY product from the inventory (not only low ones).
     Not in the supplier's catalog yet -> staff enter the unit cost they agreed; it's added on the first order. */
  async function reorderForm(preSku) {
    if (document.querySelector(".overlay")) return;
    const inv = (await PH.api.inventory()).filter((p) => !p.archived && p.condition !== "used"); // used stock only comes from trade-ins
    const rank = (p) => (p.stock <= 0 ? 0 : p.low ? 1 : 2);
    inv.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const tag = (p) => (p.stock <= 0 ? " · SOLD OUT" : p.low ? " · LOW" : "");
    const pre = inv.find((p) => p.sku === preSku) || inv[0];
    modal(`<h2>New reorder</h2><p class="small muted">Order more stock from the supplier (SIMULATED). Low and sold-out items are listed first.</p>
      <form id="nf" novalidate style="margin-top:16px">
        <div class="field"><label for="n-sku">Product</label><select id="n-sku">${inv.map((p) => `<option value="${esc(p.sku)}" ${p === pre ? "selected" : ""}>${esc(p.name)} · ${esc(p.sku)} · ${p.stock} in stock${tag(p)}</option>`).join("")}</select></div>
        <div class="inset" id="n-info" style="padding:14px 16px;margin-bottom:20px"></div>
        <div class="row" style="gap:16px"><div class="field grow"><label for="n-qty">Quantity</label><input id="n-qty" type="number" min="1"></div>
          <div class="field grow"><label for="n-cost">Unit cost (₱)</label><input id="n-cost" type="number" min="1"><div class="help" id="n-cost-h"></div></div></div>
        <div class="leader"><span>Total cost</span><span class="fill"></span><b id="n-total">₱0</b></div>
        <div class="err hidden" id="n-err"></div>
        <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn p grow" id="n-go">Send to supplier</button></div></form>`, (o, close) => {
      const $o = (s) => o.querySelector(s);
      const cur = () => inv.find((p) => p.sku === $o("#n-sku").value);
      const total = () => { $o("#n-total").textContent = money((Number($o("#n-qty").value) || 0) * (Number($o("#n-cost").value) || 0)); };
      const fill = () => {
        const p = cur(), s = p.supplier;
        const min = s ? s.minOrderQty : 1;
        const suggest = Math.max(min, p.targetStock - p.stock, 1);
        $o("#n-info").innerHTML = `<div class="row keep between wrapflex" style="gap:8px"><b>${esc(p.name)}</b>${invBadge(p)}</div>
          <div class="small muted" style="margin-top:6px">Stock ${p.stock} · low level ${p.lowStockLevel} · target ${p.targetStock} · selling price ${money(p.price)}</div>
          <div class="small" style="margin-top:6px">${s ? `Supplier code ${esc(s.supplierSku)} · minimum order ${s.minOrderQty}` : `<span style="color:var(--low)">${ico("alert", 14)} Not in the supplier's catalog yet.</span> Enter the unit cost you agreed; it will be saved for next time.`}</div>`;
        $o("#n-qty").min = min; $o("#n-qty").value = suggest;
        $o("#n-cost").value = s ? s.unitPrice : "";
        $o("#n-cost-h").textContent = s ? "Change it if the supplier's price changed." : "Required for a new item.";
        $o("#n-err").classList.add("hidden"); total();
      };
      $o("#n-sku").addEventListener("change", fill);
      $o("#n-qty").addEventListener("input", total); $o("#n-cost").addEventListener("input", total);
      fill();
      $o("#nf").addEventListener("submit", async (e) => {
        e.preventDefault();
        const p = cur(), min = p.supplier ? p.supplier.minOrderQty : 1;
        const qty = Number($o("#n-qty").value), cost = Number($o("#n-cost").value);
        const err = !(Number.isInteger(qty) && qty >= min) ? `Quantity: at least ${min}.` : !(Number.isInteger(cost) && cost > 0) ? "Enter the unit cost in whole pesos." : cost >= p.price ? `The unit cost should be below the selling price (${money(p.price)}).` : "";
        const box = $o("#n-err"); box.textContent = err; box.classList.toggle("hidden", !err); if (err) return;
        const go = $o("#n-go"); busy(go, true, "Sending…");
        try {
          const r = await PH.api.approveReorder(p.sku, qty, p.supplier && cost === p.supplier.unitPrice ? undefined : cost);
          close(); toast(`${r.poNumber} sent to the supplier (simulated): ${qty} × ${p.name}`);
          if (location.hash !== "#reorders") location.hash = "reorders"; else refresh();
        } catch (x) { busy(go, false); box.textContent = errorText(x); box.classList.remove("hidden"); }
      });
    });
  }
  // Restock pop-up: add stock by hand (count fix or a local purchase)
  function restockForm(p) {
    modal(`<h2>Restock</h2><p class="muted">${esc(p.name)} · now ${p.stock} in stock</p><form id="rf" novalidate>
      <div class="field" style="margin-top:18px"><label for="r-qty">Units to add</label><input id="r-qty" type="number" min="1" value="1"><div class="help">For a count fix or a local purchase. Supplier orders go through Low stock.</div></div>
      <div class="err hidden" id="r-err"></div><div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn p grow">Add to stock</button></div></form>`, (o, close) => {
      o.querySelector("#rf").addEventListener("submit", async (e) => {
        e.preventDefault(); const q = Number(o.querySelector("#r-qty").value);
        try { await PH.api.restock(p.sku, q); close(); toast(`+${q} ${p.name}`); refresh(); }
        catch (x) { const b = o.querySelector("#r-err"); b.textContent = errorText(x); b.classList.remove("hidden"); }
      });
    });
  }

  /* ---------- actions ---------- */
  $("#app").addEventListener("click", async (e) => {
    const t = e.target.closest("button,[data-newproduct]"); if (!t) return;
    const d = t.dataset;
    // run(): do one API call, show a message, then redraw the tab
    const run = async (fn, ok) => { busy(t, true, "…"); try { await fn(); if (ok) toast(ok); await refresh(); } catch (x) { busy(t, false); toast(errorText(x), true); } };
    if (d.newproduct !== undefined) { e.preventDefault(); location.hash = "inventory"; setTimeout(() => productForm(null), 300); return; }
    if (d.ofilter) { st.orderFilter = d.ofilter; refresh(); }
    if (d.next) { if (await dialog({ title: `Mark ${d.next} as ${d.to}?`, body: "The customer sees this update in My Orders.", confirm: `Mark as ${d.to}`, cancel: "Not yet", icon: "box" })) run(() => PH.api.setOrderStatus(d.next, d.to), `${d.next} is now ${d.to}`); }
    if (d.ocancel) { if (await dialog({ title: `Cancel ${d.ocancel}?`, body: "The items go back into stock. You can't undo this.", confirm: "Cancel order", cancel: "Keep the order", danger: true, icon: "alert" })) run(() => PH.api.cancelOrder(d.ocancel, { asStaff: true }), `${d.ocancel} cancelled, stock returned`); }
    if (d.icat) { st.invCat = d.icat; refresh(); }
    if (t.id === "newp") productForm(null);
    if (d.edit) productForm((await PH.api.inventory()).find((p) => p.sku === d.edit));
    if (d.restore) run(() => PH.api.restoreProduct(d.restore), "Back on the store");
    if (d.restock) restockForm((await PH.api.inventory()).find((p) => p.sku === d.restock));
    if (d.newreorder !== undefined) { reorderForm(d.newreorder); return; }
    if (d.approve) { const q = Number($(`[data-qty="${d.approve}"]`).value); run(async () => { const r = await PH.api.approveReorder(d.approve, q); toast(`${r.poNumber} sent to the supplier (simulated)`); }); }
    if (d.ship) run(() => PH.api.markShipped(d.ship), `${d.ship} marked shipped`);
    if (d.receive) run(() => PH.api.receiveDelivery(d.receive), `${d.receive} received, stock added`);
    if (d.offer) { const v = Number($(`#o-${d.offer}`).value); run(() => PH.api.sendOffer(d.offer, v), `Offer sent for ${d.offer}`); }
    if (d.reject) { if (await dialog({ title: `Decline ${d.reject}?`, body: "The customer is told we can't make an offer this time.", confirm: "Decline trade-in", cancel: "Keep reviewing", danger: true, icon: "alert" })) run(() => PH.api.rejectTradeIn(d.reject), `${d.reject} declined`); }
    if (d.tphoto) { const t = (await PH.api.allTradeIns()).find((x) => x.id === d.tphoto); if (t) PH.ui.photoViewer(t.photoSrc, Number(d.i) || 0, `${t.id} · ${t.brand} ${t.model}`); return; }
    if (d.recv) run(() => PH.api.markTradeInReceived(d.recv), `${d.recv} received`);
    if (d.tostock) { const v = Number($(`#r-${d.tostock}`).value); run(async () => { const r = await PH.api.addTradeInToStock(d.tostock, v); toast(`Added to stock as ${r.sku}`); }); }
    if (d.reason) { st.logReason = d.reason; refresh(); }
    if (d.tfilter) { st.tradeFilter = d.tfilter; refresh(); }
  });
  // search boxes (wait a moment after typing before searching)
  $("#app").addEventListener("input", (e) => {
    if (e.target.id === "oq") { st.orderQ = e.target.value; clearTimeout(e.target._t); e.target._t = setTimeout(async () => { await refresh(); const i = $("#oq"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); }
    if (e.target.id === "iq") { st.invQ = e.target.value; clearTimeout(e.target._t); e.target._t = setTimeout(async () => { await refresh(); const i = $("#iq"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); }
    if (e.target.dataset.qty) { const c = $(`[data-cost="${e.target.dataset.qty}"]`); if (c) c.textContent = money((Number(e.target.value) || 0) * Number(e.target.dataset.unit)); }
  });
  // the Supplier online switch (SIMULATED outage for testing)
  $("#app").addEventListener("change", async (e) => { if (e.target.id === "sup") { await PH.api.setSupplierOnline(e.target.checked); toast(e.target.checked ? "Supplier back online (simulated)" : "Supplier switched off (simulated outage)"); refresh(); } });
  window.addEventListener("hashchange", route);
  route();
})();
