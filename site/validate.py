#!/usr/bin/env python3
"""Night Proof site validator — structural, accessibility, contrast and content checks.

Runs with the Python standard library only:
    python3 site/validate.py

Exit code 0 = all checks pass. Every check prints PASS / FAIL with detail.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
INDEX = os.path.join(HERE, "index.html")

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
SKIP_TAGS = {"script", "style", "svg"}

results: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    results.append((bool(ok), name, detail))


class Collector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tags: list[tuple[str, dict[str, str | None]]] = []
        self.imgs: list[dict[str, str | None]] = []
        self.ids: list[str] = []
        self.anchors: list[dict[str, str | None]] = []
        self.buttons: list[dict[str, str | None]] = []
        self.inputs: list[dict[str, str | None]] = []
        self.labels: list[dict[str, str | None]] = []
        self.summaries = 0
        self.details = 0
        self.fieldsets = 0
        self.legends = 0
        self.h_tags: list[int] = []
        self.stack: list[str] = []
        self.mismatches: list[str] = []
        self.in_script = False
        self.script_text: list[str] = []
        self.style_text: list[str] = []
        self.in_style = False
        self.has_aria_live = False
        self.has_role_status = False
        self.in_title = False
        self.title = ""
        self.skip_first: str | None = None
        self.svg_depth = 0
        self.svg_opts: list[bool] = []
        self.svg_ok = True

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        self.tags.append((tag, a))
        if tag == "title":
            self.in_title = True
        if tag == "script":
            self.in_script = True
        if tag == "style":
            self.in_style = True
        if "id" in a and a["id"]:
            self.ids.append(a["id"] or "")
        if tag == "a":
            self.anchors.append(a)
            if self.skip_first is None:
                self.skip_first = a.get("href") or ""
        if tag == "button":
            self.buttons.append(a)
        if tag == "input":
            self.inputs.append(a)
        if tag == "label":
            self.labels.append(a)
        if tag == "img":
            self.imgs.append(a)
        if tag == "summary":
            self.summaries += 1
        if tag == "details":
            self.details += 1
        if tag == "fieldset":
            self.fieldsets += 1
        if tag == "legend":
            self.legends += 1
        if re.fullmatch(r"h[1-6]", tag):
            self.h_tags.append(int(tag[1]))
        if "aria-live" in a and (a["aria-live"] or "") in ("polite", "assertive"):
            self.has_aria_live = True
        if a.get("role") == "status":
            self.has_role_status = True
        if tag == "svg":
            self.svg_depth += 1
            self.svg_opts.append(a.get("aria-hidden") == "true" or bool(a.get("aria-label")))
        if tag not in VOID and tag not in SKIP_TAGS:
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
        if tag == "svg" and self.svg_depth:
            self.svg_depth -= 1
            ok = self.svg_opts.pop()
            self.svg_ok = self.svg_ok and ok
        if tag in VOID or tag in SKIP_TAGS:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        elif tag in self.stack:
            while self.stack and self.stack[-1] != tag:
                self.mismatches.append(f"unclosed <{self.stack.pop()}> before </{tag}>")
            if self.stack:
                self.stack.pop()
        else:
            self.mismatches.append(f"stray </{tag}>")

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title += data
        if self.in_script:
            self.script_text.append(data)
        if self.in_style:
            self.style_text.append(data)


def lum(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))

    def channel(c: float) -> float:
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def contrast(a: str, b: str) -> float:
    la, lb = lum(a), lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def main() -> int:
    html = open(INDEX, encoding="utf-8").read()
    c = Collector()
    c.feed(html)
    c.close()
    style = "".join(c.style_text)
    script = "".join(c.script_text)
    fonts_css_path = os.path.join(HERE, "fonts.css")
    fonts_css = open(fonts_css_path, encoding="utf-8").read() if os.path.exists(fonts_css_path) else ""
    all_css = style + "\n" + fonts_css
    html_no_script = re.sub(r"<script\b.*?</script>", "", html, flags=re.S)

    # --- document basics -------------------------------------------------------------
    check(html.lstrip().lower().startswith("<!doctype html>"), "doctype html")
    check('lang="en"' in html, "html lang attribute")
    check('<meta charset="utf-8">' in html, "charset utf-8")
    check('name="viewport"' in html and "width=device-width" in html, "responsive viewport meta")
    check(len(c.title.strip()) >= 20, "title length", c.title.strip())
    desc = re.search(r'<meta name="description" content="([^"]+)"', html)
    check(bool(desc) and len(desc.group(1)) > 60, "meta description", f"{len(desc.group(1)) if desc else 0} chars")
    check(not c.mismatches and not c.stack, "tag balance", "; ".join(c.mismatches + [f"open <{t}>" for t in c.stack])[:200])

    # --- structure -------------------------------------------------------------------
    h1s = [h for h in c.h_tags if h == 1]
    h2s = [h for h in c.h_tags if h == 2]
    h3s = [h for h in c.h_tags if h == 3]
    check(len(h1s) == 1, "exactly one h1", f"{len(h1s)} found")
    check(len(h2s) >= 6, "at least six h2 (sections + footer columns)", f"{len(h2s)} found")
    check(len(h3s) >= 8, "feature + bench + run h3 headings", f"{len(h3s)} found")
    prev, skip = 0, None
    for lvl in c.h_tags:
        if prev and lvl > prev + 1:
            skip = f"h{prev} -> h{lvl}"
            break
        prev = lvl
    check(skip is None, "heading levels do not skip", skip or "ok")
    check(len(c.ids) == len(set(c.ids)), "ids unique", f"{len(c.ids)} ids")
    check(c.skip_first == "#main" and 'class="skip"' in html, "skip link is the first anchor", str(c.skip_first))
    sections = re.findall(r'<section[^>]*\bid="([a-z0-9-]+)"', html)
    check(len(sections) == 5 and "rule" in sections and "bench" in sections and "receipts" in sections and "faq" in sections, "five anchored sections", ", ".join(sections))

    # --- internal anchors & local files ------------------------------------------------
    missing_anchors = []
    for a in c.anchors:
        href = a.get("href") or ""
        if href.startswith("#") and href != "#" and href[1:] not in c.ids:
            missing_anchors.append(href)
    check(not missing_anchors, "hash links resolve to ids", ", ".join(missing_anchors) or "ok")
    missing_files = []
    for a in c.anchors:
        href = (a.get("href") or "").split("#")[0]
        if href and not href.startswith("#") and not re.match(r"^[a-z]+:", href) and not href.startswith("//"):
            if not os.path.exists(os.path.join(HERE, href)):
                missing_files.append(href)
    for a in c.imgs:
        src = a.get("src") or ""
        if src and not os.path.exists(os.path.join(HERE, src)):
            missing_files.append(src)
    check(not missing_files, "local links and images exist", ", ".join(missing_files) or "ok")
    doc_links = sorted({(a.get("href") or "") for a in c.anchors if (a.get("href") or "").startswith("docs/")})
    check(len(doc_links) >= 7, "paper-trail links present", f"{len(doc_links)}: {', '.join(doc_links)}")
    imgs = sorted({(a.get("src") or "") for a in c.imgs})
    check(len(imgs) == 8 and all(s.startswith("img/") for s in imgs), "8 local illustration assets", f"{len(imgs)}: {', '.join(imgs)}")

    # --- no network / no inline handlers ---------------------------------------------
    external = []
    for tag, a in c.tags:
        for attr in ("src", "href"):
            v = a.get(attr) or ""
            if re.match(r"^(https?:)?//", v):
                external.append(f"<{tag} {attr}={v[:50]}>")
    check(not external, "no external links or assets", ", ".join(external) or "ok")
    css_urls = re.findall(r"url\(([^)]+)\)", all_css)
    bad_urls = [u for u in css_urls if not u.strip().strip("\"'").startswith("data:")]
    check(not bad_urls, "CSS url() only embeds data URIs", ", ".join(bad_urls)[:120] or f"{len(css_urls)} data URIs")
    check('<link rel="stylesheet" href="fonts.css">' in html and os.path.exists(fonts_css_path), "fonts stylesheet linked locally", f"{len(fonts_css) // 1024} KB")
    inline_handlers = re.findall(r"\son[a-z]+\s*=", html_no_script)
    check(not inline_handlers, "no inline event handlers", f"{len(inline_handlers)} found")
    check("javascript:" not in html.lower(), "no javascript: hrefs")
    check(not re.search(r"\beval\s*\(|new\s+Function|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|https?://", script), "script makes no network calls / no eval")
    check("http" not in html_no_script.lower().replace("http-equiv", ""), "no http references in markup")

    # --- fonts -----------------------------------------------------------------------
    check(all_css.count("data:font/woff2;base64,") == 2, "two fonts embedded as data URIs (Oswald, Mona Sans)")
    check("font-family:Oswald" in fonts_css and 'font-family:"Mona Sans"' in fonts_css, "Oswald heading + Mona Sans body @font-face in fonts.css")
    check("--font-heading:Oswald" in style and '--font-body:"Mona Sans"' in style, "type tokens map to the embedded fonts")
    check(len(set(re.findall(r"font-family\s*:\s*([^;}]+)", html, re.I))) == 3, "three font-family roles in the page (heading, body, mono)")
    check(len(set(re.findall(r"border-radius\s*:\s*([^;}]+)", html))) == 3, "three radius values only (3px, 8px 8px 0 0, 50%)")
    check("border-radius:999px" not in style, "no pill overload")
    check(os.path.exists(os.path.join(HERE, "LICENSES.md")), "font license notes present (LICENSES.md)")

    # --- accessibility basics --------------------------------------------------------
    radio_inputs = [i for i in c.inputs if (i.get("type") or "") == "radio"]
    label_for = {l.get("for") for l in c.labels if l.get("for")}
    check(len(radio_inputs) == 2 and all((i.get("id") or "") in label_for for i in radio_inputs), "radio inputs have labels", f"{len(radio_inputs)} radios")
    check(c.fieldsets >= 1 and c.legends >= 1, "radio group has fieldset + legend")
    check(c.has_aria_live and c.has_role_status, "result uses role=status + aria-live")
    check(c.details == 6 and c.summaries == 6, "FAQ uses six details/summary pairs", f"{c.details} details / {c.summaries} summaries")
    check(all(b.get("type") == "button" for b in c.buttons), "buttons declare type=button", f"{len(c.buttons)} buttons")
    check(len(c.buttons) == 2, "two buttons: menu + inject", f"{len(c.buttons)}")
    check(c.svg_ok, "every svg is aria-hidden or labelled")
    check(all("alt" in a for a in c.imgs), "every img has an alt attribute", f"{len(c.imgs)} imgs")
    named_imgs = [a for a in c.imgs if (a.get("alt") or "").strip()]
    check(len(named_imgs) == 7, "seven content images carry alt text (hero dial is decorative)", f"{len(named_imgs)}")
    check('aria-label="Sections"' in html and 'aria-label="Mobile sections"' in html, "nav landmarks have accessible names")
    check(html.count("aria-labelledby=") >= 5, "sections labelled by their headings")
    check('aria-expanded="false"' in html and 'aria-controls="mobileMenu"' in html, "mobile menu button state + target")
    check("aria-pressed" in html and 'aria-pressed="false"' in html, "inject button exposes pressed state")
    check('role="img" aria-label="The Night Proof app window' in html, "hero window has a text alternative")

    # --- CSS gates -------------------------------------------------------------------
    tokens = ["--blue", "--blue-deep", "--paper", "--paper-2", "--ink", "--muted", "--on-blue", "--on-blue-dim", "--line", "--line-blue", "--fail", "--font-heading", "--font-body", "--font-mono", "--shell", "--content"]
    missing_tokens = [t for t in tokens if t not in style]
    check(not missing_tokens, "design tokens defined", ", ".join(missing_tokens) or f"{len(tokens)} tokens")
    check(":focus-visible" in style, "focus-visible rule")
    check("prefers-reduced-motion:reduce" in style.replace(" ", ""), "reduced-motion media query")
    check(":root" in style and "clamp(" in style, "root tokens + fluid clamp type")
    check("@media (max-width:960px)" in style and "@media (max-width:640px)" in style, "two responsive breakpoints")
    check(".hero-rays" in style and ".hero-dial" in style, "hero art layers present")

    # --- contrast (WCAG 2.x ratios, AA thresholds) -----------------------------------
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
    ]
    bad = []
    for name, fg, bg, need in pairs:
        ratio = contrast(fg, bg)
        if ratio < need:
            bad.append(f"{name}: {ratio:.2f} < {need}")
    check(not bad, "token contrast pairs meet AA/AAA", "; ".join(bad) or f"{len(pairs)} pairs, min {min(contrast(f, b) for _, f, b, _ in pairs):.2f}")

    # --- script syntax ---------------------------------------------------------------
    with tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False, encoding="utf-8") as f:
        f.write(script)
        tmp = f.name
    try:
        proc = subprocess.run(["node", "--check", tmp], capture_output=True, text=True, timeout=30)
        check(proc.returncode == 0, "inline script parses (node --check)", (proc.stderr or "").strip()[:160])
    finally:
        os.unlink(tmp)

    # --- content contract & real claims ----------------------------------------------
    slots = set(re.findall(r'data-slot="([a-z]+)"', html))
    need_slots = {"brand", "headline", "thesis", "action", "inventory", "proof", "constraints"}
    check(need_slots <= slots, "content-slot contract present", f"{len(slots)} slots: {', '.join(sorted(slots))}")
    check(html.count("data-artifact=") >= 1, "artifact marker present", str(html.count("data-artifact=")))
    for needle, label in (
        ("Tests That Earn", "headline"),
        ("367", "queue size 367"),
        ("284", "mutable-site count 284"),
        ("33.6", "live run 33.6 s"),
        ("mut-5e82265397", "live mutant 1"),
        ("mut-1de4b449c6", "live mutant 2"),
        ("np-src-pricing-shipping-L6-L11", "live unit id"),
        ("PR #101", "fixture/live PR 101"),
        ("109", "109 fleet tests"),
    ):
        check(needle in html, f"real claim present: {label}")
    check("if (orderCents > 5000) base = 0;" in script and "if (orderCents >= 5000) base = 0;" in script, "bench has healthy + mutated implementations")
    check("needs-human" in html.lower(), "needs-human honesty language present")
    check("Proven" in script and "Needs-human" in script and "Idle" in script, "bench covers Proven, Needs-human, Idle verdicts")
    check("hermesagent.com" not in html.lower() and "hermes agent" not in html.lower(), "no Hermes brand names or assets in the page copy")
    check(len(html.encode()) < 300_000, "page weight under 300 KB (fonts embedded)", f"{len(html) / 1024:.1f} KB")
    art = sum(os.path.getsize(os.path.join(HERE, "img", f)) for f in os.listdir(os.path.join(HERE, "img")) if f.endswith(".png"))
    check(art < 2_000_000, "illustration payload under 2 MB", f"{art / 1024:.0f} KB")
    check(len(html) > 20_000, "page has substantive markup", f"{len(html) / 1024:.0f} KB")

    # --- report ----------------------------------------------------------------------
    passed = sum(1 for ok, _, _ in results if ok)
    failed = [r for r in results if not r[0]]
    for ok, name, detail in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))
    print(f"\n{passed}/{len(results)} checks passed" + (f", {len(failed)} failed" if failed else ""))
    out = {"checks": len(results), "passed": passed, "failed": len(failed), "failures": [{"name": n, "detail": d} for _, n, d in failed]}
    with open(os.path.join(HERE, "validation-report.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
