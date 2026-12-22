#!/usr/bin/env python3
"""Browser E2E gate for the Night Proof site (Playwright + headless Chromium).

    PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
      /opt/data/.venv/bin/python site/e2e_check.py

Opens site/index.html via file://, checks the reference layout at three widths,
drives the Adversary's bench with pointer and keyboard, checks the sticky header,
mobile menu, FAQ disclosure, reduced-motion path and mobile tap-target sizes.
Writes evidence screenshots to site/evidence/ and site/e2e-report.json.
"""
from __future__ import annotations

import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
URL = (HERE / "index.html").as_uri()
SHOTS = HERE / "evidence"
SHOTS.mkdir(exist_ok=True)

checks: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    checks.append((bool(ok), name, detail))


with sync_playwright() as pw:
    browser = pw.chromium.launch()

    # ------------------------------------------------------------------ desktop
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(URL, wait_until="load")
    page.wait_for_timeout(500)

    check(page.title().startswith("Night Proof"), "title loads", page.title())
    h1 = page.locator("h1").inner_text()
    check("Tests That Earn" in h1 and "Their Merge" in h1, "h1 copy", h1.replace("\n", " / "))

    # fonts embedded and applied
    fonts = page.evaluate(
        "({oswald: document.fonts.check('200 120px Oswald'), mona: document.fonts.check('420 16px \"Mona Sans\"'), n: document.fonts.size})"
    )
    check(fonts["oswald"] and fonts["mona"] and fonts["n"] == 2, "embed fonts load (Oswald + Mona Sans)", json.dumps(fonts))
    h1_style = page.evaluate(
        "(() => { const s = getComputedStyle(document.querySelector('h1')); return [s.fontFamily, s.fontSize, s.fontWeight, s.letterSpacing, s.lineHeight].join(' | '); })()"
    )
    check(h1_style.startswith("Oswald") and "120px" in h1_style and "200" in h1_style, "h1 is Oswald 200 at 120px", h1_style)

    box = page.locator("h1").bounding_box()
    check(box is not None and box["y"] < 900, "h1 in first screen", str({k: round(v) for k, v in box.items()}) if box else "")
    # hero window peeks below the fold
    win = page.locator(".hero-window").bounding_box()
    check(win is not None and win["y"] < 900 and win["y"] + win["height"] > 900, "hero app window peeks at the fold", str(round(win["y"])) if win else "")

    # header transparent over blue at top, solid paper after scroll
    hdr_top = page.evaluate(
        "(() => { const h = document.querySelector('.site-header'); const s = getComputedStyle(h); return {solid: h.classList.contains('solid'), bg: s.backgroundColor, color: s.color}; })()"
    )
    check(not hdr_top["solid"] and hdr_top["bg"] == "rgba(0, 0, 0, 0)" and "242, 242, 242" in hdr_top["color"], "header transparent + white at top", json.dumps(hdr_top))

    # first Tab from a fresh load must reach the skip link
    page.keyboard.press("Tab")
    focused0 = page.evaluate("document.activeElement ? document.activeElement.className : null")
    check(focused0 == "skip", "first Tab from fresh load reaches skip link", str(focused0))
    outline0 = page.evaluate(
        "(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineWidth; })()"
    )
    check(outline0.startswith("solid"), "skip link shows focus outline", outline0)
    page.evaluate("document.activeElement && document.activeElement.blur()")

    # layout at three widths
    for width, height in ((1440, 900), (1024, 768), (390, 844)):
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(170)
        over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(over <= 0, f"no horizontal overflow at {width}px", f"delta {over}")
        page.screenshot(path=str(SHOTS / f"e2e-{width}.png"), full_page=False)
    page.set_viewport_size({"width": 1440, "height": 900})

    # all images loaded with natural size, all local
    imgs = page.evaluate(
        "(() => [...document.images].map(i => ({src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0, w: i.naturalWidth})))()"
    )
    check(len(imgs) == 8 and all(i["ok"] for i in imgs), "8 local illustrations decode", json.dumps([i["src"] for i in imgs if not i["ok"]])[:160])
    check(all(i["src"].startswith("img/") for i in imgs), "no remote images")

    # features: images bottom-aligned in each row; headings equal height
    align = page.evaluate(
        """(() => {
          const imgs = [...document.querySelectorAll('.feature img')].map(i => i.getBoundingClientRect());
          const topRow = imgs.slice(0, 3).map(r => Math.round(r.top));
          const h3s = [...document.querySelectorAll('.feature h3')].map(h => Math.round(h.getBoundingClientRect().height));
          return {topRow, h3s};
        })()"""
    )
    check(max(align["topRow"]) - min(align["topRow"]) <= 2, "feature images align in row 1", str(align["topRow"]))
    check(len(set(align["h3s"][:3])) == 1, "feature titles share height in row 1", str(align["h3s"]))

    # sticky header turns solid on scroll
    page.evaluate("window.scrollTo(0, 800)")
    page.wait_for_timeout(400)
    hdr = page.evaluate(
        "(() => { const h = document.querySelector('.site-header'); const s = getComputedStyle(h); return {solid: h.classList.contains('solid'), bg: s.backgroundColor, pos: s.position}; })()"
    )
    check(hdr["solid"] and hdr["bg"] == "rgb(242, 242, 242)" and hdr["pos"] == "sticky", "header sticks + turns paper on scroll", json.dumps(hdr))
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(250)

    # ------------------------------------------------------------------ bench, pointer
    page.evaluate("document.getElementById('bench').scrollIntoView()")
    page.wait_for_timeout(200)
    check(page.locator("#console").get_attribute("data-state") == "idle", "bench starts idle")
    baseline = page.evaluate("window.__nightProofBench.baseline")
    check(baseline == {"boundary": True, "weak": True}, "both tests pass on healthy code (the trap)", json.dumps(baseline))

    page.click("#inject")
    check(page.locator("#console").get_attribute("data-state") == "killed", "boundary test kills mutant", page.locator("#readout").inner_text()[:120])
    check(page.locator("#c-verdict").inner_text().lower() == "proven", "verdict Proven after kill")
    check(page.locator("#op8").inner_text() == ">", "code shows mutated operator")
    check(page.locator("#inject").get_attribute("aria-pressed") == "true", "inject button pressed state")
    check(not page.locator("#mutbadge").is_hidden(), "mutant badge appears when injected")
    check("shippingCents(5000) returned 299" in page.locator("#readout").inner_text(), "readout names the concrete values")

    page.check("#t-weak")
    check(
        page.locator("#console").get_attribute("data-state") == "idle" and page.locator("#op8").inner_text() == ">=",
        "changing the test removes the mutant and resets the bench",
    )
    check(page.locator("#tcode").inner_text() == "typeof shippingCents(50) === 'number'", "test code line follows the radio")
    page.click("#inject")
    check(page.locator("#console").get_attribute("data-state") == "survived", "weak test survives mutant", page.locator("#readout").inner_text()[:120])
    check(page.locator("#c-verdict").inner_text().lower() == "needs-human", "verdict Needs-human after survive")
    readout = page.locator("#readout").inner_text()
    check("bounce" in readout.lower() and "park" in readout.lower(), "survive copy explains bounce and park")

    page.click("#inject")
    check(
        page.locator("#console").get_attribute("data-state") == "idle" and page.locator("#op8").inner_text() == ">=",
        "reset returns to idle + healthy operator",
    )
    check(page.locator("#mutbadge").is_hidden(), "mutant badge hides on reset")
    page.check("#t-boundary")
    page.click("#inject")
    check(page.locator("#readout").get_attribute("aria-live") == "polite" and page.locator("#readout").get_attribute("role") == "status", "result region is live status")
    counters = page.evaluate("['c-inj','c-kill','c-surv'].map(id => document.getElementById(id).textContent).join(' | ')")
    check(counters == "3 injected | 2 killed | 1 survived", "counters track injections", counters)

    # ------------------------------------------------------------------ keyboard
    page.focus("#inject")
    before = page.locator("#console").get_attribute("data-state")
    page.keyboard.press("Enter")
    after = page.locator("#console").get_attribute("data-state")
    check(before != after, "Enter on inject button toggles state", f"{before} -> {after}")

    page.evaluate("document.getElementById('faq').scrollIntoView()")
    page.wait_for_timeout(200)
    second_summary = page.locator(".faq details").nth(1).locator("summary")
    second_summary.focus()
    was_open = second_summary.evaluate("el => el.parentElement.open")
    page.keyboard.press("Enter")
    now_open = second_summary.evaluate("el => el.parentElement.open")
    check(was_open != now_open, "Enter toggles a FAQ summary", f"{was_open} -> {now_open}")
    check(now_open is True and page.locator(".faq details").nth(1).locator(".answer").is_visible(), "FAQ answer becomes visible when open")

    check(len(errors) == 0, "no console or page errors at 1440", "; ".join(errors)[:200])
    ctx.close()

    # ------------------------------------------------------------------ reduced motion
    ctx2 = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
    p2 = ctx2.new_page()
    err2: list[str] = []
    p2.on("pageerror", lambda e: err2.append(str(e)))
    p2.goto(URL, wait_until="load")
    durations = p2.evaluate(
        "['.btn','.site-header','.faq summary'].map(s => getComputedStyle(document.querySelector(s)).transitionDuration).join(',')"
    )
    check(all(d in ("0s", "0ms") for d in durations.split(",")), "reduced-motion kills transitions", durations)
    check(len(err2) == 0, "no page errors under reduced motion")
    ctx2.close()

    # ------------------------------------------------------------------ mobile
    ctx3 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    p3 = ctx3.new_page()
    err3: list[str] = []
    p3.on("pageerror", lambda e: err3.append(str(e)))
    p3.goto(URL, wait_until="load")
    p3.wait_for_timeout(400)
    small = p3.evaluate(
        """(() => {
          const out = [];
          for (const el of document.querySelectorAll('a, button, input, summary')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            if (r.height < 24 || r.width < 24) out.push({tag: el.tagName, text: (el.textContent || '').trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height)});
          }
          return out;
        })()"""
    )
    check(len(small) == 0, "mobile controls at least 24px", json.dumps(small)[:200])
    check(p3.locator("#menuBtn").is_visible(), "hamburger menu visible on mobile")
    check(p3.evaluate("getComputedStyle(document.querySelector('.nav-left')).display") == "none", "desktop nav hidden on mobile")
    p3.click("#menuBtn")
    check(p3.locator("#mobileMenu").is_visible() and p3.locator("#menuBtn").get_attribute("aria-expanded") == "true", "menu opens with aria-expanded")
    p3.click("#mobileMenu a[href='#bench']")
    p3.wait_for_timeout(350)
    check(not p3.locator("#mobileMenu").is_visible() and p3.locator("#menuBtn").get_attribute("aria-expanded") == "false", "menu closes after choosing a section")
    p3.click("#inject")
    check(p3.locator("#c-verdict").inner_text().lower() == "proven", "bench works on mobile")
    p3.screenshot(path=str(SHOTS / "e2e-390-bench.png"))
    check(len(err3) == 0, "no page errors on mobile")
    ctx3.close()

    browser.close()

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
