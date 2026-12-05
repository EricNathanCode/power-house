/* Product page: photo, specs, price. The quantity can't go above what's in stock. */
(async () => {
  const { $, esc, qs, money, ico, art, stockBadge, productRow, toast } = PH.ui;
  await PH.ui.storeHeader();
  let p;
  // load the product from the ?sku= in the address
  try { p = await PH.api.getProduct(qs("sku")); }
  catch (e) { $("#app").innerHTML = `<div class="card" style="text-align:center;padding:40px"><h2>Product not found</h2><p class="muted">It may have been removed.</p><a class="btn p" href="products.html">Browse products</a></div>`; PH.ui.storeFooter(); return; }
  document.title = p.name + " · Power House";
  const catName = { part: "PC Parts", accessory: "Accessories", prebuilt: "Prebuilt PCs" }[p.category];
  // "You may also need": other products from the same category
  const related = (await PH.api.listProducts({ category: p.category })).filter((x) => x.sku !== p.sku).sort((a, b) => (b.type === p.type) - (a.type === p.type)).slice(0, 8);
  const inCart = () => (PH.cart.get().find((x) => x.sku === p.sku) || {}).qty || 0;
  // how many more you can add = stock minus what's already in your cart
  const maxQty = () => Math.max(0, p.stock - inCart());
  let qty = Math.min(1, maxQty());

  $("#app").innerHTML = `
    <div class="small muted mono"><a href="index.html">Home</a> / <a href="products.html?category=${p.category}">${catName}</a> / ${esc(p.type)}</div>
    <div class="row start stack-md" style="margin-top:18px;gap:40px">
      <div class="grow"><div class="hud-frame stage-box hud-grid"><div class="hud-ghost" aria-hidden="true" style="left:16px;bottom:-10px;font-size:clamp(70px,10vw,150px)">${esc(p.type)}</div><div class="hud-cross" style="left:14px;top:14px"></div><div class="hud-cross" style="right:14px;bottom:14px"></div><div class="art" style="height:clamp(220px,32vw,420px);background:transparent;view-transition-name:art-${p.sku.replace(/[^a-zA-Z0-9]/g, "")}">${art(p.art, p.name)}</div></div><p class="small muted mono">FILE · ${esc(p.sku)} · ${p.photo ? "product photo" : "drawing for the demo, sample product"}</p></div>
      <div style="width:min(520px,100%)">
        <div>${stockBadge(p)} ${p.stock > 0 ? `<span class="small muted" style="margin-left:6px">${p.stock} available</span>` : ""}</div>
        <div class="hud-eyebrow" style="margin-top:14px">${esc(catName)} // ${esc(p.type)}</div>
        <h1 class="bracket" style="font-size:clamp(30px,3.6vw,46px);margin-top:8px">${esc(p.name)}</h1>
        <div class="row keep wrapflex" style="gap:8px;margin-top:10px"><span class="tag"><b>SKU</b><span>${esc(p.sku)}</span></span><span class="tag"><b>Condition</b><span>${p.condition === "used" ? "Used, inspected" : "Brand new"}</span></span></div>
        <div class="price" style="font-size:40px;margin:14px 0">${money(p.price)}</div>
        <div class="field" style="margin-bottom:0"><span class="lab">Quantity</span>
          <div class="row keep center" style="gap:12px"><button class="btn icon" id="minus" aria-label="Less">${ico("minus")}</button><b id="qty" style="min-width:28px;text-align:center;font-size:20px">${qty}</b><button class="btn icon" id="plus" aria-label="More">${ico("plus")}</button><span class="small muted" id="qtyhelp"></span></div></div>
        <div class="actions"><button class="btn p grow" id="add" data-hold title="Press and hold to add">${ico("cart", 18, "currentColor")}Add to cart</button><button class="btn" id="buy">Buy now</button></div>
        ${p.description ? `<div class="card" style="margin-top:28px"><h3>About this product</h3><p class="pdesc">${esc(p.description)}</p></div>` : ""}
        <div class="card" style="margin-top:${p.description ? 16 : 28}px"><h3>Specs</h3>${Object.entries(p.specs || {}).map(([k, v]) => `<div class="leader"><b>${esc(k)}</b><span class="fill"></span><span>${esc(v)}</span></div>`).join("") || '<p class="muted">No specs yet.</p>'}</div>
        <div class="small muted" style="margin-top:14px">${ico("bolt", 16)} Stock is checked again when you place the order, so two people can't buy the last one.</div>
      </div>
    </div>
    <section class="card" id="reviews" style="margin-top:28px" aria-label="Ratings and reviews"></section>
    ${related.length ? `<section class="carousel" aria-label="You may also need"><div class="head"><h3>You may also need</h3><div class="arrows"><button class="btn icon sm" data-prev aria-label="Previous products">${ico("chev", 18).replace("<svg", '<svg style="transform:rotate(180deg)"')}</button><button class="btn icon sm" data-next aria-label="More products">${ico("chev", 18)}</button></div></div><div class="track">${related.map(PH.ui.productCard).join("")}</div></section>` : ""}`;

  // keep the quantity between 1 and the max, and update the buttons
  function sync() {
    const m = maxQty();
    if (qty > m) qty = m;
    if (qty < 1 && m > 0) qty = 1;
    $("#qty").textContent = qty;
    $("#minus").disabled = qty <= 1;
    $("#plus").disabled = qty >= m;
    $("#add").disabled = $("#buy").disabled = m <= 0;
    $("#qtyhelp").textContent = p.stock <= 0 ? "Out of stock" : m <= 0 ? "All available units are in your cart" : `Up to ${m}${inCart() ? ` more (you have ${inCart()} in your cart)` : ""}`;
  }
  const tick = (dir) => { const q = $("#qty"); q.classList.remove("tick-up", "tick-down"); void q.offsetWidth; q.classList.add(dir > 0 ? "tick-up" : "tick-down"); };
  $("#minus").onclick = () => { qty--; sync(); tick(-1); };
  $("#plus").onclick = () => { qty++; sync(); tick(1); };
  // press and hold to add to cart; a plain click while logged out opens the log-in dialog (shared handler in ui.js)
  $("#add").addEventListener("hold:done", () => { PH.cart.add(p.sku, qty); PH.ui.holdResult($("#add"), true); toast(`Added ${qty} × ${p.name} to your cart`); qty = 1; sync(); });
  $("#buy").onclick = async () => { if (await PH.ui.needLogin()) return; PH.cart.add(p.sku, qty); location.href = "checkout.html"; }; // Buy now = add + go straight to checkout
  document.addEventListener("cart:change", sync);
  sync();

  // ratings and reviews: average + list for everyone; logged-in customers can rate (the API checks they received it)
  const stars = (n) => `<span class="stars" role="img" aria-label="${n} out of 5 stars">${"★".repeat(n)}${"☆".repeat(5 - n)}</span>`;
  async function drawReviews() {
    let r;
    try { r = await PH.api.reviews(p.sku); } catch (e) { $("#reviews").remove(); return; } // reviews can't load: hide the section, the rest of the page still works
    const mine = r.reviews.find((x) => x.mine) || {};
    const back = encodeURIComponent(location.pathname.split("/").pop() + location.search);
    $("#reviews").innerHTML = `<h3>Ratings and reviews</h3>
      <p style="margin:8px 0 16px">${r.count ? `${stars(Math.round(r.average))} <b>${r.average}</b> out of 5 · ${r.count} review${r.count > 1 ? "s" : ""}` : '<span class="muted">No reviews yet.</span>'}</p>
      ${PH.session.customerId() ? `<form id="rf" novalidate>
        <fieldset class="star-pick"><legend class="lab">${mine.stars ? "Your rating" : "Rate this product"}</legend>
          ${[5, 4, 3, 2, 1].map((n) => `<input type="radio" class="sr-only" name="stars" id="s${n}" value="${n}" ${mine.stars === n ? "checked" : ""}><label for="s${n}" title="${n} star${n > 1 ? "s" : ""}">★<span class="sr-only">${n} star${n > 1 ? "s" : ""}</span></label>`).join("")}
        </fieldset>
        <div class="field"><label for="rc">Comment (optional)</label><textarea id="rc" maxlength="500" placeholder="What did you like or not like?">${esc(mine.comment || "")}</textarea></div>
        <button class="btn p">${mine.stars ? "Update my review" : "Post review"}</button></form>`
      : `<p class="small muted"><a href="login.html?next=${back}">Log in</a> to rate a product you received.</p>`}
      ${r.reviews.map((x) => `<div class="review"><div>${stars(x.stars)} <b>${esc(x.name)}</b> <span class="small muted">${PH.ui.date(x.at)}</span></div>${x.comment ? `<p>${esc(x.comment)}</p>` : ""}</div>`).join("")}`;
    if (!$("#rf")) return;
    $("#rf").onsubmit = async (e) => {
      e.preventDefault();
      const pick = $("#rf input[name=stars]:checked");
      if (!pick) { toast("Pick 1 to 5 stars first.", true); return; }
      const btn = $("#rf button"); PH.ui.busy(btn, true, "Posting…");
      try { await PH.api.addReview(p.sku, Number(pick.value), $("#rc").value); toast("Thanks for your review!"); drawReviews(); }
      catch (x) { PH.ui.busy(btn, false); toast(PH.ui.errorText(x), true); }
    };
  }
  drawReviews();
  PH.ui.storeFooter();
})();
