/* Database rows -> the JSON the website already understands (same shapes as the mock in shared/js/api.js).
   The database uses fixed codes (OUT_FOR_DELIVERY); people see labels ("Out for Delivery"). */

// order status codes in the database -> the words people see
const ORDER_LABEL = { PLACED: "Placed", PACKING: "Packing", SHIPPING: "Shipping", OUT_FOR_DELIVERY: "Out for Delivery", RECEIVED: "Received", CANCELLED: "Cancelled" };
const ORDER_CODE = Object.fromEntries(Object.entries(ORDER_LABEL).map(([k, v]) => [v, k]));
const ORDER_STEPS = ["PLACED", "PACKING", "SHIPPING", "OUT_FOR_DELIVERY", "RECEIVED"]; // forward one step at a time

// same idea for trade-ins and item condition
const TRADE_LABEL = { UNDER_REVIEW: "Under review", OFFER_SENT: "Offer sent", ACCEPTED: "Accepted", DECLINED: "Declined", REJECTED: "Rejected", RECEIVED: "Received", IN_STOCK: "In stock" };
const CONDITION_LABEL = { LIKE_NEW: "Like new", GOOD: "Good", FAIR: "Fair" };
const CONDITION_CODE = Object.fromEntries(Object.entries(CONDITION_LABEL).map(([k, v]) => [v, k]));
const OFFER_PCT = { LIKE_NEW: 0.6, GOOD: 0.45, FAIR: 0.3 }; // suggested trade-in offer = this % of our price for that kind of item
const TRADE_CATEGORY_LABEL = { part: "PC Parts", accessory: "Accessories", prebuilt: "Prebuilt PC" };
const TRADE_CATEGORY_CODE = Object.fromEntries(Object.entries(TRADE_CATEGORY_LABEL).map(([k, v]) => [v, k]));

/* times go out as Philippine time with the offset, e.g. "2026-11-06T08:30:00+08:00" */
function phTime(d) {
  if (!d) return null;
  return new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 19) + "+08:00";
}

// target = the "full" level a reorder fills up to. Staff can set it per product; empty = automatic 3 x low level.
const autoTarget = (low) => Math.max(low * 3, low + 1);
const targetStock = (p) => (p.targetLevel ?? autoTarget(p.lowStockLevel));
const isLow = (p) => p.lowStockLevel > 0 && p.stock <= p.lowStockLevel;

// the functions below turn one database row into the JSON the website uses
const product = (p) => ({
  sku: p.sku, name: p.name, category: p.category, type: p.type, price: p.price, stock: p.stock,
  lowStockLevel: p.lowStockLevel, condition: p.condition, art: p.art,
  specs: Array.isArray(p.specs) ? Object.fromEntries(p.specs) : p.specs || {}, // always sent as { label: value }, in order
  description: p.description || "",
  // uploaded photo (path under /api; ?v= changes with every new photo, so browsers can keep it cached)
  image: p.imageAt ? `/products/${encodeURIComponent(p.sku)}/image?v=${p.imageAt.getTime()}` : null,
  ...(p.archived ? { archived: true } : {})
});

const customer = (c) => ({
  id: c.id, name: c.name, email: c.email, phone: c.phone,
  address: c.street ? { street: c.street, city: c.city, zip: c.zip } : null,
  since: phTime(c.createdAt).slice(0, 10)
});

const order = (o) => ({
  id: o.id, customerId: o.customerId,
  items: (o.items || []).map((i) => ({ sku: i.sku, name: i.name, qty: i.qty, price: i.price })),
  shipping: o.shipping, total: o.total, paymentMethod: o.paymentMethod, paymentRef: o.paymentRef,
  status: ORDER_LABEL[o.status], address: o.address, createdAt: phTime(o.createdAt),
  history: (o.history || []).map((h) => ({ status: ORDER_LABEL[h.status], at: phTime(h.at), by: h.by }))
});

const tradeIn = (t) => ({
  id: t.id, customerId: t.customerId, category: TRADE_CATEGORY_LABEL[t.category], type: t.type, brand: t.brand, model: t.model,
  condition: CONDITION_LABEL[t.condition], askingPrice: t.askingPrice, suggestedOffer: t.suggestedOffer, offer: t.offer,
  photos: t.photos, status: TRADE_LABEL[t.status], ...(t.note ? { note: t.note } : {}), ...(t.stockSku ? { stockSku: t.stockSku } : {}),
  createdAt: phTime(t.createdAt), history: (t.history || []).map((h) => ({ status: h.status, at: phTime(h.at) })),
  // the customer's photos of the item (paths under /api; only that customer and staff can open them)
  photoUrls: (t.photoFiles || []).map((p) => `/trade-ins/${encodeURIComponent(t.id)}/photos/${p.id}`)
});

const purchaseOrder = (p) => ({
  poNumber: p.poNumber, sku: p.sku, supplierSku: p.supplierSku, qty: p.qty, unitPrice: p.unitPrice, status: p.status,
  approvedBy: p.approvedBy, createdAt: phTime(p.createdAt), shippedAt: phTime(p.shippedAt), deliveredAt: phTime(p.deliveredAt)
});

// reviews show a short name only ("Test C."), never the email
const shortName = (n) => { const [f, l] = n.trim().split(/\s+/); return l ? `${f} ${l[0]}.` : f; }; // same as the website header
const review = (r, me) => ({ name: shortName(r.customer.name), stars: r.stars, comment: r.comment, at: phTime(r.createdAt), ...(r.customerId === me ? { mine: true } : {}) });

const movement = (m) => ({ id: m.id, sku: m.sku, change: m.change, reason: m.reason, refId: m.refId, at: phTime(m.at) });

// how related rows are loaded with an order / trade-in
const ORDER_INCLUDE = { items: { orderBy: { id: "asc" } }, history: { orderBy: [{ at: "asc" }, { id: "asc" }] } };
const TRADE_INCLUDE = { history: { orderBy: [{ at: "asc" }, { id: "asc" }] }, photoFiles: { select: { id: true }, orderBy: { id: "asc" } } };

module.exports = {
  ORDER_LABEL, ORDER_CODE, ORDER_STEPS, TRADE_LABEL, CONDITION_CODE, OFFER_PCT, TRADE_CATEGORY_CODE,
  ORDER_INCLUDE, TRADE_INCLUDE, phTime, targetStock, autoTarget, isLow,
  product, customer, order, tradeIn, purchaseOrder, movement, review
};
