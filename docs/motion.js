// Плавность Корзинки: выделение вкладки переезжает, экран въезжает, товары переезжают на новые места, картинка летит в окно.
// app.js каждый раз рисует экран заново, поэтому: before() запоминает, где что стояло, after() двигает новое со старого места.
// Длительности — как в Манге: вкладки 0,2 с, переезд 0,24 с, открытие 0,26 с, закрытие 0,19 с. Нажатий движение не держит.
window.MO = (() => {
  const EASE = "cubic-bezier(.22,.8,.3,1)";
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const moves = () => !calm.matches && !document.documentElement.classList.contains("still");
  const near = r => r.width > 0 && r.bottom > -100 && r.top < innerHeight + 100;
  const ORDER = { buy: 0, cat: 1, audit: 1.5, stock: 2, ny: 3 };
  const SEC = { g: 0, m: 1, p: 2 };
  const BARS = ".tabs,.viewsw,.seg,.nytabs,main .chips";
  const go = (el, k, duration, o) => el.animate(k, { duration, easing: EASE, ...o });

  // ---------- кто есть кто на экране ----------
  function keyed(main) {
    const m = new Map();
    main.querySelectorAll(".group").forEach(el => { const b = el.querySelector(".gtitle"); m.set("g:" + (b ? b.dataset.key : ""), el); });
    main.querySelectorAll(".row,.tile").forEach(el => { const b = el.querySelector("[data-id]"); if (b) m.set("i:" + b.dataset.id, el); });
    main.querySelectorAll(".nycard").forEach((el, i) => { const b = el.querySelector(".nyhd[data-id]"); m.set("c:" + (b ? b.dataset.id : i), el); });
    main.querySelectorAll(".nyrow").forEach(el => { const b = el.dataset.key ? el : el.querySelector("[data-id]"); if (b) m.set("r:" + (el.dataset.key || b.dataset.id + ":" + (b.dataset.k || "")), el); });
    return m;
  }
  const isRow = k => k[0] === "i" || k[0] === "r";
  const barKey = el => el.className + "|" + (el.getAttribute("aria-label") || "");
  const pressed = bar => bar.querySelector(':scope>[aria-pressed="true"]');

  // ---------- выделение вкладки ----------
  const box = b => ({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
  function sliderOf(bar) {
    let s = bar.querySelector(":scope>.slider");
    if (!s) { s = document.createElement("i"); s.className = "slider"; s.setAttribute("aria-hidden", "true"); bar.prepend(s); }
    return s;
  }
  function placeSliders(old) {
    document.querySelectorAll(BARS).forEach(bar => {
      const s = sliderOf(bar), b = pressed(bar), o = old && old.get(barKey(bar));
      if (!b || !b.offsetWidth) { s.style.opacity = 0; return; }
      const n = box(b);
      Object.assign(s.style, { opacity: 1, width: n.w + "px", height: n.h + "px", transform: `translate(${n.x}px,${n.y}px)`, borderRadius: getComputedStyle(b).borderRadius });
      s.getAnimations().forEach(a => a.cancel());
      if (o && moves() && (Math.abs(o.x - n.x) > 1 || Math.abs(o.y - n.y) > 1))
        go(s, [{ transform: `translate(${o.x}px,${o.y}px)`, width: o.w + "px", height: o.h + "px" }, {}], 200);
    });
  }

  // ---------- до и после рисования ----------
  let shareWas = null, cntWas = null, secWas = null;
  function before(main, ctx) {
    const w = { ctx: before.ctx, bars: new Map(), scroll: new Map(), at: new Map(), open: new Map() };
    before.ctx = ctx;
    document.querySelectorAll(BARS).forEach(bar => {
      const s = bar.querySelector(":scope>.slider");
      if (s && s.style.opacity !== "0" && s.offsetWidth) {
        const a = s.getBoundingClientRect(), c = bar.getBoundingClientRect(); // место прямо сейчас, даже посреди движения
        w.bars.set(barKey(bar), { x: a.left - c.left - bar.clientLeft + bar.scrollLeft, y: a.top - c.top - bar.clientTop, w: a.width, h: a.height });
      }
      if (bar.scrollLeft) w.scroll.set(barKey(bar), bar.scrollLeft);
    });
    if (moves() && !ctx.typing) keyed(main).forEach((el, k) => {
      const r = el.getBoundingClientRect();
      if (k[0] === "g") w.open.set(k, !el.classList.contains("closed"));
      if (near(r)) w.at.set(k, { r, el, cls: el.className, bg: isRow(k) ? getComputedStyle(el).backgroundColor : "", q: (el.querySelector(".qn") || {}).textContent, st: (el.querySelector(".nyst") || {}).textContent });
    });
    const p = main.querySelector(".aprog div"); w.prog = p && p.offsetWidth;
    return w;
  }

  function after(main, w, ctx) {
    // ряд магазинов остаётся там, куда его пролистали
    document.querySelectorAll("main .chips").forEach(b => { const v = w.scroll.get(barKey(b)); if (v) b.scrollLeft = v; });
    placeSliders(w.bars);
    softImages(main);
    const share = document.getElementById("share"), was = w.ctx;
    const ny = main.querySelector(".ny"), sec = ny ? (ny.className.match(/s-(\w)/) || [])[1] : null, secOld = secWas; secWas = sec;
    if (!moves() || !was) { shareWas = share.hidden; return; }
    if (shareWas && !share.hidden) go(share, [{ transform: "translateY(100%)" }, {}], 200);
    shareWas = share.hidden;
    document.querySelectorAll(".tabs .cnt").forEach(c => { const o = c._was; c._was = c.textContent; if (o !== undefined && o !== c.textContent) go(c, [{ transform: "scale(1.35)" }, {}], 200); });
    if (ctx.typing) return;

    if (was.screen !== ctx.screen) return slideIn(main, Math.sign(ORDER[ctx.screen] - ORDER[was.screen]) || 1);
    if (sec !== secOld && sec && secOld && main.querySelector(".nytabs").offsetWidth) {
      main.querySelectorAll(".nysec").forEach(s => s.offsetWidth && slideIn(s, Math.sign(SEC[sec] - SEC[secOld])));
      go(main.querySelector(".nyhero"), [{ opacity: .55 }, {}], 200); return;
    }
    if (was.view !== ctx.view) { main.querySelectorAll(".gbody").forEach(b => near(b.getBoundingClientRect()) && go(b, [{ opacity: 0, transform: "scale(.985)" }, {}], 200)); return; }

    const now = keyed(main), shift = new Map(), rects = new Map();
    now.forEach((el, k) => rects.set(k, el.getBoundingClientRect()));
    let moved = false;
    now.forEach((el, k) => { // группы — целиком
      if (isRow(k)) return;
      const r = rects.get(k), o = w.at.get(k);
      if (k[0] === "g" && w.open.has(k) && w.open.get(k) === el.classList.contains("closed")) {
        const c = el.querySelector(".chev"), shut = el.classList.contains("closed");
        if (c) go(c, [{ transform: shut ? "none" : "rotate(-90deg)" }, { transform: shut ? "rotate(-90deg)" : "none" }], 200);
      }
      if (!near(r)) return;
      const dx = o ? o.r.left - r.left : 0, dy = o ? o.r.top - r.top : 0;
      if (o && Math.hypot(dx, dy) < 900) { shift.set(el, [dx, dy]); if (Math.hypot(dx, dy) > 1) go(el, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], 240); }
      else { const h = el.querySelector(".ghead"); if (h) go(h, [{ opacity: 0 }, {}], 180); }
    });
    now.forEach((el, k) => { // строки — относительно своей группы
      if (!isRow(k)) return;
      const r = rects.get(k), o = w.at.get(k); if (!near(r)) return;
      const [px, py] = shift.get(el.closest(".group,.nycard")) || [0, 0];
      const dx = o ? o.r.left - r.left - px : 0, dy = o ? o.r.top - r.top - py : 0;
      if (o && Math.hypot(dx, dy) < 900) { if (Math.hypot(dx, dy) > 1) { moved = true; go(el, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], 240); } changed(el, o); }
      else go(el, [{ opacity: 0 }, {}], 180);
    });
    if (moved) { main.classList.add("moving"); clearTimeout(after.t); after.t = setTimeout(() => main.classList.remove("moving"), 250); }
    if (was.groupBy === ctx.groupBy) { let n = 0; w.at.forEach((o, k) => { if (isRow(k) && !(now.has(k) && rects.get(k).width) && n++ < 14) ghost(o); }); }
    const p = main.querySelector(".aprog div"); if (p && w.prog != null && w.prog !== p.offsetWidth) go(p, [{ width: w.prog + "px" }, { width: p.offsetWidth + "px" }], 200);
  }

  // та же строка, но другая: купили, «закончилось», поменяли количество
  function changed(el, o) {
    const had = c => new RegExp("\\b" + c + "\\b").test(o.cls), is = c => el.classList.contains(c);
    const bg = getComputedStyle(el).backgroundColor;
    if (bg !== o.bg) go(el, [{ backgroundColor: o.bg }, { backgroundColor: bg }], 200);
    if (is("done") !== had("done")) {
      const c = el.querySelector(".check"); if (c) go(c, [{ transform: "scale(.7)" }, { transform: "scale(1.12)", offset: .6 }, { transform: "none" }], 220);
      if (is("done")) strike(el);
    }
    const t = el.querySelector(".tog");
    if (t && is("need") !== had("need")) t.animate(is("need") ? [{ left: "3px" }, { left: "21px" }] : [{ left: "21px" }, { left: "3px" }], { duration: 200, easing: EASE, pseudoElement: "::after" });
    const q = el.querySelector(".qn"); if (q && o.q && q.textContent !== o.q) go(q, [{ transform: "scale(1.35)" }, {}], 180);
    const s = el.querySelector(".nyst"); if (s && o.st && s.textContent !== o.st) go(s, [{ transform: "scale(.92)" }, {}], 180);
  }
  // название зачёркивается линией слева направо, каждая строчка текста по очереди
  function strike(el) {
    const nm = el.querySelector(".nm"), box = nm && nm.parentElement; if (!nm || !nm.firstChild) return;
    const rg = document.createRange(); rg.selectNodeContents(nm);
    const base = box.getBoundingClientRect(), lines = [...rg.getClientRects()].filter(r => r.width > 2);
    if (getComputedStyle(box).position === "static") box.style.position = "relative";
    nm.style.textDecorationColor = "transparent";
    lines.forEach((r, i) => {
      const l = document.createElement("i"); l.className = "strike";
      Object.assign(l.style, { left: r.left - base.left + "px", top: r.top - base.top + r.height * .54 + "px", width: r.width + "px" });
      box.append(l); go(l, [{ transform: "scaleX(0)" }, { transform: "none" }], 200 / lines.length, { delay: i * 200 / lines.length, fill: "backwards" });
      setTimeout(() => { l.remove(); nm.style.textDecorationColor = ""; }, 240);
    });
  }
  // ушедшая строка тает на своём месте, остальные съезжаются
  function ghost(o) {
    const c = o.el, r = o.r;
    c.removeAttribute("id"); c.querySelectorAll("[id],[data-act],[data-id],[data-ny]").forEach(x => ["id", "data-act", "data-id", "data-ny"].forEach(a => x.removeAttribute(a)));
    c.className += " melt"; c.inert = true; c.setAttribute("aria-hidden", "true");
    Object.assign(c.style, { position: "fixed", margin: 0, left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", zIndex: 4, pointerEvents: "none" });
    document.body.append(c); bye(c, [{}, { opacity: 0, transform: "scale(.96)" }], 160);
  }
  function bye(el, k, duration) {
    const done = () => el.remove();
    el.animate(k, { duration, easing: "ease-out", fill: "forwards" }).finished.then(done, done);
    setTimeout(done, duration + 140); // вкладка в фоне: анимация стоит, а уйти всё равно надо
  }
  function slideIn(el, dir) { go(el, [{ transform: `translateX(${dir * 32}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], 200); }

  // ---------- фото проявляются один раз, а не при каждом рисовании ----------
  const seen = new Set();
  function softImages(root) {
    root.querySelectorAll(".pic img").forEach(i => {
      const k = i.src.length + i.src.slice(-60); if (seen.has(k)) return; seen.add(k);
      if (moves()) { const f = () => go(i, [{ opacity: 0 }, {}], 200); i.complete ? f() : i.addEventListener("load", f, { once: true }); }
    });
    const h = root.querySelector(".nyhero"), k = h && getComputedStyle(h).backgroundImage.slice(-60);
    if (h && moves() && !seen.has(k)) { seen.add(k); go(h, [{ opacity: 0 }, {}], 260); }
  }

  // ---------- окна ----------
  let from = null; // картинка товара, у которого нажали ✎
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest('[data-act="editItem"]'), r = b && b.closest(".row,.tile"), p = r && r.querySelector(".pic");
    from = p ? { r: p.getBoundingClientRect(), el: p, t: Date.now() } : null;
  }, true);
  function opened(ov, m, again) {
    if (!moves()) return;
    if (again) { go(m, [{ opacity: .3 }, {}], 160); return; }
    const to = m.querySelector("#iPrev"), side = ov.classList.contains("panel") && innerWidth >= 1100;
    const tr = to && to.getBoundingClientRect(), mr = m.getBoundingClientRect();
    if (getComputedStyle(ov).backgroundColor !== "rgba(0, 0, 0, 0)") go(ov, [{ backgroundColor: "rgba(0,0,0,0)" }, {}], 200);
    go(m, [{ opacity: 0, transform: side ? "translateX(48px)" : "translateY(48px)" }, { opacity: 1, transform: "none" }], 260);
    if (from && tr && Date.now() - from.t < 600 && tr.bottom < mr.bottom - 40) fly(from, to, tr);
    from = null;
  }
  function fly(a, to, b) {
    const c = a.el.cloneNode(true), k = b.width / a.r.width;
    c.classList.add("flying"); Object.assign(c.style, { left: a.r.left + "px", top: a.r.top + "px", width: a.r.width + "px", height: a.r.height + "px", fontSize: getComputedStyle(a.el).fontSize });
    document.body.append(c); to.style.opacity = 0;
    let over = false; const end = () => { if (!over) { over = true; to.style.opacity = ""; c.remove(); } };
    go(c, [{ transform: "none" }, { transform: `translate(${b.left - a.r.left}px,${b.top - a.r.top}px) scale(${k})` }], 260, { fill: "forwards" }).finished.then(end, end);
    setTimeout(end, 400);
  }
  // окно уходит вниз (на компьютере — вправо); под ним всё уже нажимается
  function closed(ov) {
    if (!ov || !moves()) return;
    const m = ov.querySelector(".modal"), side = ov.classList.contains("panel") && innerWidth >= 1100, y = m.scrollTop;
    ov.inert = true; ov.querySelectorAll("[id]").forEach(x => x.removeAttribute("id")); ov.style.pointerEvents = "none"; m.style.pointerEvents = "none";
    document.body.append(ov); m.scrollTop = y;
    go(m, [{}, { opacity: 0, transform: side ? "translateX(48px)" : "translateY(48px)" }], 190, { easing: "ease-in", fill: "forwards" });
    bye(ov, [{}, { backgroundColor: "rgba(0,0,0,0)" }], 190);
  }
  function asked(ov) { if (moves()) { go(ov, [{ opacity: 0 }, {}], 160); go(ov.firstChild, [{ transform: "scale(.96)" }, {}], 160); } }

  // ---------- сообщение с «Вернуть» ----------
  function toastIn(el, fresh) { if (el._bye) { el._bye.cancel(); el._bye = null; fresh = true; } if (fresh && moves()) go(el, [{ opacity: 0, transform: "translate(-50%,10px)" }, { opacity: 1, transform: "translate(-50%,0)" }], 180); }
  function toastOut(el) {
    if (!moves()) return el.remove();
    const a = el._bye = el.animate([{}, { opacity: 0, transform: "translate(-50%,8px)" }], { duration: 160, easing: "ease-out", fill: "forwards" });
    setTimeout(() => { if (el._bye === a) el.remove(); }, 170);
  }

  addEventListener("resize", () => placeSliders());
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => placeSliders());
  return { before, after, opened, closed, asked, toastIn, toastOut, placeSliders };
})();
