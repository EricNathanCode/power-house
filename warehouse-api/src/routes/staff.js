/* Staff Portal API. Every route except login needs a staff login: hiding buttons on the page is not enough.
   Orders · Inventory · Low stock · Supplier reorders (SIMULATED supplier) · Trade-ins · Stock log */
const express = require("express");
const bcrypt = require("bcryptjs");
const { prisma } = require("../db");
const { ApiError, route, notFound, conflict } = require("../lib/errors");
const { requireStaff, regenerate } = require("../lib/auth");
const { nextId, logMovement } = require("../lib/ids");
const check = require("../lib/check");
const fmt = require("../lib/format");
const orders = require("../services/orders");
const tradeIns = require("../services/tradeIns");
const { readImage, imageFrom } = require("../lib/images");

const r = express.Router();
// how long a database transaction may take (Neon can be slow to wake up)
const TX = { timeout: 20000, maxWait: 10000 };
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password-1", 10);

/* ---------- login ---------- */

/* POST /api/staff/login  { username, password } */
r.post("/login", route(async (req, res) => {
  const username = String(req.body.username || "").trim();
  const s = username ? await prisma.staff.findUnique({ where: { username } }) : null;
  const ok = await bcrypt.compare(String(req.body.password || ""), s ? s.passwordHash : DUMMY_HASH);
  if (!s || !ok) throw new ApiError(401, "BAD_LOGIN", "Wrong username or password.");
  // remember who is logged in (used for "approved by" and the order history)
  req.session.staff = s.username;
  await regenerate(req);
  res.json({ username: s.username });
}));

r.post("/logout", (req, res) => { delete req.session.staff; res.json({ ok: true }); });

/* GET /api/staff/me -> { username } or null */
r.get("/me", (req, res) => res.json(req.session.staff ? { username: req.session.staff } : null));

r.use(requireStaff); // ---- everything below needs a staff login ----

/* ---------- orders ---------- */

/* GET /api/staff/orders?customerId=CUST-001  (newest first) */
r.get("/orders", route(async (req, res) => {
  const where = req.query.customerId ? { customerId: String(req.query.customerId) } : {};
  const list = await prisma.order.findMany({ where, include: fmt.ORDER_INCLUDE, orderBy: { createdAt: "desc" } });
  res.json(list.map(fmt.order));
}));

/* PUT /api/staff/orders/:id/status  { status: "Packing" }  (forward one step at a time) */
r.put("/orders/:id/status", route(async (req, res) => res.json(await orders.setStatus(req.params.id, req.body.status, req.session.staff))));

/* PUT /api/staff/orders/:id/cancel  (only before Shipping; stock goes back) */
r.put("/orders/:id/cancel", route(async (req, res) => res.json(await orders.cancelOrder(req.params.id, req.session.staff, { asStaff: true }))));

/* ---------- inventory ---------- */

/* GET /api/staff/products  (with target stock + low flag) */
r.get("/products", route(async (req, res) => {
  const list = await prisma.product.findMany({ include: { supplierProduct: true }, orderBy: { createdAt: "asc" } });
  res.json(list.map((p) => ({
    ...fmt.product(p), targetStock: fmt.targetStock(p), targetLevel: p.targetLevel, low: !p.archived && fmt.isLow(p),
    supplier: p.supplierProduct ? { supplierSku: p.supplierProduct.supplierSku, unitPrice: p.supplierProduct.unitPrice, minOrderQty: p.supplierProduct.minOrderQty } : null
  })));
}));

/* target stock: a whole number, or empty / null = automatic (3 x low level). It must be above the low-stock level. */
// turns the typed target into a number, or null for automatic
const targetFrom = (v) => (v === undefined || v === null || v === "" ? null : check.int(v, "Target stock", { min: 1, max: 100_000 }));
function targetAboveLow(target, low) {
  if (target !== null && target !== undefined && target <= low) throw new ApiError(400, "BAD_INPUT", `Target stock must be above the low-stock level (${low}).`, { field: "Target stock" });
}

/* POST /api/staff/products  { sku, name, category, type, price, lowStockLevel, stock, specs?, description? } */
r.post("/products", route(async (req, res) => {
  const b = req.body;
  const data = {
    sku: check.sku(b.sku), name: check.text(b.name, "Name", { min: 2, max: 120 }),
    category: check.oneOf(b.category, "Category", ["part", "accessory", "prebuilt"]), type: check.text(b.type, "Type", { min: 2, max: 60 }),
    price: check.int(b.price, "Price", { min: 1, max: 10_000_000 }), lowStockLevel: check.int(b.lowStockLevel ?? 0, "Low-stock level", { min: 0, max: 100_000 }),
    stock: check.int(b.stock ?? 0, "Starting stock", { min: 0, max: 100_000 }), condition: "new", art: "box",
    specs: b.specs === undefined ? [] : check.specs(b.specs),
    targetLevel: targetFrom(b.targetLevel),
    description: b.description ? check.text(b.description, "Description", { min: 0, max: 2000 }) : ""
  };
  targetAboveLow(data.targetLevel, data.lowStockLevel);
  const old = await prisma.product.findUnique({ where: { sku: data.sku } });
  // no two products with the same SKU
  if (old) throw conflict("SKU_TAKEN", old.archived ? "That SKU belongs to a hidden product. Restore it in Inventory (Hidden) instead." : "That SKU already exists.");
  await prisma.$transaction(async (tx) => {
    await tx.product.create({ data });
    // starting stock goes into the stock log too
    if (data.stock > 0) await logMovement(tx, data.sku, data.stock, "restock", "new product");
  }, TX);
  res.status(201).json(true);
}));

/* PUT /api/staff/products/:sku  { name, type, price, lowStockLevel, specs, description, archived }  (stock only changes through restock, orders, deliveries) */
r.put("/products/:sku", route(async (req, res) => {
  const p = await prisma.product.findUnique({ where: { sku: req.params.sku } });
  if (!p) throw notFound(`Product ${req.params.sku} not found`);
  const b = req.body, data = {};
  // only change the fields that were sent
  if (b.name !== undefined) data.name = check.text(b.name, "Name", { min: 2, max: 120 });
  if (b.type !== undefined) data.type = check.text(b.type, "Type", { min: 2, max: 60 });
  if (b.price !== undefined) data.price = check.int(b.price, "Price", { min: 1, max: 10_000_000 });
  if (b.lowStockLevel !== undefined) data.lowStockLevel = check.int(b.lowStockLevel, "Low-stock level", { min: 0, max: 100_000 });
  if (b.specs !== undefined) data.specs = check.specs(b.specs); // staff only: this whole router needs a staff login
  if (b.description !== undefined) data.description = typeof b.description === "string" && b.description.trim() ? check.text(b.description, "Description", { min: 0, max: 2000 }) : "";
  if (b.archived !== undefined) data.archived = b.archived === true; // false = put a hidden product back on the store
  if (b.targetLevel !== undefined) data.targetLevel = targetFrom(b.targetLevel);
  targetAboveLow(data.targetLevel !== undefined ? data.targetLevel : p.targetLevel, data.lowStockLevel ?? p.lowStockLevel);
  await prisma.product.update({ where: { sku: p.sku }, data });
  res.json(true);
}));

/* DELETE /api/staff/products/:sku
   Never sold, reordered or traded in -> deleted for good.
   Already in an order, purchase order or trade-in -> hidden from the store instead, so those records stay correct.
   -> { deleted: true } or { archived: true } */
r.delete("/products/:sku", route(async (req, res) => {
  const result = await prisma.$transaction(async (tx) => {
    const p = await tx.product.findUnique({ where: { sku: req.params.sku }, include: { _count: { select: { orderItems: true, purchaseOrders: true, fromTradeIns: true } } } });
    if (!p) throw notFound(`Product ${req.params.sku} not found`);
    // count how many records use this product
    const used = p._count.orderItems + p._count.purchaseOrders + p._count.fromTradeIns;
    if (used > 0) {
      await tx.product.update({ where: { sku: p.sku }, data: { archived: true } });
      return { archived: true };
    }
    await tx.stockMovement.deleteMany({ where: { sku: p.sku } }); // only hand restocks are left for a product that was never sold
    await tx.supplierProduct.deleteMany({ where: { sku: p.sku } });
    await tx.product.delete({ where: { sku: p.sku } }); // the photo goes with it (cascade)
    return { deleted: true };
  }, TX);
  res.json(result);
}));

/* PUT /api/staff/products/:sku/image  body = the image file itself (JPEG, PNG or WebP, up to 3 MB).
   The dashboard shrinks photos before sending, so they are usually under 200 KB. */
r.put("/products/:sku/image", readImage, route(async (req, res) => {
  const { mime, data } = imageFrom(req);
  const p = await prisma.product.findUnique({ where: { sku: req.params.sku } });
  if (!p) throw notFound(`Product ${req.params.sku} not found`);
  const at = new Date();
  await prisma.$transaction([
    prisma.productImage.upsert({ where: { sku: p.sku }, create: { sku: p.sku, mime, data }, update: { mime, data } }),
    prisma.product.update({ where: { sku: p.sku }, data: { imageAt: at } })
  ]);
  res.json(fmt.product({ ...p, imageAt: at }));
}));

/* DELETE /api/staff/products/:sku/image  -> back to the drawing */
r.delete("/products/:sku/image", route(async (req, res) => {
  const p = await prisma.product.findUnique({ where: { sku: req.params.sku } });
  if (!p) throw notFound(`Product ${req.params.sku} not found`);
  await prisma.$transaction([
    prisma.productImage.deleteMany({ where: { sku: p.sku } }),
    prisma.product.update({ where: { sku: p.sku }, data: { imageAt: null } })
  ]);
  res.json(true);
}));

/* POST /api/staff/products/:sku/restock  { qty }  (count fix or local purchase) */
r.post("/products/:sku/restock", route(async (req, res) => {
  const qty = check.int(req.body.qty, "Quantity", { min: 1, max: 100_000 });
  await prisma.$transaction(async (tx) => {
    const p = await tx.product.findUnique({ where: { sku: req.params.sku } });
    if (!p) throw notFound(`Product ${req.params.sku} not found`);
    await tx.product.update({ where: { sku: p.sku }, data: { stock: { increment: qty } } });
    await logMovement(tx, p.sku, qty, "restock", "manual");
  }, TX);
  res.json(true);
}));

/* GET /api/staff/low-stock  (each product has its own low level; we suggest how many to reorder) */
r.get("/low-stock", route(async (req, res) => {
  const [list, open] = await Promise.all([
    prisma.product.findMany({ where: { archived: false }, include: { supplierProduct: true }, orderBy: { createdAt: "asc" } }),
    prisma.purchaseOrder.findMany({ where: { status: { not: "DELIVERED" } }, orderBy: { poNumber: "asc" } })
  ]);
  res.json(list.filter(fmt.isLow).map((p) => {
    const sup = p.supplierProduct;
    const po = open.find((x) => x.sku === p.sku);
    return {
      ...fmt.product(p), targetStock: fmt.targetStock(p),
      supplier: sup ? { supplierSku: sup.supplierSku, sku: sup.sku, unitPrice: sup.unitPrice, minOrderQty: sup.minOrderQty } : null,
      // suggested reorder = enough to reach the target, but not below the supplier minimum
      suggestedQty: sup ? Math.max(sup.minOrderQty, fmt.targetStock(p) - p.stock) : null,
      openPo: po ? po.poNumber : null
    };
  }));
}));

/* GET /api/staff/stock-movements  (newest first) */
r.get("/stock-movements", route(async (req, res) => {
  const list = await prisma.stockMovement.findMany({ orderBy: [{ at: "desc" }, { id: "desc" }], take: 500 });
  res.json(list.map(fmt.movement));
}));

/* ---------- supplier reorders (the supplier is SIMULATED / fictional) ---------- */

// is the fake supplier switched on? (staff can switch it off to test the "supplier unavailable" case)
async function supplierOnline() {
  const s = await prisma.setting.findUnique({ where: { key: "supplierOnline" } });
  return !s || s.value !== false;
}

/* GET /api/staff/purchase-orders  (newest first) */
r.get("/purchase-orders", route(async (req, res) => {
  const list = await prisma.purchaseOrder.findMany({ orderBy: { poNumber: "desc" } });
  res.json(list.map(fmt.purchaseOrder));
}));

/* POST /api/staff/purchase-orders  { sku, qty, unitPrice? }  -> sent to the SIMULATED supplier
   Staff can reorder ANY product in the inventory (not only low ones).
   Not in the supplier's catalog yet (e.g. a new real product) -> unitPrice is required, and the product is added to the
   catalog with that price and a minimum of 1. Already listed -> a unitPrice sent here becomes the new agreed price. */
r.post("/purchase-orders", route(async (req, res) => {
  // supplier is off -> refuse the reorder
  if (!(await supplierOnline())) throw new ApiError(503, "SUPPLIER_DOWN", "Supplier unavailable (simulated). Try again later.");
  const product = await prisma.product.findUnique({ where: { sku: String(req.body.sku || "") }, include: { supplierProduct: true } });
  if (!product) throw notFound("Pick a product from the inventory.");
  if (product.archived) throw conflict("HIDDEN_PRODUCT", "This product is hidden from the store. Restore it before reordering.");
  // used items can't be reordered, they only come from customers
  if (product.condition === "used") throw new ApiError(400, "USED_ITEM", "Used items come from trade-ins (Sell to Us), not from the supplier.");
  let sup = product.supplierProduct;
  const price = req.body.unitPrice === undefined || req.body.unitPrice === null || req.body.unitPrice === "" ? null : check.int(req.body.unitPrice, "Unit cost", { min: 1, max: 10_000_000 });
  if (!sup && price === null) throw new ApiError(400, "NO_SUPPLIER", "This product isn't in the supplier's catalog yet. Enter the unit cost you agreed with the supplier.");
  // the supplier has a minimum order per product
  const min = sup ? sup.minOrderQty : 1;
  if (!Number.isInteger(req.body.qty) || req.body.qty < min) throw new ApiError(400, "BELOW_MIN", `The supplier minimum is ${min}.`);
  const qty = check.int(req.body.qty, "Quantity", { min, max: 100_000 });
  const poNumber = await prisma.$transaction(async (tx) => {
    // new product for the supplier -> add it to the supplier's catalog first
    if (!sup) sup = await tx.supplierProduct.create({ data: { supplierSku: await freeSupplierSku(tx, product.sku), sku: product.sku, unitPrice: price, minOrderQty: 1 } });
    else if (price !== null && price !== sup.unitPrice) sup = await tx.supplierProduct.update({ where: { sku: product.sku }, data: { unitPrice: price } });
    const id = await nextId(tx, "PO");
    await tx.purchaseOrder.create({ data: { poNumber: id, sku: sup.sku, supplierSku: sup.supplierSku, qty, unitPrice: sup.unitPrice, status: "CONFIRMED", approvedBy: req.session.staff } });
    return id;
  }, TX);
  res.status(201).json({ poNumber });
}));

/* the supplier's own code for a product we add to its catalog: "SUP-" + our SKU (made unique if needed) */
async function freeSupplierSku(tx, sku) {
  const base = ("SUP-" + sku).slice(0, 40);
  for (let n = 1; ; n++) {
    const code = n === 1 ? base : `${base}-${n}`;
    if (!(await tx.supplierProduct.findUnique({ where: { supplierSku: code } }))) return code;
  }
}

/* PUT /api/staff/purchase-orders/:po/ship  (SIMULATED supplier step) */
r.put("/purchase-orders/:po/ship", route(async (req, res) => {
  const u = await prisma.purchaseOrder.updateMany({ where: { poNumber: req.params.po, status: "CONFIRMED" }, data: { status: "SHIPPED", shippedAt: new Date() } });
  if (u.count === 0) throw conflict("BAD_STEP", "Only confirmed orders can be marked shipped.");
  res.json(true);
}));

/* PUT /api/staff/purchase-orders/:po/receive  -> stock goes up */
r.put("/purchase-orders/:po/receive", route(async (req, res) => {
  await prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { poNumber: req.params.po } });
    if (!po) throw notFound("Purchase order not found.");
    const u = await tx.purchaseOrder.updateMany({ where: { poNumber: po.poNumber, status: { not: "DELIVERED" } }, data: { status: "DELIVERED", deliveredAt: new Date() } });
    if (u.count === 0) throw conflict("BAD_STEP", "This delivery was already received.");
    // the delivery arrived: add it to our stock and write it in the stock log
    await tx.product.update({ where: { sku: po.sku }, data: { stock: { increment: po.qty } } });
    await logMovement(tx, po.sku, po.qty, "supplier", po.poNumber);
  }, TX);
  res.json(true);
}));

/* PUT /api/staff/settings/supplier  { online: true | false }  (demo switch for the SIMULATED supplier) */
r.put("/settings/supplier", route(async (req, res) => {
  const online = !!req.body.online;
  await prisma.setting.upsert({ where: { key: "supplierOnline" }, update: { value: online }, create: { key: "supplierOnline", value: online } });
  res.json(true);
}));

/* ---------- trade-ins ---------- */

// all trade-ins (newest first) and the staff actions on them: offer, reject, receive, add to stock
r.get("/trade-ins", route(async (req, res) => {
  const list = await prisma.tradeIn.findMany({ include: fmt.TRADE_INCLUDE, orderBy: { createdAt: "desc" } });
  res.json(list.map(fmt.tradeIn));
}));
r.put("/trade-ins/:id/offer", route(async (req, res) => res.json(await tradeIns.sendOffer(req.params.id, req.body.amount))));
r.put("/trade-ins/:id/reject", route(async (req, res) => res.json(await tradeIns.reject(req.params.id, req.body.note))));
r.put("/trade-ins/:id/receive", route(async (req, res) => res.json(await tradeIns.markReceived(req.params.id))));
r.put("/trade-ins/:id/to-stock", route(async (req, res) => res.json(await tradeIns.addToStock(req.params.id, req.body.price))));

module.exports = r;
