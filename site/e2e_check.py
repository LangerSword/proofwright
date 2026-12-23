#!/usr/bin/env python3
"""Proofwright site browser checks (Playwright).

    PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
      /opt/data/.venv/bin/python site/e2e_check.py

Serves site/dist under the GitHub Pages path /proofwright/ on a random local port, drives the pages
in headless Chromium and asserts the behaviour (theme toggle, 367-square matrix filter, refund plate
steps, Adversary's bench, the interactive dawn greeting, docs routes, mobile layout).
"""
from __future__ import annotations

import functools
import http.server
import pathlib
import socketserver
import sys
import tempfile
import threading

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
DIST = HERE / 'dist'

results: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = '') -> None:
    results.append((bool(ok), name, detail))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):  # noqa: D401
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def serve() -> tuple[Server, str]:
    tmp = tempfile.mkdtemp(prefix='pw-site-')
    link = pathlib.Path(tmp) / 'proofwright'
    link.symlink_to(DIST, target_is_directory=True)
    handler = functools.partial(Quiet, directory=tmp)
    srv = Server(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    return srv, f'http://127.0.0.1:{port}/proofwright/'


def main() -> int:
    srv, BASE = serve()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=__import__('os').environ.get('BROWSER_BIN'))
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
        pg = ctx.new_page()
        bad: list[tuple[int, str]] = []
        errs: list[str] = []
        pg.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)

        # ---- every page loads under the /proofwright/ prefix
        pages = {
            '': 'Proofwright — Mutation testing for TypeScript',
            'bench/': 'The Adversary’s Bench — Proofwright',
            'receipts/': 'The Receipts — Proofwright',
            'faq/': 'FAQ — Proofwright',
            'docs/': 'Documentation — Proofwright',
            'docs/readme/': 'Project README — Proofwright docs',
            'docs/security/': 'Security notes — Proofwright docs',
            'morning-report/': 'Morning Handover — Proofwright',
            '404.html': 'Page not found — Proofwright',
        }
        for path, title in pages.items():
            r = pg.goto(BASE + path, wait_until='networkidle')
            pg.wait_for_timeout(250)
            check(r is not None and r.status == 200 and pg.title() == title, f'page loads: /{path or "(home)"}', pg.title())

        # ---- home: heading, fonts, nav
        pg.goto(BASE, wait_until='networkidle')
        pg.wait_for_timeout(400)
        h1 = ' '.join(pg.inner_text('h1').split())
        check(h1 == 'Tests that catch bugs while you sleep', 'home hero headline', h1)
        pg.evaluate('document.fonts.ready')
        pg.wait_for_timeout(300)
        check(pg.evaluate("getComputedStyle(document.querySelector('.greeting')).fontFamily.includes('Oswald') && getComputedStyle(document.querySelector('.gw')).fontFamily.includes('Georgia')"), 'original dawn type pairing')
        nav = pg.evaluate("[...document.querySelectorAll('.site-header a')].map(a => a.getAttribute('href'))")
        check('/proofwright/bench/' in nav and '/proofwright/receipts/' in nav and '/proofwright/docs/' in nav,
              'header links use /proofwright prefix', str(nav[:6]))

        # ---- theme toggle + persistence + background change
        bg_light = pg.evaluate("getComputedStyle(document.body).backgroundColor")
        pg.click('#theme')
        pg.wait_for_timeout(250)
        dark = pg.evaluate("document.documentElement.dataset.theme")
        bg_dark = pg.evaluate("getComputedStyle(document.body).backgroundColor")
        check(dark == 'dark' and bg_dark != bg_light, 'theme toggle switches to dark (background changes)', f'{bg_light} -> {bg_dark}')
        pg.reload(wait_until='networkidle')
        pg.wait_for_timeout(300)
        check(pg.evaluate("document.documentElement.dataset.theme") == 'dark', 'theme choice persists after reload')
        pg.click('#theme')
        pg.wait_for_timeout(200)
        check(pg.evaluate("document.documentElement.dataset.theme") == 'light', 'theme toggles back to light')

        # ---- 367-square matrix + legend filter
        pg.evaluate('window.scrollTo(0, 1700)')
        pg.wait_for_timeout(500)
        pg.click('#chapters [aria-controls=results]')
        sq = pg.query_selector_all('.matrix i')
        check(len(sq) == 367, 'matrix renders 367 squares', str(len(sq)))
        legends = pg.query_selector_all('.legend button')
        labels = [b.inner_text().split('\n')[0].strip() for b in legends]
        check(len(legends) == 5 and labels[0] == 'Tested and merged', 'five legend groups', str(labels))
        legends[0].click()
        pg.wait_for_timeout(250)
        dim = pg.query_selector_all('.matrix i.dim')
        check(len(dim) == 367 - 264 and legends[0].get_attribute('aria-pressed') == 'true',
              'selecting a group isolates it (103 others dimmed)', str(len(dim)))
        legends[0].click()
        pg.wait_for_timeout(200)
        check(len(pg.query_selector_all('.matrix i.dim')) == 0, 'clicking again restores all squares')

        # ---- refund plate: one change, start to finish
        pg.click('#chapters [aria-controls=method]')
        steps = pg.query_selector_all('.step')
        check(len(steps) == 4, 'refund example has four steps', str(len(steps)))
        steps[0].click()
        pg.wait_for_timeout(350)
        out0 = pg.inner_text('.plate output')
        check(out0.startswith('Day 30 has no test'), 'step 1 shows the untested boundary', out0)
        steps[3].click()
        pg.wait_for_timeout(350)
        out3 = pg.inner_text('.plate output')
        check('PR #254 merged' in out3 and pg.get_attribute('.plate', 'data-phase') == '3', 'step 4 ends on PR #254 merged', out3)

        # ---- dawn footer greeting (interactive word)
        pg.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        pg.wait_for_timeout(1100)
        check(pg.inner_text('#greetWord') == 'dev!', 'footer starts on “Good morning, dev!”')
        seen = []
        for _ in range(5):
            pg.click('#greetWord')
            pg.wait_for_timeout(160)
            seen.append(pg.inner_text('#greetWord'))
        check(seen == ['tester!', 'reviewer!', 'operator!', 'sleeper!', 'dev!'], 'clicking cycles dev → tester → reviewer → operator → sleeper → dev', str(seen))
        flags = pg.evaluate("({pop: document.getElementById('greetWord').classList.contains('pop'), boing: document.querySelector('.closing').classList.contains('boing')})")
        check(flags['pop'] and flags['boing'], 'click animates the word and the stickers', str(flags))
        pg.focus('#greetWord')
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(160)
        check(pg.inner_text('#greetWord') == 'tester!', 'keyboard Enter advances the greeting')
        check('tester!' in pg.get_attribute('#greetWord', 'aria-label'), 'aria-label follows the current word')
        pg.click('#greetWord')  # back to dev for a clean state
        pg.wait_for_timeout(120)
        mr_link = pg.evaluate("document.querySelector('.closing a').getAttribute('href')")
        check(mr_link == '/proofwright/docs/morning-report-sample/', 'dawn footer links to the morning report', mr_link)
        check(pg.request.get(BASE + mr_link[len('/proofwright/'):]).status == 200, 'morning report link returns 200')

        # ---- hidden state sanity: only 4 stickers, arrived class on view
        check(len(pg.query_selector_all('.closing .sticker')) == 4 and 'arrived' in pg.get_attribute('.closing', 'class'), 'dawn stickers revealed on scroll')

        # ---- Adversary's bench
        pg.goto(BASE + 'bench/', wait_until='networkidle')
        pg.wait_for_timeout(400)
        radios = pg.query_selector_all('input[name="bench-test"]')
        check(len(radios) == 2, 'bench has Boundary / Weak test choices', str(len(radios)))
        before = pg.inner_text('#readout')
        pg.click('#t-weak')
        pg.click('#inject')
        pg.wait_for_timeout(500)
        after = pg.inner_text('#readout')
        pressed = pg.get_attribute('#inject', 'aria-pressed')
        console = pg.inner_text('#console')
        check(after != before and pressed == 'true' and len(console) > 10, 'bench inject produces a verdict + log', after[:60].replace('\n', ' '))
        verdict = pg.inner_text('#c-verdict')
        check(verdict.strip() != '', 'bench verdict is set', verdict[:40])

        # ---- docs routes + morning-report stylesheet
        pg.goto(BASE + 'docs/', wait_until='networkidle')
        links = pg.evaluate("[...document.querySelectorAll('main a')].map(a => a.getAttribute('href')).filter(h => h && h.startsWith('/proofwright/docs/'))")
        doc_links = sorted(set(links))
        check(len(doc_links) >= 10, 'docs index lists all ten documents', str(len(doc_links)))
        bad_docs = []
        for l in doc_links:
            r = pg.request.get(BASE + l[len('/proofwright/'):])
            if r.status != 200:
                bad_docs.append(l)
        check(not bad_docs, 'every docs link returns 200', str(bad_docs[:3]))
        pg.goto(BASE + 'morning-report/', wait_until='networkidle')
        pg.wait_for_timeout(400)
        mh = pg.inner_text('h1')
        font = pg.evaluate("getComputedStyle(document.querySelector('h1')).fontFamily")
        check('morning report' in mh.lower() and 'Oswald' in font, 'morning-report keeps its design (Oswald headline)', f'{mh[:30]} / {font[:30]}')
        check(pg.request.get(BASE + 'bench/').status == 200 and pg.request.get(BASE + 'receipts/').status == 200, 'prefixed nav routes return 200')

        # ---- mobile
        mctx = browser.new_context(viewport={'width': 390, 'height': 844})
        mp = mctx.new_page()
        mbad: list[str] = []
        mp.on('pageerror', lambda e: mbad.append(str(e)))
        mp.goto(BASE, wait_until='networkidle')
        mp.wait_for_timeout(500)
        ov = mp.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        check(ov <= 1, 'mobile: no horizontal overflow at 390px', f'{ov}px')
        mp.click('#menuBtn')
        mp.wait_for_timeout(300)
        check(mp.get_attribute('#menuBtn', 'aria-expanded') == 'true' and 'open' in mp.get_attribute('#mobileMenu', 'class'), 'mobile menu opens')
        mp.click('#menuBtn')
        mp.wait_for_timeout(250)
        check(mp.get_attribute('#menuBtn', 'aria-expanded') == 'false', 'mobile menu closes')
        mp.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        mp.wait_for_timeout(900)
        mp.click('#greetWord')
        mp.wait_for_timeout(200)
        check(mp.inner_text('#greetWord') == 'tester!', 'mobile greeting click cycles the word')
        check(not mbad, 'mobile: no JS errors on home', str(mbad[:2]))
        mctx.close()

        # ---- polish layer: full-bleed at 2200, progress, spotlight, tilt, reveals, count-up, letters, reduced motion
        wctx = browser.new_context(viewport={'width': 2200, 'height': 900})
        wp = wctx.new_page()
        wp.goto(BASE + 'faq/', wait_until='networkidle')
        wp.wait_for_timeout(400)
        wsheet = wp.evaluate("(() => { const r=document.querySelector('.sheet').getBoundingClientRect(); return {w:r.width, vw:innerWidth, x:r.x}; })()")
        check(wsheet['w'] == wsheet['vw'] and wsheet['x'] == 0, 'full-bleed: no side gutters at 2200px', str(wsheet))
        check(wp.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth') <= 1, 'full-bleed: no horizontal overflow at 2200px')
        wctx.close()

        pg.goto(BASE, wait_until='networkidle')
        pg.wait_for_timeout(500)
        check(pg.evaluate("!!document.querySelector('.pw-progress')"), 'scroll progress hairline exists')
        pg.evaluate('window.scrollTo(0, 900)')
        pg.wait_for_timeout(250)
        tr = pg.evaluate("getComputedStyle(document.querySelector('.pw-progress')).transform")
        check(tr.startswith('matrix(') and tr != 'matrix(1, 0, 0, 1, 0, 0)', 'progress hairline tracks scroll', tr)
        pg.evaluate('window.scrollTo(0, 0)')
        pg.wait_for_timeout(200)
        pg.mouse.move(720, 320)
        pg.wait_for_timeout(250)
        check(pg.evaluate("document.querySelector('.mast').style.getPropertyValue('--hero-x')") != '', 'hero spotlight follows the pointer')
        box = pg.evaluate("(() => { const r=document.querySelector('.hero-window').getBoundingClientRect(); return {x:r.x+r.width/2, y:Math.min(innerHeight-80, r.y+120)}; })()")
        pg.mouse.move(box['x'], box['y'])
        pg.wait_for_timeout(350)
        tilt = pg.evaluate("({tx:document.querySelector('.hero-window').style.getPropertyValue('--tx'), ty:document.querySelector('.hero-window').style.getPropertyValue('--ty')})")
        check(tilt['tx'] != '' and tilt['ty'] != '' and (abs(float(tilt['tx'].replace('deg', ''))) > 0 or abs(float(tilt['ty'].replace('deg', ''))) > 0), 'hero window tilts with the pointer', str(tilt))
        for panel in ['method', 'install', 'results']:
            pg.click(f'#chapters [aria-controls={panel}]')
            pg.wait_for_selector(f'#{panel}', state='visible')
            h = pg.evaluate('document.documentElement.scrollHeight')
            for y in range(0, h, 500):
                pg.evaluate(f'window.scrollTo({{top:{y},behavior:"instant"}})')
                pg.wait_for_timeout(130)
        pg.wait_for_timeout(900)
        rev = pg.evaluate("({total: document.querySelectorAll('.pw-reveal').length, shown: document.querySelectorAll('.pw-reveal.pw-in').length})")
        check(rev['total'] >= 10 and rev['total'] == rev['shown'], 'scroll reveals all resolve visible', str(rev))
        pg.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        pg.wait_for_timeout(900)
        check(pg.evaluate("document.querySelectorAll('.greeting .greet-ch').length") >= 10, 'greeting letters wrapped for the hover wave')
        pg.wait_for_timeout(300)
        anim = pg.evaluate("getComputedStyle(document.querySelector('.closing .sticker')).animationName")
        check('sticker-bob' in anim, 'dawn stickers idle-bob', anim)

        pg.goto(BASE + 'receipts/', wait_until='networkidle')
        pg.wait_for_timeout(1800)
        nums = pg.evaluate("[...document.querySelectorAll('.stat .n')].map(e => e.textContent.trim())")
        check('367' in nums and '264' in nums and '3/3' in nums and '116' in nums, 'receipts count-up settles on the real numbers', str(nums))

        rctx = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        rp = rctx.new_page()
        rp.goto(BASE, wait_until='networkidle')
        rp.wait_for_timeout(500)
        rinfo = rp.evaluate("({reveals: document.querySelectorAll('.pw-reveal').length, progress: getComputedStyle(document.querySelector('.pw-progress')).display, win: getComputedStyle(document.querySelector('.hero-window')).animationName})")
        check(rinfo['reveals'] == 0 and rinfo['progress'] == 'none' and rinfo['win'] == 'none', 'reduced motion: no reveals, no progress animation, no float', str(rinfo))
        rctx.close()

        # ---- request + error hygiene
        check(not bad, 'no failed requests during the run', str(bad[:4]))
        check(not errs, 'no JavaScript or console errors during the run', str(errs[:3]))
        browser.close()
    srv.shutdown()

    fails = [r for r in results if not r[0]]
    for ok, name, detail in results:
        if not ok:
            print(f'FAIL: {name}' + (f' — {detail}' if detail else ''))
    print(f'{len(results) - len(fails)}/{len(results)} browser checks passed')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
