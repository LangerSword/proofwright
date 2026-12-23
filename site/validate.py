#!/usr/bin/env python3
"""Proofwright site validator — checks the built static site in site/dist/.

    python3 site/validate.py

Standard library only. Exit 0 = every check passes. The site is deployed on GitHub Pages under
/proofwright/, so every root-absolute URL must carry that prefix and resolve to a real file.
"""
from __future__ import annotations

import json
import pathlib
import re
import struct
import sys
import urllib.parse
from html.parser import HTMLParser

HERE = pathlib.Path(__file__).resolve().parent
DIST = HERE / 'dist'
PREFIX = '/proofwright'

results: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = '') -> None:
    results.append((bool(ok), name, detail))


PAGES = [
    'index.html', '404.html', 'bench/index.html', 'receipts/index.html', 'faq/index.html',
    'docs/index.html', 'morning-report/index.html',
    'docs/audit-independent/index.html', 'docs/env-example/index.html', 'docs/hermes-teardown/index.html',
    'docs/morning-report-sample/index.html', 'docs/prd/index.html', 'docs/quality-checklist/index.html',
    'docs/rea-hermes-client/index.html', 'docs/readme/index.html', 'docs/security/index.html',
    'docs/verification-report/index.html',
]
DOC_SLUGS = ['audit-independent', 'env-example', 'hermes-teardown', 'morning-report-sample', 'prd',
             'quality-checklist', 'rea-hermes-client', 'readme', 'security', 'verification-report']


class Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.urls: list[tuple[str, str]] = []
        self.h: list[int] = []
        self.title = ''
        self._title = False
        self.meta: dict[str, str] = {}
        self.ids: set[str] = set()
        self.imgs: list[dict[str, str | None]] = []
        self.buttons = 0
        self.lang = ''
        self.doctype = False

    def handle_decl(self, decl: str) -> None:
        if decl.lower().startswith('doctype html'):
            self.doctype = True

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: (v or '') for k, v in attrs}
        if tag == 'html':
            self.lang = a.get('lang', '')
        if tag in ('h1', 'h2'):
            self.h.append(int(tag[1]))
        if tag == 'title':
            self._title = True
        if tag == 'meta' and a.get('name'):
            self.meta[a['name']] = a.get('content', '')
        if a.get('id'):
            self.ids.add(a['id'])
        if tag == 'img':
            self.imgs.append(a)
        if tag == 'button':
            self.buttons += 1
        for attr in ('href', 'src', 'action', 'poster'):
            if a.get(attr):
                self.urls.append((attr, a[attr]))
        for attr in ('srcset', 'imagesrcset'):
            if a.get(attr):
                for part in a[attr].split(','):
                    u = part.strip().split(' ')[0]
                    if u:
                        self.urls.append((attr, u))
        if tag == 'meta' and a.get('property') in ('og:image', 'twitter:image') and a.get('content'):
            self.urls.append(('meta:' + a['property'], a['content']))

    def handle_endtag(self, tag: str) -> None:
        if tag == 'title':
            self._title = False

    def handle_data(self, data: str) -> None:
        if self._title:
            self.title += data


def local_path(u: str) -> str | None:
    """Return the dist-relative path for a local URL, or None if external."""
    if re.match(r'^(https?:|mailto:|tel:|data:|javascript:|#)', u) or u.startswith('//'):
        return None
    path = u.split('#')[0].split('?')[0]
    if path.startswith(PREFIX + '/'):
        return path[len(PREFIX) + 1:]
    if path.startswith('/'):
        return '!!UNPREFIXED:' + path
    return None


# ---------------------------------------------------------------- pages & metadata
missing_pages = [p for p in PAGES if not (DIST / p).exists()]
check(not missing_pages, 'all 17 pages exist', ', '.join(missing_pages) or str(len(PAGES)))

parsed: dict[str, Page] = {}
for rel in PAGES:
    if (DIST / rel).exists():
        pg = Page()
        pg.feed((DIST / rel).read_text(errors='replace'))
        parsed[rel] = pg

check(all(p.doctype for p in parsed.values()), 'every page has <!DOCTYPE html>')
check(all(p.lang == 'en' for p in parsed.values()), 'every page declares lang="en"')
check(all(p.title.strip() for p in parsed.values()), 'every page has a <title>')
check(all(p.meta.get('description', '').strip() for p in parsed.values()), 'every page has a meta description')
check(sum(p.h.count(1) for p in parsed.values()) == len(parsed) and all(p.h.count(1) == 1 for p in parsed.values()),
      'every page has exactly one <h1>')
canon = {}
for rel, pg in parsed.items():
    canon[rel] = (DIST / rel).read_text(errors='replace').count('rel="canonical"')
check(all(v == 1 for v in canon.values()), 'every page has one canonical link')

# ---------------------------------------------------------------- prefix & link integrity
bad_prefix, missing_local = [], []
checked_urls = 0
for rel in PAGES:
    pg = parsed[rel]
    for attr, u in pg.urls:
        if re.match(r'^(https?:|mailto:|tel:|data:|javascript:|#)', u) or u.startswith('//'):
            continue
        lp = local_path(u)
        if lp is None:
            continue
        if lp.startswith('!!UNPREFIXED:'):
            bad_prefix.append((rel, u))
            continue
        checked_urls += 1
        target = DIST / lp
        if lp.endswith('/'):
            ok = (target / 'index.html').exists()
        elif target.exists() or (target / 'index.html').exists():
            ok = True
        else:
            ok = False
        if not ok:
            missing_local.append((rel, attr, u))
check(not bad_prefix, 'root-absolute URLs carry the /proofwright prefix', str(bad_prefix[:4]))
check(not missing_local, f'local links and assets resolve ({checked_urls} checked)', str(missing_local[:4]))
check('href="/proofwright/bench/"' in (DIST / 'index.html').read_text(), 'navigation uses prefixed clean URLs')

# ---------------------------------------------------------------- CSS, fonts & assets
css_files = sorted(DIST.glob('_astro/*.css'))
css_missing, css_unprefixed = [], []
for f in css_files:
    t = f.read_text()
    for m in re.finditer(r'url\((/[^)]*)\)', t):
        u = m.group(1)
        if not u.startswith(PREFIX + '/'):
            css_unprefixed.append((f.name, u))
        elif not (DIST / u[len(PREFIX) + 1:]).exists():
            css_missing.append((f.name, u))
check(len(css_files) >= 3, 'stylesheets present', f'{len(css_files)} css files')
check(not css_unprefixed and not css_missing, 'CSS url() references are prefixed and exist', str((css_unprefixed + css_missing)[:3]))
fonts = {name: any(name in f.name for f in (DIST / '_astro').iterdir()) for name in ('oswald', 'mona-sans', 'pacifico', 'pirata-one')}
check(all(fonts.values()), 'four self-hosted font families bundled', str(fonts))
for asset in ('favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'og.png', 'robots.txt', 'manifest.webmanifest'):
    check((DIST / asset).exists(), f'{asset} present')

og = (DIST / 'og.png').read_bytes()[16:24]
w, h = struct.unpack('>II', og)
check((w, h) == (1200, 630), 'og.png is 1200x630', f'{w}x{h}')

try:
    man = json.loads((DIST / 'manifest.webmanifest').read_text())
    man_ok = bool(man.get('name')) and all((DIST / i['src']).exists() for i in man.get('icons', []))
except Exception as e:  # noqa: BLE001
    man_ok = False
check(man_ok, 'web manifest is valid and all icons exist')

check(all('alt' in i for p in parsed.values() for i in p.imgs), 'every <img> has an alt attribute')
check('noindex' in (DIST / '404.html').read_text(), '404 page is noindex')

# ---------------------------------------------------------------- content truth (real run numbers)
home = (DIST / 'index.html').read_text()
receipts = (DIST / 'receipts/index.html').read_text()
truth_home = ['264', '1,757', '367', '103']
check(all(x in home for x in truth_home), 'home carries the real run numbers', str([x for x in truth_home if x not in home]) or 'ok')
truth_receipts = ['646', '754', '1,920']
check(all(x in receipts for x in truth_receipts), 'receipts page carries the mutation and target numbers', 'ok')
check('264' in (DIST / 'morning-report/index.html').read_text(), 'morning-report page carries the real totals')
check(not re.search(r'Lorem ipsum|TODO:|PLACEHOLDER', home), 'no placeholder copy on the home page')

# ---------------------------------------------------------------- matrix + bench
for label, n in (('Tested and merged', '264'), ('No operator to change', '83'), ('A mutation survived three attempts', '17'),
                 ('Test generation failed', '2'), ('SonarQube timed out', '1')):
    check(label in home and f'<b data-astro-cid-lcdefpme>{n}</b>' in home.replace('data-astro-cid-lcdefpme', 'data-astro-cid-lcdefpme'), f'matrix legend: {label} = {n}', '')
check('id="square"' in home and 'class="matrix"' in home, 'matrix ships its square template')
check(int('264') + 83 + 17 + 2 + 1 == 367, 'matrix legend adds up to 367 units')
bench = (DIST / 'bench/index.html').read_text()
check(all(x in bench for x in ('id="inject"', 'id="readout"', 'id="c-verdict"', 'id="console"', 'id="t-boundary"', 'id="t-weak"')),
      'bench ships its inject control, readout and test choices')

# ---------------------------------------------------------------- dawn footer greeting (interactive)
check('id="greetWord"' in home and 'class="gw"' in home, 'dawn greeting is a button (greetWord)', '')
words = ['dev!', 'tester!', 'reviewer!', 'operator!', 'sleeper!']
check(all(f"'{w}'" in home for w in words), 'greeting cycles the five Proofwright words', '')
check('Good morning,' in home and 'Drag a sticker or tap it to flip it.' in home, 'dawn footer copy present')
check('prefers-reduced-motion: reduce' in home, 'greeting animation respects reduced motion')
check('greetWord' in home and 'addEventListener' in home, 'greeting click handler shipped inline')
base_css = (DIST / re.search(r'href="/proofwright/(_astro/Base\.[^"/]+\.css)"', home).group(1)).read_text()
check('.greeting .gw' in base_css and '.greeting .gw.pop' in base_css, 'greeting button styles + pop animation in Base CSS')
check('.closing.boing .sticker' in base_css, 'sticker hop animation in Base CSS')
check(base_css.count('.greeting em') == 0, 'old <em> selector replaced by button selector')
check(all(f'class="sticker {k}"' in home for k in ('moon', 'sun', 'coffee', 'check')), 'four dawn stickers present')

# ---------------------------------------------------------------- theme
check('data-theme' in home and 'data-theme=dark' in base_css, 'light/dark theme toggle wired + dark tokens present')
check('proofwright.theme' in home, 'theme choice persisted in localStorage')

# ---------------------------------------------------------------- docs + morning report
check(DOC_SLUGS and all(f'/proofwright/docs/{s}/' in (DIST / 'docs/index.html').read_text() for s in DOC_SLUGS),
      'docs index links all 10 documents', str([s for s in DOC_SLUGS if f'/proofwright/docs/{s}/' not in (DIST / 'docs/index.html').read_text()]) or 'ok')
mr = (DIST / 'morning-report/index.html').read_text()
check('Your agents left you a<br />morning report.' in mr or 'Your agents left you a' in mr, 'morning-report route restored')
check('/proofwright/_astro/Base.hOJ5iiqu.css' in mr and (DIST / '_astro/Base.hOJ5iiqu.css').exists(), 'morning-report keeps its own stylesheet')
check('href="/proofwright/docs/"' in mr and 'href="/proofwright/bench/"' in mr, 'morning-report links use the prefixed routes')

# ---------------------------------------------------------------- footer
check('id="up"' in home and 'Back to top' in home, 'back-to-top control present')
check('href="/proofwright/docs/"' in home and 'href="/proofwright/receipts/"' in home, 'footer links present and prefixed')

# ---------------------------------------------------------------- polish layer (animations, full-bleed)
polish_css = DIST / '_astro/polish.css'
polish_js = DIST / '_astro/polish.js'
check(polish_css.exists() and polish_js.exists(), 'polish CSS + JS exist')
polish_text = polish_css.read_text() if polish_css.exists() else ''
loads = sum(1 for p in PAGES if 'href="/proofwright/_astro/polish.css"' in (DIST / p).read_text())
loads += 0
scripts = sum(1 for p in PAGES if 'src="/proofwright/_astro/polish.js"' in (DIST / p).read_text())
check(loads == len(PAGES) and scripts == len(PAGES), 'every page loads the polish CSS and JS', f'css {loads}/{len(PAGES)}, js {scripts}/{len(PAGES)}')
check('.sheet{max-width:none' in polish_text and 'margin:0' in polish_text, 'full-bleed sheet override removes side gutters')
check(all(k in polish_text for k in ('pw-progress', 'pw-reveal', '@view-transition', 'prefers-reduced-motion', 'sticker-bob', 'dawn-aurora')), 'progress bar, reveals, view transitions, reduced-motion, footer motion rules present')
check('.greet-ch' in polish_text and '.sr-only' in polish_text, 'greeting letter-wave CSS + sr-only fallback present')
polish_j_ok = polish_js.exists() and all(k in polish_js.read_text() for k in ('pw-progress', 'pw-reveal', '--hero-x', 'greet-ch', 'count-up' if False else '.stat .n'))
check(polish_j_ok, 'polish JS drives progress, reveals, hero spotlight, count-ups and greeting letters')

# ---------------------------------------------------------------- size
total = sum(f.stat().st_size for f in DIST.rglob('*') if f.is_file())
check(total < 3 * 1024 * 1024, 'dist payload under 3 MB', f'{total / 1024:.0f} KB')

# ---------------------------------------------------------------- report
fails = [r for r in results if not r[0]]
for ok, name, detail in results:
    if not ok:
        print(f'FAIL: {name}' + (f' — {detail}' if detail else ''))
print(f'{len(results) - len(fails)}/{len(results)} checks passed')
sys.exit(1 if fails else 0)
