#!/usr/bin/env python3
"""Browser E2E gate for the Night Proof site (Playwright + headless Chromium).

    PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
      /opt/data/.venv/bin/python site/e2e_check.py

Opens site/index.html via file://, checks layout at three widths, drives the
Adversary's bench with pointer and keyboard, checks the FAQ disclosure, the
reduced-motion path, and mobile tap-target sizes. Writes evidence screenshots
to site/evidence/ and site/e2e-report.json.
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

    check(page.title().startswith("Night Proof"), "title loads", page.title())
    h1 = page.locator("h1").inner_text()
    check("We don’t count" in h1, "h1 copy", h1.replace("\n", " "))
    box = page.locator("h1").bounding_box()
    check(box is not None and box["y"] < 900, "h1 in first screen", str(box))

    # first Tab from a fresh load must reach the skip link
    page.keyboard.press("Tab")
    focused0 = page.evaluate("document.activeElement ? document.activeElement.className : null")
    check(focused0 == "skip", "first Tab from fresh load reaches skip link", str(focused0))
    outline0 = page.evaluate(
        "(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineWidth; })()"
    )
    check(outline0.startswith("solid"), "skip link shows focus outline", outline0)
    page.evaluate("document.activeElement && document.activeElement.blur()")

    for width, height in ((1440, 900), (1024, 768), (390, 844)):
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(150)
        over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(over <= 0, f"no horizontal overflow at {width}px", f"delta {over}")
        page.screenshot(path=str(SHOTS / f"e2e-{width}.png"), full_page=False)
    page.set_viewport_size({"width": 1440, "height": 900})

    # ------------------------------------------------------------------ bench, pointer
    check(page.locator("#console").get_attribute("data-state") == "idle", "bench starts idle")
    page.click("#inject")
    check(page.locator("#console").get_attribute("data-state") == "killed", "boundary test kills mutant", page.locator("#readout").inner_text()[:100])
    check(page.locator("#c-verdict").inner_text() == "PROVEN", "verdict PROVEN after kill")
    check(page.locator("#op8").inner_text() == ">", "code shows mutated operator")
    check(page.locator("#inject").get_attribute("aria-pressed") == "true", "inject button pressed state")

    page.check("#t-weak")
    check(page.locator("#console").get_attribute("data-state") == "survived", "weak test survives mutant", page.locator("#readout").inner_text()[:100])
    check(page.locator("#c-verdict").inner_text() == "NEEDS-HUMAN", "verdict NEEDS-HUMAN after survive")
    readout = page.locator("#readout").inner_text()
    check("bounce" in readout and "park" in readout, "survive copy explains bounce and park")

    page.click("#inject")
    check(
        page.locator("#console").get_attribute("data-state") == "idle" and page.locator("#op8").inner_text() == ">=",
        "reset returns to idle + healthy operator",
    )
    page.check("#t-boundary")
    page.click("#inject")
    check(page.locator("#readout").get_attribute("aria-live") == "polite", "result region is aria-live")

    # ------------------------------------------------------------------ keyboard
    page.focus("#inject")
    before = page.locator("#console").get_attribute("data-state")
    page.keyboard.press("Enter")
    after = page.locator("#console").get_attribute("data-state")
    check(before != after, "Enter on inject button toggles state", f"{before} -> {after}")

    second_summary = page.locator(".faq details").nth(1).locator("summary")
    second_summary.focus()
    was_open = second_summary.evaluate("el => el.parentElement.open")
    page.keyboard.press("Enter")
    now_open = second_summary.evaluate("el => el.parentElement.open")
    check(was_open != now_open, "Enter toggles a FAQ summary", f"{was_open} -> {now_open}")

    check(len(errors) == 0, "no console or page errors at 1440", "; ".join(errors)[:200])
    ctx.close()

    # ------------------------------------------------------------------ reduced motion
    ctx2 = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
    p2 = ctx2.new_page()
    err2: list[str] = []
    p2.on("pageerror", lambda e: err2.append(str(e)))
    p2.goto(URL, wait_until="load")
    durations = p2.evaluate(
        "['.btn','.site-nav a','.faq summary'].map(s => getComputedStyle(document.querySelector(s)).transitionDuration).join(',')"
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
    p3.click("#inject")
    check(p3.locator("#c-verdict").inner_text() == "PROVEN", "bench works on mobile")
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
