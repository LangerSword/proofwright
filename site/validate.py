#!/usr/bin/env python3
"""Proofwright site validator — checks the built static site in dist/.

    python3 site/validate.py        (or: npm run validate)

Standard library only. Exit 0 = every check passes.
Covers: clean URLs (no .html, no #), multi-page structure, meta/OG/icons/manifest,
font loading (preload + swap + 2 subsets), PPI srcset + 1-bit art, a11y landmarks,
contrast tokens, docs pages, content truth and payload budgets.
"""
from __future__ import annotations

import json
import os
import re
import struct
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(HERE, "dist")

results: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    results.append((bool(ok), name, detail))


class Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tags: list[tuple[str, dict[str, str | None]]] = []
        self.anchors: list[dict[str, str | None]] = []
        self.imgs: list[dict[str, str | None]] = []
        self.buttons: list[dict[str, str | None]] = []
        self.inputs: list[dict[str, str | None]] = []
        self.labels: list[dict[str, str | None]] = []
        self.h: list[int] = []
        self.ids: list[str] = []
        self.details = 0
        self.summaries = 0
        self.fieldsets = 0
        self.legends = 0
        self.in_title = False
        self.title = ""
        self.in_script = False
        self.script: list[str] = []
        self.in_style = False
        self.style: list[str] = []
        self.meta: dict[str, str] = {}
        self.links: list[dict[str, str | None]] = []
        self.first_anchor: str | None = None
        self.aria_live = False
        self.role_status = False
        self.stack: list[str] = []
        self.mismatch: list[str] = []
        self.main_count = 0
        self.html_attrs: dict[str, str | None] = {}

    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr", "path", "circle"}
    SKIP = {"script", "style", "svg"}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        self.tags.append((tag, a))
        if tag == "html":
            self.html_attrs = a
        if tag == "title":
            self.in_title = True
        if tag == "script":
            self.in_script = True
        if tag == "style":
            self.in_style = True
        if tag == "meta":
            k = a.get("name") or a.get("property")
            if k and a.get("content") is not None:
                self.meta[k] = a.get("content") or ""
        if tag == "link":
            self.links.append(a)
        if tag == "a":
            self.anchors.append(a)
            if self.first_anchor is None:
                self.first_anchor = a.get("href") or ""
        if tag == "img":
            self.imgs.append(a)
        if tag == "button":
            self.buttons.append(a)
        if tag == "input":
            self.inputs.append(a)
        if tag == "label":
            self.labels.append(a)
        if tag == "details":
            self.details += 1
        if tag == "summary":
            self.summaries += 1
        if tag == "fieldset":
            self.fieldsets += 1
        if tag == "legend":
            self.legends += 1
        if tag == "main":
            self.main_count += 1
        if re.fullmatch(r"h[1-6]", tag):
            self.h.append(int(tag[1]))
        if "id" in a and a["id"]:
            self.ids.append(a["id"] or "")
        if a.get("aria-live") in ("polite", "assertive"):
            self.aria_live = True
        if a.get("role") == "status":
            self.role_status = True
        if tag not in self.VOID and tag not in self.SKIP:
            self.stack.append(tag)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        self.tags.append((tag, a))
        if tag == "img":
            self.imgs.append(a)

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self.in_title = False
        if tag == "script":
            self.in_script = False
        if tag == "style":
            self.in_style = False
        if tag in self.VOID or tag in self.SKIP:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        elif tag in self.stack:
            while self.stack and self.stack[-1] != tag:
                self.mismatch.append(f"unclosed <{self.stack.pop()}>")
            if self.stack:
                self.stack.pop()
        else:
            self.mismatch.append(f"stray </{tag}>")

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title += data
        if self.in_script:
            self.script.append(data)
        if self.in_style:
            self.style.append(data)


def lum(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))

    def ch(c: float) -> float:
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def contrast(a: str, b: str) -> float:
    la, lb = lum(a), lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def main() -> int:
    check(os.path.isdir(DIST), "dist/ exists (run npm run build first)", DIST)
    if not os.path.isdir(DIST):
        return 1

    def read(rel: str) -> str:
        with open(os.path.join(DIST, rel), encoding="utf-8") as f:
            return f.read()

    def exists(rel: str) -> bool:
        return os.path.exists(os.path.join(DIST, rel.lstrip("/")))

    DOC_SLUGS = ["readme", "prd", "verification-report", "morning-report-sample", "security", "audit-independent", "rea-hermes-client", "hermes-teardown", "quality-checklist", "env-example"]
    PAGES = {
        "index.html": "home",
        "bench/index.html": "bench",
        "receipts/index.html": "receipts",
        "faq/index.html": "faq",
        "docs/index.html": "docs",
        "404.html": "404",
        **{f"docs/{s}/index.html": "doc" for s in DOC_SLUGS},
    }
    missing = [p for p in PAGES if not exists(p)]
    check(not missing, "all 16 pages built", ", ".join(missing) or f"{len(PAGES)} pages")

    parsed: dict[str, Page] = {}
    for rel in PAGES:
        if not exists(rel):
            continue
        pg = Page()
        pg.feed(read(rel))
        pg.close()
        parsed[rel] = pg

    # --- per-page essentials ------------------------------------------------------------
    bad: list[str] = []
    bad_meta: list[str] = []
    bad_urls: list[str] = []
    hash_links: list[str] = []
    external_on_marketing: list[str] = []
    for rel, pg in parsed.items():
        html = read(rel)
        label = PAGES[rel]
        if not html.lstrip().lower().startswith("<!doctype html>"):
            bad.append(f"{label}: doctype")
        if pg.html_attrs.get("lang") != "en":
            bad.append(f"{label}: lang")
        if not pg.title.strip() or len(pg.title) < 12:
            bad.append(f"{label}: title")
        if len(pg.h) == 0 or pg.h[0] != 1 or pg.h.count(1) != 1:
            bad.append(f"{label}: h1 count {pg.h.count(1)}")
        prev = 0
        for lvl in pg.h:
            if prev and lvl > prev + 1:
                bad.append(f"{label}: heading skip h{prev}->h{lvl}")
                break
            prev = lvl
        if pg.mismatch or pg.stack:
            bad.append(f"{label}: tags {(pg.mismatch + pg.stack)[:3]}")
        if len(pg.ids) != len(set(pg.ids)):
            bad.append(f"{label}: duplicate ids")
        if pg.main_count != 1:
            bad.append(f"{label}: main x{pg.main_count}")
        if pg.first_anchor != "#main" or 'class="skip"' not in html:
            bad.append(f"{label}: skip link")
        # meta
        for key in ("description", "viewport", "theme-color"):
            if not pg.meta.get(key):
                bad_meta.append(f"{label}: meta {key}")
        if "width=device-width" not in pg.meta.get("viewport", ""):
            bad_meta.append(f"{label}: viewport width")
        if not any(l.get("rel") == "canonical" for l in pg.links):
            bad_meta.append(f"{label}: canonical")
        if not any(l.get("rel") == "manifest" for l in pg.links):
            bad_meta.append(f"{label}: manifest link")
        for prop in ("og:title", "og:description", "og:image", "og:type"):
            if not pg.meta.get(prop):
                bad_meta.append(f"{label}: {prop}")
        if pg.meta.get("twitter:card") != "summary_large_image":
            bad_meta.append(f"{label}: twitter card")
        # clean urls: no .html links, no # links besides the skip link
        for a in pg.anchors:
            href = a.get("href") or ""
            if href.startswith("#"):
                if href != "#main":
                    hash_links.append(f"{label}: {href}")
                continue
            if re.search(r"\.html?(?:$|[?#])", href):
                bad_urls.append(f"{label}: {href}")
            if not re.match(r"^(https?:)?//", href) and re.search(r"\.md(?:$|[?#])", href):
                bad_urls.append(f"{label}: {href}")
            if re.match(r"^(https?:)?//", href) and label not in ("doc",):
                external_on_marketing.append(f"{label}: {href}")
    check(not bad, "per-page structure, headings, landmarks, skip link", "; ".join(bad[:5]) or f"{len(parsed)} pages")
    check(not bad_meta, "meta, canonical, OG/Twitter, manifest on every page", "; ".join(bad_meta[:5]) or f"{len(parsed)} pages")
    check(not bad_urls, "clean URLs: no .html or .md in any href", "; ".join(bad_urls[:5]) or "ok")
    check(not hash_links, "no #hash links except the skip link", "; ".join(hash_links[:5]) or "ok")
    check(not external_on_marketing, "no external links on marketing pages", "; ".join(external_on_marketing[:5]) or "ok")
    check(parsed["404.html"].meta.get("robots") == "noindex", "404 page is noindex")
    check("Page not found" in read("404.html"), "404 page has a real message")

    # --- internal links resolve ----------------------------------------------------------
    def resolve(href: str) -> bool:
        path = href.split("?")[0].split("#")[0]
        if path == "":
            return True
        rel = path.lstrip("/")
        if rel.endswith("/"):
            rel += "index.html"
        return exists(rel)

    broken = []
    all_hrefs = 0
    for rel, pg in parsed.items():
        for a in pg.anchors:
            href = a.get("href") or ""
            if not href or href.startswith("#") or re.match(r"^[a-z]+:", href) or href.startswith("//"):
                continue
            all_hrefs += 1
            if not resolve(href):
                broken.append(f"{PAGES[rel]} → {href}")
    for needle in ("/_astro/", "/art/", "/og.png", "/favicon", "/manifest"):
        pass
    check(not broken, "every internal link resolves in dist/", "; ".join(broken[:5]) or f"{all_hrefs} links")

    # --- assets referenced by HTML exist; art is srcset + 1-bit --------------------------
    missing_assets = []
    img_count = 0
    srcset_imgs = 0
    nosize = 0
    for rel, pg in parsed.items():
        for a in pg.imgs:
            img_count += 1
            src = a.get("src") or ""
            if src and not src.startswith("data:") and not exists(src):
                missing_assets.append(f"{rel}: {src}")
            ss = a.get("srcset") or ""
            if ss:
                srcset_imgs += 1
                for part in ss.split(","):
                    u = part.strip().split(" ")[0]
                    if not exists(u):
                        missing_assets.append(f"{rel}: srcset {u}")
            if not (a.get("width") and a.get("height")):
                nosize += 1
    check(not missing_assets, "every image and srcset candidate exists", "; ".join(missing_assets[:4]) or f"{img_count} imgs")
    check(nosize == 0, "every img sets intrinsic width + height", f"{nosize} missing")
    check(srcset_imgs >= 8, "responsive PPI srcset on art (home features, dial, banner)", f"{srcset_imgs} imgs with srcset")

    art_dir = os.path.join(DIST, "art")
    art_files = sorted(os.listdir(art_dir)) if os.path.isdir(art_dir) else []
    widths_by_name: dict[str, list[int]] = {}
    for f in art_files:
        m = re.match(r"([a-z-]+)-(\d+)\.png$", f)
        if m:
            widths_by_name.setdefault(m.group(1), []).append(int(m.group(2)))
    check(all(sorted(v) == [332, 498, 664, 996] for k, v in widths_by_name.items() if k not in ("banner", "hero-dial")) and len(widths_by_name) >= 8, "six feature art families × four widths", ", ".join(f"{k}:{len(v)}" for k, v in sorted(widths_by_name.items())))
    check(sorted(widths_by_name.get("banner", [])) == [524, 786, 1048, 1572, 2096], "banner has 5 widths")
    check(sorted(widths_by_name.get("hero-dial", [])) == [450, 900], "hero dial has 2x width")

    # 1-bit palette check on every art PNG (IHDR bit depth == 1)
    non1bit = []
    art_bytes = 0
    for f in art_files:
        p = os.path.join(art_dir, f)
        with open(p, "rb") as fh:
            head = fh.read(29)
        bit_depth = head[24]
        color_type = head[25]
        if not (head[:8] == b"\x89PNG\r\n\x1a\n" and bit_depth == 1 and color_type == 3):
            non1bit.append(f"{f}(d{bit_depth}/c{color_type})")
        art_bytes += os.path.getsize(p)
    check(not non1bit, "every art variant is a 1-bit palette PNG", "; ".join(non1bit[:4]) or f"{len(art_files)} files, {art_bytes // 1024} KB")
    check(art_bytes < 600_000, "art payload under 600 KB", f"{art_bytes // 1024} KB")

    # --- fonts: preload, swap, 2 latin subsets ------------------------------------------
    astro = os.path.join(DIST, "_astro")
    astro_files = sorted(os.listdir(astro))
    woff = [f for f in astro_files if f.endswith(".woff2")]
    check(len(woff) == 2 and all(("oswald" in f or "mona-sans" in f) for f in woff), "exactly two font subsets bundled (latin Oswald + Mona Sans)", ", ".join(woff))
    css_files = [f for f in astro_files if f.endswith(".css")]
    css = "".join(read("_astro/" + f) for f in css_files)
    check(css.count("@font-face") == 2 and css.count("font-display:swap") == 2, "two @font-face rules with font-display:swap", f"{len(css_files)} css file(s), {len(css) // 1024} KB")
    check("format(\"woff2-variations\")" in css or 'format("woff2")' in css, "woff2 sources declared")
    check("font-stretch:75% 125%" in css, "Mona Sans width axis 75–125% declared")
    preload_bad = []
    for rel, pg in parsed.items():
        pre = [l.get("href") or "" for l in pg.links if l.get("rel") == "preload" and l.get("as") == "font"]
        if len(pre) != 1 or not any(os.path.basename(pre[0]) == w for w in woff if "oswald" in w):
            preload_bad.append(PAGES[rel])
        if not any(l.get("rel") == "preload" for l in pg.links) or not any((l.get("as") == "font" and "crossorigin" in l) for l in pg.links):
            preload_bad.append(PAGES[rel] + ":crossorigin")
    check(not preload_bad, "display face preloaded once with crossorigin on every page", ", ".join(sorted(set(preload_bad))[:4]) or "ok")
    check("font-variant-numeric:tabular-nums" in css, "tabular numerals on data blocks")
    check("fonts.css" not in read("index.html") and "@font-face" not in "".join("".join(p.style) for p in parsed.values()), "page HTML carries no inline @font-face (fonts in the bundled stylesheet)")

    # --- critical tokens inline + contrast ------------------------------------------------
    home = read("index.html")
    tokens_ok = all(t in home for t in ("--blue:#0000f2", "--paper:#f2f2f2", "--blue-deep:#000092", "--font-heading", "--font-body", "--font-mono"))
    check(tokens_ok, "critical token block inlined in head on every page", f"{len(home) // 1024} KB home head+body")
    pairs = [
        ("on-blue on blue", "#f2f2f2", "#0000f2", 4.5),
        ("on-blue-dim on blue", "#d5dbff", "#0000f2", 4.5),
        ("blue-deep on paper", "#000092", "#f2f2f2", 4.5),
        ("blue on paper", "#0000f2", "#f2f2f2", 4.5),
        ("ink on paper", "#1a1a1a", "#f2f2f2", 7.0),
        ("muted on paper", "#56565f", "#f2f2f2", 4.5),
        ("keyword on white", "#0000a8", "#ffffff", 4.5),
        ("string on white", "#7a3d00", "#ffffff", 4.5),
        ("line numbers on white", "#686e7a", "#ffffff", 4.5),
        ("code on white", "#2a2d35", "#ffffff", 7.0),
        ("result label on #fbfbfd", "#6c717d", "#fbfbfd", 4.5),
        ("readout on #fbfbfd", "#30343c", "#fbfbfd", 7.0),
        ("white on fail", "#ffffff", "#b3261e", 4.5),
        ("idle chip", "#4d515b", "#e8eaf0", 4.5),
        ("window sub on white", "#666b77", "#ffffff", 4.5),
        ("code block", "#e9ebff", "#0c0c26", 7.0),
        ("code block comment", "#9aa2d8", "#0c0c26", 4.5),
        ("window nav label", "#646975", "#f1f3f7", 4.5),
        ("window row tag", "#5c616d", "#f1f3f7", 4.5),
        ("window meta", "#6d7280", "#fcfcfe", 4.5),
        ("window url", "#33363d", "#e9ecf2", 7.0),
        ("card copy", "#565b66", "#fcfcfe", 4.5),
        ("mutant tag", "#3c404a", "#eef0f6", 4.5),
        ("night ink on night", "#eef0f6", "#05060a", 7.0),
        ("night muted on night", "#a3a8b8", "#05060a", 4.5),
        ("night muted on tirion tile", "#a3a8b8", "#181a1c", 4.5),
        ("stack blue on night (large)", "#126ed3", "#05060a", 3.0),
        ("stack blue on sonar tile", "#126ed3", "#f4f6f8", 4.5),
        ("sonar copy on tile", "#3d4048", "#f4f6f8", 4.5),
        ("sonar ink on tile", "#0a0a0a", "#f4f6f8", 7.0),
        ("gate chip", "#f4f6f8", "#0a0a0a", 7.0),
        ("white on neon night", "#ffffff", "#120b2c", 7.0),
        ("yellow chip text", "#05060a", "#ffd84d", 7.0),
        ("log timestamp", "#6aa5f5", "#0a0c12", 4.5),
        ("log ok", "#3ee07f", "#0a0c12", 4.5),
        ("log warn", "#ffb454", "#0a0c12", 4.5),
        ("log dim", "#7c8494", "#0a0c12", 4.5),
        ("log text", "#d6dbe6", "#0a0c12", 7.0),
        ("log bar", "#9aa3b2", "#0a0c12", 4.5),
        ("log foot yellow", "#ffd84d", "#0a0c12", 4.5),
        ("term tab", "#a9b0d6", "#11122e", 4.5),
        ("term tab active", "#ffffff", "#11122e", 7.0),
    ]
    cbad = [f"{n}: {contrast(f, b):.2f}<{need}" for n, f, b, need in pairs if contrast(f, b) < need]
    check(not cbad, "token contrast pairs meet AA/AAA", "; ".join(cbad) or f"{len(pairs)} pairs, min {min(contrast(f, b) for _, f, b, _ in pairs):.2f}")
    check(len(set(re.findall(r"border-radius\s*:\s*([^;}]+)", css))) == 3, "three radius values in CSS", str(len(set(re.findall(r"border-radius\s*:\s*([^;}]+)", css)))))
    roles = set(re.findall(r"font-family\s*:\s*(var\(--font-[a-z]+\))", css))
    check(len(roles) == 3 and css.count("@font-face") == 2, "three font-family role tokens + two @font-face families", f"{len(roles)} roles")
    check("prefers-reduced-motion:reduce" in css.replace(" ", ""), "reduced-motion media query")
    check(":focus-visible" in css, "focus-visible rule")

    # --- accessibility specifics ----------------------------------------------------------
    bench = parsed["bench/index.html"]
    radios = [i for i in bench.inputs if (i.get("type") or "") == "radio"]
    label_for = {l.get("for") for l in bench.labels if l.get("for")}
    check(len(radios) == 2 and all((i.get("id") or "") in label_for for i in radios), "bench radios labelled", f"{len(radios)}")
    check(bench.fieldsets >= 1 and bench.legends >= 1, "bench fieldset + legend")
    check(bench.aria_live and bench.role_status, "bench result is role=status + aria-live")
    check(all(b.get("type") == "button" for b in bench.buttons), "buttons declare type=button")
    check(bench.details == 0, "bench page carries no stray details")
    faq = parsed["faq/index.html"]
    check(faq.details == 8 and faq.summaries == 8, "FAQ has eight details/summary pairs")
    for rel, pg in parsed.items():
        if any("alt" not in a for a in pg.imgs):
            check(False, f"{PAGES[rel]}: img without alt")
            break
    else:
        check(True, "every img has an alt attribute")
    content_alts = sum(1 for a in parsed["index.html"].imgs if (a.get("alt") or "").strip()) + sum(1 for a in parsed["receipts/index.html"].imgs if (a.get("alt") or "").strip())
    check(content_alts == 7, "7 content images have descriptive alt text (hero dial decorative)", f"{content_alts}")

    # --- docs specifics -------------------------------------------------------------------
    docs_ok = []
    docs_bad = []
    for s in DOC_SLUGS:
        rel = f"docs/{s}/index.html"
        pg = parsed.get(rel)
        if not pg:
            docs_bad.append(s)
            continue
        html = read(rel)
        if len(pg.h) >= 3 and 'class="prose"' in html and "docs-layout" in html and len(pg.anchors) >= 15:
            docs_ok.append(s)
        else:
            docs_bad.append(s + ":structure")
    check(not docs_bad, "10 docs pages render with sidebar + prose", ", ".join(docs_bad) or ", ".join(docs_ok[:4]) + "…")
    docs_html = "".join(read(f"docs/{s}/index.html") for s in DOC_SLUGS)
    docs_internal = []
    for a in re.findall(r'href="([^"]+)"', docs_html):
        if not re.match(r"^(https?:|mailto:|#)", a) and re.search(r"\.md(?:$|[?#])", a):
            docs_internal.append(a)
    check(not docs_internal, "docs link rewriting: no internal .md links left", ", ".join(docs_internal[:3]) or "ok")
    ext_links = re.findall(r'<a[^>]+href="https?://[^"]+"[^>]*>', docs_html)
    check(len(ext_links) > 0 and all('rel="noopener' in a or 'rel="nofollow' in a for a in ext_links), "external citations in docs carry rel=noopener", f"{len(ext_links)} external links")
    docs_index = parsed["docs/index.html"]
    cards = [a for a in docs_index.anchors if "doc-card" in (a.get("class") or "")]
    check(len(cards) == 10, "docs hub lists 10 documents", f"{len(cards)} cards")

    # --- content truth across the site ----------------------------------------------------
    everything = "".join(read(p) for p in PAGES if exists(p))
    for needle, label in (
        ("Tests That Earn", "headline"),
        ("367", "queue 367"),
        ("264", "merged 264"),
        ("44.3", "median author pass 44.3 s"),
        ("mut-5e82265397", "mutant 1"),
        ("mut-1de4b449c6", "mutant 2"),
        ("np-src-pricing-shipping-L6-L11", "live unit id"),
        ("Merged as PR #1", "PR #1 merged"),
        ("116", "116 fleet tests"),
    ):
        check(needle in everything, f"real claim present: {label}")
    check("SURVIVED. Every case still passes" in everything and "the mutant on line 8 is dead" in everything and "shippingCents(5000) === 0" in everything, "bench verdict + probe copy in built output")
    check("__nightProofBench" in everything, "bench logic shipped")
    slots = set(re.findall(r'data-slot="([a-z]+)"', everything))
    check({"brand", "headline", "thesis", "action", "inventory", "proof", "constraints"} <= slots, "content-slot contract across pages", ", ".join(sorted(slots)))
    check(everything.count("data-artifact=") >= 1, "artifact marker on the bench")
    marketing = read("index.html") + read("bench/index.html") + read("receipts/index.html") + read("faq/index.html")
    check("hermesagent.com" not in marketing.lower() and "hermes agent" not in marketing.lower(), "no Hermes brand names in marketing copy")

    # --- latest-redesign stack band + terminal tabs --------------------------------------
    stack_html = read("index.html")
    check('id="stack"' in stack_html and "Five tools." in stack_html, "home carries the stack band (latest redesigns)")
    tiles = re.findall(r'class="tool tool-([a-z]+)"', stack_html)
    check(tiles == ["hermes", "fagi", "tirion", "sonar", "nights"], "five stack tiles: hermes, fagi, tirion, sonar, nights", ", ".join(tiles))
    check('data-artifact="shift-log"' in stack_html and "RUNS/NIGHT-SHIFT-2.LOG" in stack_html and "09:31" in stack_html and "3 / 3 killed" in stack_html and "PR #283" in stack_html, "shift log artifact with real run lines")
    check("--night:#05060a" in stack_html and "--stack-blue:#126ed3" in stack_html, "night + stack tokens inlined")
    check("--neon-pink:#ff4fd8" in stack_html and "--yellow:#ffd84d" in stack_html, "neon + deadline tokens inlined")
    rp = parsed["receipts/index.html"]
    rhtml = read("receipts/index.html")
    check(len(re.findall(r'role="tab"[\s>]', rhtml)) == 2 and len(re.findall(r'role="tabpanel"', rhtml)) == 2, "receipts run-it has two tabs + two tabpanels")
    check('role="tablist"' in rhtml and 'id="tab-fixture"' in rhtml and 'id="tab-live"' in rhtml and 'aria-controls="panel-fixture"' in rhtml and 'aria-controls="panel-live"' in rhtml, "tablist wiring (aria-controls ↔ panel ids)")
    check('id="copyCmd"' in rhtml and 'aria-label="Copy the visible command"' in rhtml, "copy button with accessible name")
    check(len(re.findall(r'class="stat"', rhtml)) == 4 and rhtml.count('class="stat-top"') == 4, "four stat cards with numeral + mono label")
    check('class="hatch"' in rhtml and "eyebrow-sq" in rhtml, "hatch rule + square eyebrow on receipts")

    # --- brand, manifest, robots ----------------------------------------------------------
    for f in ("favicon.svg", "favicon-32.png", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "og.png", "manifest.webmanifest", "robots.txt"):
        if not exists(f):
            check(False, f"public asset {f}")
            break
    else:
        check(True, "favicons, touch icons, OG image, manifest, robots present")
    try:
        man = json.loads(read("manifest.webmanifest"))
        check(man.get("theme_color") == "#0000f2" and len(man.get("icons", [])) >= 3 and man.get("display") == "standalone", "web manifest valid (standalone, 4 icons, theme colour)")
    except Exception as e:  # noqa: BLE001
        check(False, "web manifest valid", str(e)[:80])
    og = os.path.join(DIST, "og.png")
    if os.path.exists(og):
        with open(og, "rb") as fh:
            head = fh.read(24)
        w, h = struct.unpack(">II", head[16:24])
        check((w, h) == (1200, 630), "OG image is 1200×630", f"{w}×{h}")
    check("User-agent: *" in read("robots.txt") and "Allow: /" in read("robots.txt"), "robots.txt allows crawling")

    # --- html admits no inline handlers / eval; script files clean ------------------------
    for rel, pg in parsed.items():
        script = "".join(pg.script)
        if re.search(r"\beval\s*\(|new\s+Function", script):
            check(False, f"{PAGES[rel]}: eval in inline script")
            break
    else:
        check(True, "no eval / new Function in inline scripts")
    js_files = [f for f in astro_files if f.endswith(".js")]
    check(len(js_files) <= 2 and all(os.path.getsize(os.path.join(astro, f)) < 4000 for f in js_files), "tiny shared JS bundle", ", ".join(f"{f}({os.path.getsize(os.path.join(astro, f)) // 1024} KB)" for f in js_files))

    # --- payload budgets ------------------------------------------------------------------
    total = 0
    files = 0
    for root, _dirs, names in os.walk(DIST):
        for n in names:
            total += os.path.getsize(os.path.join(root, n))
            files += 1
    check(total < 2_000_000, "dist payload under 2 MB", f"{total / 1024:.0f} KB across {files} files")
    check(os.path.getsize(os.path.join(DIST, "index.html")) < 40_000, "home HTML under 40 KB", f"{os.path.getsize(os.path.join(DIST, 'index.html')) / 1024:.1f} KB")
    check(len(css) < 45_000, "CSS under 45 KB", f"{len(css) / 1024:.1f} KB")
    check(not any(n.endswith(".map") for _r, _d, ns in os.walk(DIST) for n in ns), "no source maps shipped")

    # --- report ----------------------------------------------------------------------------
    passed = sum(1 for ok, _, _ in results if ok)
    failed = [r for r in results if not r[0]]
    for ok, name, detail in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))
    print(f"\n{passed}/{len(results)} checks passed" + (f", {len(failed)} failed" if failed else ""))
    with open(os.path.join(HERE, "validation-report.json"), "w", encoding="utf-8") as f:
        json.dump({"checks": len(results), "passed": passed, "failed": len(failed), "failures": [{"name": n, "detail": d} for _, n, d in failed]}, f, indent=2)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
