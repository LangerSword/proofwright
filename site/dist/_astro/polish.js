/* Proofwright — dawn polish behaviour (progress hairline, hero spotlight/tilt, reveals, count-ups,
   greeting letter wave, active sticker hop cleanup). Progressive enhancement only. */
(() => {
  const doc = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(pointer: fine)');
  doc.classList.add('pw-anim');

  /* ── scroll progress hairline ─────────────────────────────────────────── */
  const bar = document.createElement('div');
  bar.className = 'pw-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.prepend(bar);
  let progTick = 0;
  const paintProgress = () => {
    const max = doc.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
    bar.style.transform = `scaleX(${p.toFixed(4)})`;
    progTick = 0;
  };
  addEventListener('scroll', () => { if (!progTick) { progTick = requestAnimationFrame(paintProgress); } }, { passive: true });
  addEventListener('resize', paintProgress, { passive: true });
  paintProgress();

  /* ── hero: cursor spotlight + sky parallax + window tilt ──────────────── */
  const mast = document.querySelector('.mast');
  if (mast && !reduce.matches && fine.matches) {
    let raf = 0, mx = 0, my = 0, rw = 1, rh = 1;
    mast.addEventListener('pointermove', (e) => {
      const r = mast.getBoundingClientRect();
      mx = e.clientX - r.left; my = e.clientY - r.top; rw = r.width; rh = r.height;
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        mast.style.setProperty('--hero-x', ((mx / rw) * 100).toFixed(2) + '%');
        mast.style.setProperty('--hero-y', ((my / rh) * 100).toFixed(2) + '%');
        const sky = mast.querySelector('.sky');
        if (sky) sky.style.translate = `${((mx / rw - .5) * 14).toFixed(1)}px ${((my / rh - .5) * 8).toFixed(1)}px`;
      });
    });
    mast.addEventListener('pointerleave', () => {
      const sky = mast.querySelector('.sky');
      if (sky) sky.style.translate = '0 0';
    });
  }
  const win = document.querySelector('.hero-window');
  if (win && !reduce.matches && fine.matches) {
    let raf = 0, px = 0, py = 0;
    win.addEventListener('pointermove', (e) => {
      const r = win.getBoundingClientRect();
      px = (e.clientX - r.left) / r.width - .5; py = (e.clientY - r.top) / r.height - .5;
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        win.style.setProperty('--ty', (px * 4).toFixed(2) + 'deg');
        win.style.setProperty('--tx', (-py * 3).toFixed(2) + 'deg');
      });
    });
    win.addEventListener('pointerleave', () => {
      win.style.setProperty('--tx', '0deg');
      win.style.setProperty('--ty', '0deg');
    });
  }

  /* ── refund plate glare ───────────────────────────────────────────────── */
  document.querySelectorAll('.plate').forEach((el) => {
    if (!fine.matches) return;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--px', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
      el.style.setProperty('--py', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
    });
  });

  /* ── scroll reveals ───────────────────────────────────────────────────── */
  if (!reduce.matches && 'IntersectionObserver' in window) {
    const scope = document.querySelector('main') || document.body;
    const candidates = [...scope.querySelectorAll('section > *, .doc-card, .faq details, .stat, .docs-article > *, .stack-band > *, .bench-grid > *')]
      .filter((el) => !el.closest('.mast,.closing,.hero-window') && !el.matches('script,style,template,link,source,[hidden]'));
    const seen = new Set();
    const list = [];
    for (const el of candidates) {
      if (seen.has(el)) continue;
      if (el.classList.contains('pw-reveal')) continue;
      seen.add(el); list.push(el);
    }
    list.forEach((el) => {
      const sibs = [...el.parentElement.children].filter((c) => list.includes(c));
      el.style.setProperty('--pd', Math.min(sibs.indexOf(el), 5) * 65 + 'ms');
      el.classList.add('pw-reveal');
    });
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting) { en.target.classList.add('pw-in'); io.unobserve(en.target); }
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
    list.forEach((el) => io.observe(el));
  }

  /* ── count-up for real stat numbers (pure integers / comma numbers) ───── */
  if (!reduce.matches && 'IntersectionObserver' in window) {
    const nums = [...document.querySelectorAll('.stat .n')].filter((el) => /^\s*\d[\d,]*(\.\d+)?\s*$/.test(el.textContent));
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    nums.forEach((el) => {
      const raw = el.textContent.trim();
      const target = Number(raw.replace(/,/g, ''));
      const decimals = (raw.split('.')[1] || '').length;
      const grouped = raw.includes(',');
      let started = false;
      const run = () => {
        if (started) return; started = true;
        const t0 = performance.now(), dur = 900;
        const tick = (now) => {
          const t = Math.min(1, (now - t0) / dur);
          const v = target * ease(t);
          el.textContent = decimals ? v.toFixed(decimals) : (grouped ? Math.round(v).toLocaleString('en-US') : String(Math.round(v)));
          if (t < 1) requestAnimationFrame(tick); else el.textContent = raw;
        };
        requestAnimationFrame(tick);
      };
      const io = new IntersectionObserver((entries) => {
        for (const en of entries) if (en.isIntersecting) { io.disconnect(); setTimeout(run, 120); }
      }, { threshold: 0.4 });
      io.observe(el);
    });
  }

  /* ── dawn greeting: per-letter hover wave (keeps an sr-only copy) ─────── */
  const greet = document.querySelector('.greeting');
  if (greet) {
    const walker = document.createTreeWalker(greet, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const t = walker.currentNode;
      if (t.nodeValue.trim() && !(t.parentElement && t.parentElement.closest('#greetWord'))) nodes.push(t);
    }
    for (const node of nodes) {
      const frag = document.createDocumentFragment();
      const sr = document.createElement('span');
      sr.className = 'sr-only'; sr.textContent = node.nodeValue;
      frag.appendChild(sr);
      for (const ch of node.nodeValue) {
        const s = document.createElement('span');
        s.className = 'greet-ch'; s.setAttribute('aria-hidden', 'true');
        s.textContent = ch === ' ' ? '\u00a0' : ch;
        frag.appendChild(s);
      }
      node.replaceWith(frag);
    }
    // let the idle bob resume after each click hop
    const closing = document.querySelector('.closing');
    closing?.querySelectorAll('.sticker').forEach((st) => {
      st.addEventListener('animationend', (e) => {
        if (e.animationName && e.animationName.includes('sticker-hop')) closing.classList.remove('boing');
      });
    });
  }
})();
