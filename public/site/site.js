/* Tier 4 Intelligence — site behaviour. Plain script, no build step. */
{
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const live = /(^|\.)tier4intelligence\.com$/.test(location.hostname);

  /* Analytics: Google Tag Manager, on the live domain only (same container as the old site). */
  if (live) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtm.js?id=GTM-TGHWR379";
    document.head.appendChild(s);
  }

  /* Notice bar: dismiss and remember. */
  const notice = $(".notice");
  const noticeKey = "t4-notice-dutygraph";
  try { if (notice && localStorage.getItem(noticeKey)) notice.hidden = true; } catch { /* storage blocked: show the notice */ }
  $(".notice button")?.addEventListener("click", () => {
    notice.hidden = true;
    try { localStorage.setItem(noticeKey, "1"); } catch { /* storage blocked: hide for this visit only */ }
  });

  /* Header: solid once scrolled, light over white sections. */
  const head = $(".head");
  const onScrollHead = () => {
    if (!head) return;
    head.classList.toggle("solid", scrollY > 24);
    const y = head.getBoundingClientRect().bottom - 8;
    const over = $$("[data-tone='light']").some((s) => {
      const r = s.getBoundingClientRect();
      return r.top <= y && r.bottom >= y;
    });
    head.classList.toggle("light", over);
  };

  /* Menu overlay. */
  const menu = $("#menu");
  const openBtn = $(".menu-btn");
  const setMenu = (open) => {
    if (!menu) return;
    menu.classList.toggle("open", open);
    menu.setAttribute("aria-hidden", String(!open));
    openBtn?.setAttribute("aria-expanded", String(open));
    document.documentElement.classList.toggle("menu-open", open);
    if (open) $("a, button", menu)?.focus();
    else openBtn?.focus();
  };
  openBtn?.addEventListener("click", () => setMenu(true));
  $(".menu .close")?.addEventListener("click", () => setMenu(false));
  menu?.addEventListener("click", (e) => { if (e.target.closest("a[href^='#'], a[href^='/#']")) setMenu(false); });
  addEventListener("keydown", (e) => {
    if (!menu?.classList.contains("open")) return;
    if (e.key === "Escape") setMenu(false);
    if (e.key === "Tab") {
      const f = $$("a, button", menu);
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* Statement: words ink in as it scrolls through. Readable grey before. */
  const ink = $("[data-ink]");
  let inkSpans = [];
  if (ink && !reduce) {
    const words = ink.textContent.trim().split(/\s+/);
    ink.textContent = "";
    words.forEach((w, i) => {
      const s = document.createElement("span");
      s.textContent = w;
      ink.appendChild(s);
      if (i < words.length - 1) ink.appendChild(document.createTextNode(" "));
    });
    inkSpans = $$("span", ink);
    ink.classList.add("inking");
  }
  const onScrollInk = () => {
    if (!inkSpans.length) return;
    const r = ink.getBoundingClientRect();
    const vh = innerHeight;
    const p = Math.min(1, Math.max(0, (vh * 0.8 - r.top) / (r.height + vh * 0.25)));
    const n = Math.round(p * inkSpans.length);
    inkSpans.forEach((s, i) => s.classList.toggle("on", i < n));
  };

  /* Featured device: tilts flat as it rises into view. */
  const device = $(".device");
  const onScrollDevice = () => {
    if (!device || reduce) return;
    const r = device.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (innerHeight - r.top) / (innerHeight * 0.75)));
    device.style.setProperty("--p", p.toFixed(3));
  };

  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { onScrollHead(); onScrollInk(); onScrollDevice(); ticking = false; });
  };
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  onScroll();

  /* Product rows: a preview follows the pointer on desktop. */
  const pv = $(".preview");
  if (pv && matchMedia("(pointer: fine)").matches && !reduce) {
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const loop = () => {
      x += (tx - x) * 0.18; y += (ty - y) * 0.18;
      pv.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${(tx - x) * 0.02}deg)`;
      raf = pv.classList.contains("show") ? requestAnimationFrame(loop) : 0;
    };
    $$(".row[data-preview]").forEach((row) => {
      row.addEventListener("pointerenter", (e) => {
        pv.src = row.dataset.preview;
        x = tx = e.clientX + 28; y = ty = e.clientY - 120;
        pv.classList.add("show");
        if (!raf) raf = requestAnimationFrame(loop);
      });
      row.addEventListener("pointermove", (e) => { tx = e.clientX + 28; ty = e.clientY - 120; });
      row.addEventListener("pointerleave", () => pv.classList.remove("show"));
    });
  }

  /* Contact form: posts to /api/lead, the old site's endpoint, with the same fields.
     It only sends on the live domain and on this machine (localhost), never from a
     Vercel preview, whose /api/lead could write real leads. */
  const form = $("#lead");
  if (form) {
    const started = Date.now();
    const status = $(".status", form);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const d = Object.fromEntries(new FormData(form));
      const body = {
        firstName: d.firstName || "", lastName: d.lastName || "", email: d.email || "",
        phone: d.phone || "", companyUrl: d.companyUrl || "", message: d.message || "",
        _hp: d.website || "", _t: started,
      };
      const btn = $("button[type=submit]", form);
      btn.disabled = true;
      status.className = "status";
      status.textContent = "Sending…";
      const fail = (msg) => {
        status.className = "status err";
        status.textContent = msg;
        btn.disabled = false;
      };
      if (!live && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
        fail("Preview only: on tier4intelligence.com this form sends to the team. Email info@tier4intelligence.com instead.");
        return;
      }
      try {
        const res = await fetch("/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!res.ok) throw new Error(String(res.status));
        form.reset();
        status.className = "status ok";
        status.textContent = "Thank you. We'll be in touch soon.";
        btn.disabled = false;
      } catch {
        fail("That didn't send. Email us at info@tier4intelligence.com.");
      }
    });
  }

  /* Hero field: a slow, perspective grid of points with signals running across it. */
  const cv = $(".hero canvas");
  if (cv && cv.getContext) {
    const ctx = cv.getContext("2d");
    const small = innerWidth < 760;
    const SP = small ? 1.15 : 0.82;
    const DEPTH = small ? 34 : 46;
    const CAM = 2.4;
    let w = 0, h = 0, f = 1, mx = 0, tmx = 0, running = false, visible = true, t = 0, last = performance.now();
    const pulses = [];
    const spawn = (near) => {
      const off = (t * 0.35) % SP;
      if (Math.random() < 0.35) {
        const k = Math.round((Math.random() - 0.5) * 36);
        return { kind: "z", x: k * SP, z: near ? Math.random() * DEPTH : DEPTH + 2, v: 3 + Math.random() * 4, len: 4 + Math.random() * 5 };
      }
      const zi = Math.round((near ? Math.random() * DEPTH : DEPTH - Math.random() * 6) / SP);
      return { kind: "x", z: zi * SP - off - 2, x: -40 - Math.random() * 30, v: 3 + Math.random() * 5, len: 4 + Math.random() * 6 };
    };
    for (let i = 0; i < (small ? 6 : 11); i++) pulses.push(spawn(true));
    const height = (x, z, tt) => Math.sin(x * 0.32 + tt * 0.5) * 0.32 + Math.cos(z * 0.24 - tt * 0.38) * 0.42 + Math.sin((x + z) * 0.13 + tt * 0.22) * 0.38;
    const size = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      w = cv.clientWidth; h = cv.clientHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      f = Math.max(h, w * 0.55) * 1.05;
      draw();
    };
    const horizon = () => h * (small ? 0.34 : 0.3);
    const P = (x, z, hz) => {
      const d = z + 6;
      const y = height(x, z + t * 0.35, t);
      return [w / 2 + ((x - mx) * f) / d, hz + ((CAM - y) * f) / d, y, d];
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const off = (t * 0.35) % SP;
      const hz = horizon();
      const kSpan = Math.ceil((((w / 2 + 80) * (DEPTH + 4)) / f + Math.abs(mx)) / SP);
      const rows = [];
      for (let zi = 0; zi * SP < DEPTH; zi++) {
        const z = zi * SP - off - 2;
        if (z + 6 < 1.2) continue;
        const row = [];
        for (let k = -kSpan; k <= kSpan; k++) row.push(P(k * SP, z, hz));
        rows.push(row);
      }
      /* The mesh: one path, brighter toward the viewer. */
      const g = ctx.createLinearGradient(0, hz, 0, h);
      g.addColorStop(0, "rgba(140, 170, 215, 0)");
      g.addColorStop(0.25, "rgba(140, 170, 215, 0.06)");
      g.addColorStop(1, "rgba(140, 170, 215, 0.2)");
      ctx.strokeStyle = g;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const row of rows) row.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      const n = rows.length ? rows[0].length : 0;
      for (let k = 0; k < n; k++) rows.forEach((row, i) => (i ? ctx.lineTo(row[k][0], row[k][1]) : ctx.moveTo(row[k][0], row[k][1])));
      ctx.stroke();
      /* The points, lit on the crests. */
      for (const row of rows) {
        for (const [sx, sy, y, d] of row) {
          if (sx < -4 || sx > w + 4 || sy < -4 || sy > h + 4) continue;
          const fade = Math.max(0, 1 - d / (DEPTH + 6));
          const a = 0.04 + fade * (0.28 + Math.max(0, y) * 0.4);
          const r = Math.max(0.8, Math.min(2.8, 8 / d));
          ctx.fillStyle = `rgba(206, 220, 242, ${a.toFixed(3)})`;
          ctx.fillRect(sx - r / 2, sy - r / 2, r, r);
        }
      }
      /* Signals: short green runs along the rows and toward the viewer. */
      for (const p of pulses) {
        const pts = [];
        for (let i = 0; i <= p.len * 4; i++) {
          const q = p.kind === "x" ? P(p.x - i * (SP / 4), p.z, hz) : P(p.x, p.z + i * (SP / 4), hz);
          if (q[3] > 1.4) pts.push(q);
        }
        if (pts.length < 2) continue;
        const [hx, hy, , hd] = pts[0], [tx, ty] = pts[pts.length - 1];
        const fade = Math.max(0.15, 1 - hd / (DEPTH + 6));
        const lg = ctx.createLinearGradient(tx, ty, hx, hy);
        lg.addColorStop(0, "rgba(2, 208, 98, 0)");
        lg.addColorStop(1, `rgba(2, 208, 98, ${(0.95 * fade).toFixed(3)})`);
        ctx.strokeStyle = lg;
        ctx.lineWidth = Math.max(1, Math.min(2.6, 10 / hd));
        ctx.beginPath();
        pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
        ctx.stroke();
        const r = Math.max(1.6, Math.min(4, 13 / hd));
        ctx.fillStyle = `rgba(2, 208, 98, ${(0.16 * fade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(hx, hy, r * 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(190, 255, 215, ${fade.toFixed(3)})`;
        ctx.fillRect(hx - r / 2, hy - r / 2, r, r);
      }
    };
    const step = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      mx += (tmx - mx) * 0.03;
      for (const p of pulses) {
        if (p.kind === "x") { p.x += p.v * dt; p.z -= 0.35 * dt; if (p.x > 44 || p.z < -1) Object.assign(p, spawn(false)); }
        else { p.z -= (0.35 + p.v) * dt; if (p.z < -2) Object.assign(p, spawn(false)); }
      }
      draw();
      if (running) requestAnimationFrame(step);
    };
    const update = () => {
      const should = visible && !document.hidden && !reduce;
      if (should && !running) { running = true; last = performance.now(); requestAnimationFrame(step); }
      if (!should) running = false;
    };
    const heroObs = new IntersectionObserver((es) => { visible = es[0].isIntersecting; update(); });
    heroObs.observe(cv);
    document.addEventListener("visibilitychange", update);
    addEventListener("pointermove", (e) => { tmx = (e.clientX / Math.max(1, innerWidth) - 0.5) * 1.6; }, { passive: true });
    const sizeObs = new ResizeObserver(size);
    sizeObs.observe(cv);
    size();
    update();
  }
}
