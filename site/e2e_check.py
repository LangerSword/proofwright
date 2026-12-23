#!/usr/bin/env python3
"""Browser E2E gate for the built Proofwright site (Playwright + headless Chromium).

    PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
      /opt/data/.venv/bin/python site/e2e_check.py

Serves site-next/dist over a local HTTP server (clean URLs, no file:// tricks) and checks:
every route, clean URLs with no .html or #, the skip link without changing the hash, header
states, fonts, mobile menu, the interactive bench, FAQ disclosure, docs pages, PPI srcset
selection at DPR 2 and 3, reduced motion and zero console errors. Writes screenshots to
evidence/ and e2e-report.json.
"""
from __future__ import annotations

import json
import os
import pathlib
import socket
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
DIST = HERE / "dist"
SHOTS = HERE / "evidence"
SHOTS.mkdir(exist_ok=True)

checks: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    checks.append((bool(ok), name, detail))


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


PORT = free_port()
BASE = f"http://127.0.0.1:{PORT}"
server = subprocess.Popen(
    [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1", "--directory", str(DIST)],
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)
for _ in range(60):
    try:
        urllib.request.urlopen(BASE + "/", timeout=1).read(10)
        break
    except Exception:
        time.sleep(0.1)

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch()

        # ============================================================ desktop, DPR 1
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
        page = ctx.new_page()
        errors: list[str] = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

        ROUTES = [
            ("/", "Tests That Earn", "home"),
            ("/bench/", "Put A Mutant On Trial", "bench"),
            ("/receipts/", "The Receipts", "receipts"),
            ("/faq/", "FAQ", "faq"),
            ("/docs/", "Documentation", "docs"),
            ("/docs/readme/", "Project README", "doc-readme"),
            ("/docs/prd/", "Product requirements", "doc-prd"),
            ("/docs/verification-report/", "Verification report", "doc-verification"),
            ("/docs/morning-report-sample/", "Morning report", "doc-morning"),
            ("/docs/hermes-teardown/", "Hermes teardown", "doc-teardown"),
        ]
        route_fail: list[str] = []
        overflow_fail: list[str] = []
        fonts_fail: list[str] = []
        clean_fail: list[str] = []
        for path, h1_needle, label in ROUTES:
            resp = page.goto(BASE + path, wait_until="networkidle")
            page.wait_for_timeout(250)
            url = page.url
            if resp is None or resp.status != 200:
                route_fail.append(f"{label}:{resp.status if resp else 'none'}")
            if ".html" in url or "#" in url:
                clean_fail.append(url)
            h1 = page.locator("h1").first.inner_text()
            if h1_needle.lower() not in h1.lower() or page.locator("h1").count() != 1:
                route_fail.append(f"{label}:h1={h1[:40]!r}")
            over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            if over > 0:
                overflow_fail.append(f"{label}:{over}")
            loaded = page.evaluate(
                "document.fonts.check('200 120px \"Oswald Variable\"') && document.fonts.check('420 16px \"Mona Sans Variable\"') && [...document.fonts].filter(f => f.status === 'loaded').length >= 2"
            )
            if not loaded:
                fonts_fail.append(label)
            if label in ("home", "bench", "receipts", "faq", "docs"):
                page.screenshot(path=str(SHOTS / f"e2e-{label}.png"))
        check(not route_fail, "10 routes return 200 with the right single h1", "; ".join(route_fail[:4]) or f"{len(ROUTES)} routes")
        check(not clean_fail, "address bar never shows .html or #", "; ".join(clean_fail[:3]) or "all clean")
        check(not overflow_fail, "no horizontal overflow at 1440 on any route", "; ".join(overflow_fail[:4]) or "ok")
        check(not fonts_fail, "both variable fonts load on every route", "; ".join(fonts_fail[:4]) or "ok")
        check(len(errors) == 0, "zero console/page errors across routes", "; ".join(errors[:3])[:200])

        # ------------------------------------------------------------------ home page
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(400)
        h1_style = page.evaluate(
            "(() => { const s = getComputedStyle(document.querySelector('h1')); return [s.fontFamily, s.fontSize, s.fontWeight].join('|'); })()"
        )
        check(h1_style.startswith('"Oswald Variable"') and "120px" in h1_style and "200" in h1_style, "h1 is Oswald Variable 200 @120px", h1_style)
        preload = page.evaluate("document.querySelector('link[rel=preload][as=font]')?.href || ''")
        check("oswald" in preload and "_astro" in preload, "Oswald latin preloaded with hashed URL", preload.split("/")[-1])
        win = page.locator(".hero-window").bounding_box()
        check(win is not None and win["y"] < 900 and win["y"] + win["height"] > 900, "hero app window peeks at the fold", f"y={round(win['y']) if win else '?'}")
        hdr = page.evaluate("(() => { const h = document.querySelector('.site-header'); const s = getComputedStyle(h); return {solid: h.classList.contains('solid'), bg: s.backgroundColor, color: s.color}; })()")
        check(not hdr["solid"] and hdr["bg"] == "rgba(0, 0, 0, 0)" and "242, 242, 242" in hdr["color"], "header transparent + white over the blue top", json.dumps(hdr))

        # skip link: first Tab reaches it; Enter focuses main and leaves the URL hash-free
        page.keyboard.press("Tab")
        focused = page.evaluate("document.activeElement ? document.activeElement.className : ''")
        check(focused == "skip", "first Tab reaches the skip link", focused)
        before_url = page.url
        page.keyboard.press("Enter")
        page.wait_for_timeout(300)
        check(page.evaluate("document.activeElement && document.activeElement.id") == "main", "skip link moves focus to main", page.evaluate("document.activeElement.id"))
        check(page.url == before_url and "#" not in page.url, "skip link does not put #main in the address bar", page.url)

        # nav → clean URLs
        page.goto(BASE + "/", wait_until="networkidle")
        page.click(".nav-left a[href$='/bench/']")
        page.wait_for_load_state("networkidle")
        check(page.url == BASE + "/bench/" and page.locator("h1").inner_text() == "Put A Mutant On Trial", "nav click → /bench/ (no .html, no #)", page.url)
        page.click(".nav-right a[href$='/docs/']")
        page.wait_for_load_state("networkidle")
        check(page.url == BASE + "/docs/" and page.locator("h1").inner_text() == "Documentation", "nav click → /docs/", page.url)
        # sticky header solid on paper pages from the start
        hdr2 = page.evaluate("(() => { const h = document.querySelector('.site-header'); const s = getComputedStyle(h); return {solid: h.classList.contains('solid'), bg: s.backgroundColor, pos: s.position}; })()")
        check(hdr2["solid"] and hdr2["bg"] == "rgb(242, 242, 242)" and hdr2["pos"] == "sticky", "header is sticky paper on paper pages", json.dumps(hdr2))

        # hero scroll state on home: transparent → solid
        page.goto(BASE + "/", wait_until="networkidle")
        page.evaluate("window.scrollTo(0, 700)")
        page.wait_for_timeout(400)
        solid = page.evaluate("document.querySelector('.site-header').classList.contains('solid')")
        check(solid, "header turns solid after scrolling the blue hero")
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(250)

        # features alignment + images (1-bit art, alt text, intrinsic size)
        align = page.evaluate("""(() => {
          const imgs = [...document.querySelectorAll('.feature img')].map(i => i.getBoundingClientRect());
          const h3s = [...document.querySelectorAll('.feature h3')].map(h => Math.round(h.getBoundingClientRect().height));
          const srcs = [...document.querySelectorAll('.feature img')].map(i => ({ss: !!i.srcset, w: i.getAttribute('width'), h: i.getAttribute('height'), alt: (i.alt || '').slice(0, 20), ok: i.complete && i.naturalWidth > 0}));
          return {tops: imgs.slice(0, 3).map(r => Math.round(r.top)), h3: h3s.slice(0, 3), srcs};
        })()""")
        check(max(align["tops"]) - min(align["tops"]) <= 2, "feature images align in row 1", str(align["tops"]))
        check(len(set(align["h3"])) == 1, "feature titles share height in row 1", str(align["h3"]))
        check(all(s["ss"] and s["w"] and s["h"] and s["alt"] and s["ok"] for s in align["srcs"]), "all six feature images have srcset, dimensions, alt and decode", json.dumps([s for s in align["srcs"] if not s["ok"]])[:120])
        dial = page.evaluate("(() => { const i = document.querySelector('.hero-dial'); return {ss: !!i.srcset, w: i.naturalWidth, cur: i.currentSrc.split('/').pop()}; })()")
        check(dial["ss"] and dial["w"] >= 450, "hero dial is a responsive srcset image", json.dumps(dial))
        page.screenshot(path=str(SHOTS / "e2e-home-full.png"), full_page=True)

        # latest-redesign stack band
        stack = page.evaluate("""(() => {
          const s = document.getElementById('stack');
          if (!s) return null;
          const tiles = [...s.querySelectorAll('.tool')].map(t => (t.querySelector('h3')?.innerText || '').replace(/\\n/g, ' '));
          const log = s.querySelector('.shiftlog');
          return {tiles, log: log ? (log.innerText.includes('05:31') && log.innerText.includes('09:31') && log.innerText.includes('3 / 3 killed') && log.innerText.includes('PR #283')) : false, h2: (s.querySelector('h2')?.innerText || '').replace(/\\n/g, ' ')};
        })()""")
        check(stack is not None and len(stack["tiles"]) == 5 and stack["log"], "stack band renders 5 tool tiles + real shift log", json.dumps(stack)[:160] if stack else "")
        check(bool(stack) and "Five tools" in stack["h2"] and "One night shift" in stack["h2"], "stack band headline present")
        page.evaluate("document.getElementById('stack').scrollIntoView({behavior: 'instant', block: 'start'})")
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOTS / "e2e-stack.png"))
        page.evaluate("window.scrollTo(0, 0)")

        # ------------------------------------------------------------------ bench
        page.goto(BASE + "/bench/", wait_until="networkidle")
        page.wait_for_timeout(300)
        check(page.locator("#console").get_attribute("data-state") == "idle", "bench starts idle")
        baseline = page.evaluate("window.__nightProofBench.baseline")
        check(baseline == {"boundary": True, "weak": True}, "both tests pass on healthy code (the trap)", json.dumps(baseline))
        page.click("#inject")
        check(page.locator("#console").get_attribute("data-state") == "killed", "boundary test kills the mutant", page.locator("#readout").inner_text()[:110])
        check(page.locator("#c-verdict").inner_text().lower() == "proven", "verdict Proven after kill")
        check(page.locator("#op8").inner_text() == ">", "operator flips to > in the code window")
        check(page.locator("#inject").get_attribute("aria-pressed") == "true" and not page.locator("#mutbadge").is_hidden(), "pressed state + mutant badge")
        check("shippingCents(5000) returned 299" in page.locator("#readout").inner_text(), "readout names the real returned values")
        page.check("#t-weak")
        check(page.locator("#console").get_attribute("data-state") == "idle" and page.locator("#op8").inner_text() == ">=", "changing the test removes the mutant")
        check(page.locator("#tcode").inner_text() == "typeof shippingCents(50) === 'number'", "test line follows the radio")
        page.click("#inject")
        check(page.locator("#console").get_attribute("data-state") == "survived", "weak test survives the mutant")
        check(page.locator("#c-verdict").inner_text().lower() == "needs-human", "verdict Needs-human after survive")
        ro = page.locator("#readout").inner_text().lower()
        check("bounce" in ro and "park" in ro, "survive copy explains bounce + park")
        page.click("#inject")
        page.check("#t-boundary")
        page.click("#inject")
        check(page.locator("#readout").get_attribute("aria-live") == "polite" and page.locator("#readout").get_attribute("role") == "status", "result region is live status")
        counters = page.evaluate("['c-inj','c-kill','c-surv'].map(id => document.getElementById(id).textContent).join(' | ')")
        check(counters == "3 injected | 2 killed | 1 survived", "counters track injections", counters)
        page.focus("#inject")
        before = page.locator("#console").get_attribute("data-state")
        page.keyboard.press("Enter")
        check(before != page.locator("#console").get_attribute("data-state"), "Enter on inject toggles state")
        page.screenshot(path=str(SHOTS / "e2e-bench.png"))

        # ------------------------------------------------------------------ receipts
        page.goto(BASE + "/receipts/", wait_until="networkidle")
        page.wait_for_timeout(300)
        stats = page.evaluate("[...document.querySelectorAll('.stat-strip .n')].map(e => e.textContent).join(' ')")
        check(stats == "367 264 3/3 116", "stat strip shows 367 / 264 / 3/3 / 116", stats)
        check(page.locator("table.compare tbody tr").count() == 6, "comparison table has 6 stages")
        banner = page.evaluate("(() => { const i = document.querySelector('.banner img'); return {ss: !!i.srcset, ok: i.complete && i.naturalWidth > 0, w: i.getAttribute('width')}; })()")
        check(banner["ss"] and banner["ok"] and banner["w"] == "1048", "banner is a responsive srcset image with intrinsic size", json.dumps(banner))
        check(page.locator(".stat-top").count() == 4, "stat strip is four hairline cards with numeral + label")
        page.click("#tab-live")
        check(page.locator("#panel-live").is_visible() and page.locator("#panel-fixture").is_hidden() and page.locator("#tab-live").get_attribute("aria-selected") == "true", "terminal tabs switch to the Tirion live command")
        check("node src/cli.ts run np-src-pricing-shipping-L6-L11 --mode live" in page.locator("#panel-live").inner_text(), "live tab shows the live command")
        page.keyboard.press("ArrowLeft")
        check(page.locator("#panel-fixture").is_visible() and page.locator("#tab-fixture").get_attribute("aria-selected") == "true", "ArrowLeft moves back to the Fixture tab")
        check(page.locator("#copyCmd").get_attribute("aria-label") == "Copy the visible command", "copy button has an accessible name")
        page.click("#copyCmd")
        page.wait_for_timeout(250)
        clip = page.evaluate("navigator.clipboard.readText()")
        check("Copied" in page.locator("#copyCmd").inner_text() and "node src/cli.ts shift --epoch demo-1 --root runs-demo-1" in clip, "copy button copies the visible command", f"{page.locator('#copyCmd').inner_text()} | {clip[:44]}")
        page.wait_for_timeout(1650)
        page.screenshot(path=str(SHOTS / "e2e-receipts.png"), full_page=True)

        # ------------------------------------------------------------------ faq
        page.goto(BASE + "/faq/", wait_until="networkidle")
        page.wait_for_timeout(200)
        second = page.locator(".faq details").nth(1).locator("summary")
        second.focus()
        was = second.evaluate("el => el.parentElement.open")
        page.keyboard.press("Enter")
        page.wait_for_timeout(150)
        now = second.evaluate("el => el.parentElement.open")
        check(was != now and now is True, "Enter opens a FAQ disclosure", f"{was}->{now}")
        check(page.locator(".faq details").nth(1).locator(".answer").is_visible(), "FAQ answer becomes visible")
        check(page.locator(".faq details").count() == 8, "eight FAQ items")

        # ------------------------------------------------------------------ docs
        page.goto(BASE + "/docs/", wait_until="networkidle")
        page.wait_for_timeout(200)
        cards = page.locator(".doc-card")
        check(cards.count() == 10, "docs hub lists 10 documents", str(cards.count()))
        page.screenshot(path=str(SHOTS / "e2e-docs.png"))
        page.locator(".doc-card").first.click()
        page.wait_for_load_state("networkidle")
        check(page.url == BASE + "/docs/readme/", "docs card opens /docs/readme/", page.url)
        check(page.locator(".docs-nav a").count() == 10 and page.locator(".docs-nav a[aria-current=page]").inner_text() == "Project README", "docs sidebar lists 10 docs and marks current")
        check(page.locator(".prose h2").count() >= 3, "docs prose renders headings")
        page.goto(BASE + "/docs/prd/", wait_until="networkidle")
        page.wait_for_timeout(200)
        bad_links = page.evaluate("""(() => {
          const bad = [];
          for (const a of document.querySelectorAll('a[href]')) {
            const h = a.getAttribute('href');
            if (h && !/^https?:/.test(h) && (/\\.md(?:$|[?#])/.test(h) || /\\.html(?:$|[?#])/.test(h))) bad.push(h);
          }
          const ext = [...document.querySelectorAll('a[href^="http"]')];
          return {bad, ext: ext.length, extNoRel: ext.filter(a => !/noopener/.test(a.rel)).length, rewritten: [...document.querySelectorAll('.prose a[href^="/docs/"]')].length};
        })()""")
        check(not bad_links["bad"], "docs have no raw .md / .html internal links", str(bad_links["bad"][:3]))
        check(bad_links["ext"] > 0 and bad_links["extNoRel"] == 0, "docs external citations carry rel=noopener", f"{bad_links['ext']} external")
        page.screenshot(path=str(SHOTS / "e2e-doc-prd.png"))

        # 404 page (static hosts serve 404.html for missing paths)
        r404 = page.goto(BASE + "/proofwright-missing/", wait_until="load")
        check(r404 is not None and r404.status == 404, "unknown URL returns HTTP 404 from the server", str(r404.status if r404 else None))
        page.goto(BASE + "/404.html", wait_until="networkidle")
        page.wait_for_timeout(200)
        check(page.title() == "Page not found — Proofwright" and page.locator("h1").inner_text().strip() == "404" and "Page not found" in page.locator(".lost p").inner_text() and page.locator("meta[name=robots]").get_attribute("content") == "noindex", "404.html renders the branded error page with visible 404 h1 and noindex")
        page.screenshot(path=str(SHOTS / "e2e-404.png"))
        ctx.close()

        # ============================================================ DPR 2 desktop → picks 2x art
        ctx2 = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        p2 = ctx2.new_page()
        errs2: list[str] = []
        p2.on("pageerror", lambda e: errs2.append(str(e)))
        p2.goto(BASE + "/", wait_until="networkidle")
        p2.wait_for_timeout(600)
        ppi = p2.evaluate("""(() => {
          const i = document.querySelector('.feature img');
          const r = i.getBoundingClientRect();
          return {dpr: devicePixelRatio, cur: i.currentSrc.split('/').pop(), css: Math.round(r.width), need: Math.round(r.width * devicePixelRatio)};
        })()""")
        check(ppi["dpr"] == 2 and ppi["cur"].endswith("-664.png") and ppi["need"] <= 664, "DPR 2 selects the 2x candidate (664w) for a 332px slot", json.dumps(ppi))
        check(ppi["cur"].endswith(".png"), "selected candidate is a 1-bit PNG variant", ppi["cur"])
        check(len(errs2) == 0, "no page errors at DPR 2")
        # reduced motion in the same context
        p2.emulate_media(reduced_motion="reduce")
        p2.reload(wait_until="networkidle")
        dur = p2.evaluate("['.btn','.site-header','.faq summary'].map(s => { const el = document.querySelector(s); return el ? getComputedStyle(el).transitionDuration : '0s'; }).join(',')")
        check(all(d in ("0s", "0ms") for d in dur.split(",")), "reduced-motion zeroes transitions", dur)
        ctx2.close()

        # ============================================================ mobile 390, DPR 3
        ctx3 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True)
        p3 = ctx3.new_page()
        errs3: list[str] = []
        p3.on("pageerror", lambda e: errs3.append(str(e)))
        p3.goto(BASE + "/", wait_until="networkidle")
        p3.wait_for_timeout(600)
        over = p3.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(over <= 0, "no horizontal overflow at 390", f"delta {over}")
        cols = p3.evaluate("getComputedStyle(document.querySelector('.stack-grid')).gridTemplateColumns.split(' ').length")
        check(cols == 1, "stack tiles stack to one column at 390", str(cols))
        small = p3.evaluate("""(() => {
          const out = [];
          for (const el of document.querySelectorAll('a, button, input, summary')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            if (r.height < 24 || r.width < 24) out.push({tag: el.tagName, text: (el.textContent || '').trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height)});
          }
          return out;
        })()""")
        check(len(small) == 0, "all mobile controls at least 24px", json.dumps(small)[:160])
        m = p3.evaluate("""(() => {
          const i = document.querySelector('.feature img');
          return {dpr: devicePixelRatio, cur: i.currentSrc.split('/').pop(), css: Math.round(i.getBoundingClientRect().width)};
        })()""")
        check(m["dpr"] == 3 and m["cur"].endswith("-996.png"), "DPR 3 mobile selects the 3x candidate (996w)", json.dumps(m))
        p3.screenshot(path=str(SHOTS / "e2e-mobile-home.png"))
        check(p3.locator("#menuBtn").is_visible(), "hamburger visible on mobile")
        p3.click("#menuBtn")
        check(p3.locator("#mobileMenu").is_visible() and p3.locator("#menuBtn").get_attribute("aria-expanded") == "true", "mobile menu opens with aria-expanded")
        p3.click("#mobileMenu a[href$='/faq/']")
        p3.wait_for_load_state("networkidle")
        check(p3.url == BASE + "/faq/" and p3.locator("h1").inner_text() == "FAQ", "mobile menu navigates to clean /faq/", p3.url)
        check(not p3.locator("#mobileMenu").is_visible(), "menu closed after navigation")
        # receipts table scrolls inside its region on mobile without page overflow
        p3.goto(BASE + "/receipts/", wait_until="networkidle")
        p3.wait_for_timeout(300)
        tbl = p3.evaluate("(() => { const s = document.querySelector('.table-scroll'); return {scrollable: s.scrollWidth > s.clientWidth + 10, pageOverflow: document.documentElement.scrollWidth - window.innerWidth}; })()")
        check(tbl["scrollable"] and tbl["pageOverflow"] <= 0, "mobile table scrolls inside .table-scroll (page stays fixed)", json.dumps(tbl))
        p3.screenshot(path=str(SHOTS / "e2e-mobile-receipts.png"))
        p3.goto(BASE + "/bench/", wait_until="networkidle")
        p3.wait_for_timeout(300)
        p3.click("#inject")
        check(p3.locator("#c-verdict").inner_text().lower() == "proven", "bench works on mobile")
        p3.screenshot(path=str(SHOTS / "e2e-mobile-bench.png"))
        check(len(errs3) == 0, "no page errors on mobile", "; ".join(errs3)[:120])
        ctx3.close()

        browser.close()
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except Exception:
        server.kill()

passed = sum(1 for ok, _, _ in checks if ok)
for ok, name, detail in checks:
    print(("PASS" if ok else "FAIL"), name, ("— " + detail) if detail else "")
print(f"\n{passed}/{len(checks)} browser checks passed")
json.dump(
    {"checks": len(checks), "passed": passed, "failures": [{"name": n, "detail": d} for ok, n, d in checks if not ok]},
    open(HERE / "e2e-report.json", "w", encoding="utf-8"),
    indent=2,
)
sys.exit(0 if passed == len(checks) else 1)
