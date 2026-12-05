/* Power House motion (animations).
   The store has more movement; the staff dashboard stays calm so it's fast to work in.
   - Scroll reveal: opacity + translateY + blur, once, staggered. Elements already on screen after an action appear instantly
     (staff tables redraw after every click, so they must not re-animate).
   - Ticker: "live from the warehouse" strip moving right to left, never stops (only the reduce-motion setting turns it off).
   - Carousels: native swipe/scroll-snap + arrow buttons + mouse drag.
   - Scroll progress bar + header shadow once you scroll.
   - Big titles: a yellow colour band sweeps through the letters left to right, once. More animation in style.css ("Moving parts").
   Everything turns off with prefers-reduced-motion. */
(function () {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const calm = () => reduce.matches;
  const SEL = [".wrap > .card", ".wrap > section", ".wrap > .row > *", ".wrap > .row > section > *", ".pcard", ".prow", ".tiles > *", ".cats > *",
    ".kpis > *", ".wrap > h3", ".table-card", ".stack > *", "article.card", ".wrap > .marquee", ".wrap > .carousel", ".hud-sec .reveal", ".hud-sec > .carousel"].join(",");
  const SKIP = ".overlay, .toasts, .dd, .nav, .tabbar, .foot, .track .pcard, .hud-rail, .show-list";
  const bootAt = performance.now();
  const seen = new WeakSet();

  /* ---------- scroll reveal ---------- */
  const io = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { play(e.target); io.unobserve(e.target); } });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }) : null;

  const waiting = [];
  document.addEventListener("ph:ready", () => waiting.splice(0).forEach((el, i) => setTimeout(() => play(el), 120 + i * 20)));
  // show one element (adds the "in" class that starts its animation)
  function play(el) {
    if (document.documentElement.classList.contains("ph-loading")) { waiting.push(el); return; }
    el.classList.add("in");
    el.querySelectorAll("[data-count]").forEach(countUp);
    setTimeout(() => el.classList.remove("rv"), 1800); // clean up so hover/press transforms work normally
  }
  function onScreen(el) { const r = el.getBoundingClientRect(); return r.top < innerHeight * 0.92 && r.bottom > 0; }

  // find the elements that should fade in when you scroll to them
  function scan(root) {
    if (calm() || !io) return;
    const initial = performance.now() - bootAt < 1500; // first paint of the page
    const groups = new Map();
    root.querySelectorAll(SEL).forEach((el) => {
      if (seen.has(el) || el.closest(SKIP)) return;
      seen.add(el);
      if (!initial && onScreen(el)) return; // redraw after a click: show instantly
      el.classList.add("rv");
      const p = el.parentElement; const i = groups.get(p) || 0; groups.set(p, i + 1);
      el.style.setProperty("--d", Math.min(i, 6) * 60 + "ms"); // stagger siblings, capped
      io.observe(el);
    });
  }

  /* ---------- count-up numbers (rare: first view only) ---------- */
  function countUp(el) {
    const to = Number(el.dataset.count); if (!isFinite(to)) return;
    const money = el.hasAttribute("data-money"), start = performance.now(), dur = 900;
    const fmt = (n) => (money ? "₱" : "") + Math.round(n).toLocaleString("en-PH");
    const step = (t) => { const k = Math.min(Math.max((t - start) / dur, 0), 1); const e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(to * e); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    setTimeout(() => (el.textContent = fmt(to)), dur + 150); // always end on the real number, even if frames were paused
  }

  /* ---------- title sweep: a yellow band of colour runs through the letters left to right, then is gone. Once per title ---------- */
  const sio = "IntersectionObserver" in window ? new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return; sio.unobserve(e.target);
    if (document.documentElement.classList.contains("ph-loading")) document.addEventListener("ph:ready", () => setTimeout(() => sweep(e.target), 150), { once: true });
    else sweep(e.target);
  }), { threshold: 0.3 }) : null;
  function sweep(el) {
    el.style.setProperty("--tc", getComputedStyle(el).color); // the title's own colour on both sides of the band
    el.classList.add("title-sweep");
    const done = () => el.classList.remove("title-sweep");
    el.addEventListener("animationend", done, { once: true });
    setTimeout(done, 1600); // never leave the text see-through
  }
  function titles(root) {
    if (calm() || !sio) return;
    root.querySelectorAll(".hud-title, .page-title").forEach((el) => { if (el.dataset.sw) return; el.dataset.sw = "1"; sio.observe(el); });
  }

  /* ---------- ticker (left ← right) ---------- */
  function ticker(el) {
    if (el.dataset.ready) return; el.dataset.ready = "1";
    const track = el.querySelector(".marquee-track");
    track.innerHTML += track.innerHTML.replace(/<span /g, '<span aria-hidden="true" '); // second copy for a seamless loop
  }

  /* ---------- carousel (swipe, arrows, drag) ---------- */
  function carousel(el) {
    if (el.dataset.ready) return; el.dataset.ready = "1";
    const track = el.querySelector(".track"), prev = el.querySelector("[data-prev]"), next = el.querySelector("[data-next]");
    const update = () => {
      if (prev) prev.disabled = track.scrollLeft <= 4;
      if (next) next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    };
    const go = (dir) => track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: calm() ? "auto" : "smooth" });
    if (prev) prev.addEventListener("click", () => go(-1));
    if (next) next.addEventListener("click", () => go(1));
    track.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
    // mouse drag (touch already scrolls natively)
    let down = false, x0 = 0, s0 = 0, moved = false;
    track.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" || e.button !== 0 || e.target.closest("button")) return; down = true; moved = false; x0 = e.clientX; s0 = track.scrollLeft; });
    // drag mode starts only once the mouse really moves, so a plain click still reaches the card (bug fix 2026-11-07)
    window.addEventListener("pointermove", (e) => { if (!down) return; const dx = e.clientX - x0; if (!moved && Math.abs(dx) > 4) { moved = true; track.classList.add("dragging"); } if (moved) track.scrollLeft = s0 - dx; });
    window.addEventListener("pointerup", () => { if (!down) return; down = false; track.classList.remove("dragging"); });
    track.addEventListener("click", (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    update();
  }

  /* ---------- scroll progress + header shadow ---------- */
  function chrome() {
    const bar = document.createElement("div"); bar.className = "scroll-progress"; bar.setAttribute("aria-hidden", "true");
    document.body.appendChild(bar);
    let ticking = false;
    const tick = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      bar.style.transform = `scaleX(${max > 0 ? Math.min(scrollY / max, 1) : 0})`;
      const nav = document.querySelector(".nav"); if (nav) nav.classList.toggle("scrolled", scrollY > 8);
      ticking = false;
    };
    addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(tick); } }, { passive: true });
    tick();
  }

  /* ---------- cart count bump (feedback when you add something) ---------- */
  document.addEventListener("cart:change", () => {
    if (calm()) return;
    document.querySelectorAll(".cart-btn").forEach((b) => { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); });
  });

  /* ---------- added to cart: a yellow chip flies from the button to the cart, so you see where it went ---------- */
  document.addEventListener("hold:done", (e) => {
    const cart = [...document.querySelectorAll(".cart-btn, .tabbar a[href='cart.html']")].find((c) => c.offsetParent !== null);
    if (calm() || !cart || !e.target.getBoundingClientRect) return;
    const a = e.target.getBoundingClientRect(), b = cart.getBoundingClientRect();
    const chip = document.createElement("div"); chip.className = "fly-chip"; chip.setAttribute("aria-hidden", "true");
    chip.style.left = a.left + a.width / 2 - 9 + "px"; chip.style.top = a.top + a.height / 2 - 9 + "px";
    document.body.appendChild(chip);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
    chip.animate([{ transform: "translate(0,0) scale(1)", opacity: 1 }, { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 60}px) scale(1.3)`, opacity: 1, offset: 0.5 }, { transform: `translate(${dx}px, ${dy}px) scale(.4)`, opacity: 0.2 }],
      { duration: 620, easing: "cubic-bezier(.65,0,.35,1)" }).onfinish = () => chip.remove();
  });

  // turn on all the effects inside one part of the page
  function enhance(root) {
    root.querySelectorAll(".marquee").forEach(ticker);
    root.querySelectorAll(".carousel").forEach(carousel);
    titles(root);
    scan(root);
  }
  // when a page draws new content (e.g. after a click), add the effects to it too
  const mo = new MutationObserver((list) => {
    const roots = new Set();
    for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1) roots.add(n.parentElement || n); });
    roots.forEach(enhance);
  });
  document.addEventListener("DOMContentLoaded", () => {
    chrome();
    enhance(document.body);
    mo.observe(document.body, { childList: true, subtree: true });
  });
  PH.motion = { scan, countUp };
})();
