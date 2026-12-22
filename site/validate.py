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
SKIP_TAGS = {"script", "style", "svg"}  # svg has self-closing children; we do not balance-check it

results: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    results.append((bool(ok), name, detail))


class Collector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tags: list[tuple[str, dict[str, str | None]]] = []
        self.ids: list[str] = []
        self.anchors: list[dict[str, str | None]] = []
        self.buttons: list[dict[str, str | None]] = []
        self.inputs: list[dict[str, str | None]] = []
        self.labels: list[dict[str, str | None]] = []
        self.links: list[dict[str, str | None]] = []
        self.summaries = 0
        self.details = 0
        self.fieldsets = 0
        self.legends = 0
        self.h_tags: list[tuple[int, str]] = []
        self.stack: list[str] = []
        self.mismatches: list[str] = []
        self.in_script = False
        self.script_text: list[str] = []
        self.style_text: list[str] = []
        self.in_style = False
        self.has_aria_live = False
        self.has_role_status = False
        self.text_chunks: list[str] = []
        self.in_title = False
        self.title = ""
        self.skip_first: str | None = None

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
        if tag == "link":
            self.links.append(a)
        if tag == "summary":
            self.summaries += 1
        if tag == "details":
            self.details += 1
        if tag == "fieldset":
            self.fieldsets += 1
        if tag == "legend":
            self.legends += 1
        if re.fullmatch(r"h[1-6]", tag):
            self.h_tags.append((int(tag[1]), ""))
        if "aria-live" in a and (a["aria-live"] or "") in ("polite", "assertive"):
            self.has_aria_live = True
        if a.get("role") == "status":
            self.has_role_status = True
        # balance stack (ignore void + svg internals + self-closing)
        if tag not in VOID and tag not in SKIP_TAGS:
            self.stack.append(tag)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.tags.append((tag, dict(attrs)))
        if tag == "img" or tag == "link":
            a = dict(attrs)
            if tag == "img":
                self.links.append(a)

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self.in_title = False
        if tag == "script":
            self.in_script = False
        if tag == "style":
            self.in_style = False
        if tag in VOID or tag in SKIP_TAGS:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        elif tag in self.stack:
            # unwind to the matching tag, record the implicit closes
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
        if not (self.in_script or self.in_style):
            self.text_chunks.append(data)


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
    h1s = [h for h in c.h_tags if h[0] == 1]
    h2s = [h for h in c.h_tags if h[0] == 2]
    check(len(h1s) == 1, "exactly one h1", f"{len(h1s)} found")
    check(len(h2s) >= 5, "at least five section h2", f"{len(h2s)} found")
    prev = 0
    skip = None
    for lvl, _ in c.h_tags:
        if prev and lvl > prev + 1:
            skip = f"h{prev} -> h{lvl}"
            break
        prev = lvl
    check(skip is None, "heading levels do not skip", skip or "ok")
    check(len(c.ids) == len(set(c.ids)), "ids unique", f"{len(c.ids)} ids")
    check(c.skip_first == "#main" and 'class="skip"' in html, "skip link is the first anchor", str(c.skip_first))
    sections = re.findall(r"<section[^>]*\bid=\"([a-z0-9-]+)\"", html)
    check(len(sections) >= 7, "section landmarks with ids", ", ".join(sections))

    # --- internal anchors & local links ------------------------------------------------
    missing_anchors = []
    for a in c.anchors:
        href = a.get("href") or ""
        if href.startswith("#") and href != "#":
            if href[1:] not in c.ids:
                missing_anchors.append(href)
    check(not missing_anchors, "hash links resolve to ids", ", ".join(missing_anchors) or "ok")
    missing_files = []
    for a in c.anchors:
        href = (a.get("href") or "").split("#")[0]
        if href and not href.startswith("#") and not re.match(r"^[a-z]+:", href) and not href.startswith("//"):
            target = os.path.join(HERE, href)
            if not os.path.exists(target):
                missing_files.append(href)
    check(not missing_files, "local file links exist", ", ".join(missing_files) or "ok")
    doc_links = sorted({(a.get("href") or "") for a in c.anchors if (a.get("href") or "").startswith("docs/")})
    check(len(doc_links) >= 5, "paper-trail links present", f"{len(doc_links)}")

    # --- no network / no inline handlers ---------------------------------------------
    external = []
    for tag, a in c.tags:
        for attr in ("src", "href"):
            v = a.get(attr) or ""
            if re.match(r"^(https?:)?//", v):
                external.append(f"<{tag} {attr}={v[:50]}>")
    check(not external, "no external resources or links", ", ".join(external) or "ok")
    check("url(" not in "".join(c.style_text).replace("url(#", ""), "no CSS url() fetches")
    inline_handlers = re.findall(r"\son[a-z]+\s*=", html)
    check(not inline_handlers, "no inline event handlers", f"{len(inline_handlers)} found")
    check("javascript:" not in html.lower(), "no javascript: hrefs")
    check(not re.search(r"\beval\s*\(|new\s+Function", "".join(c.script_text)), "no eval / new Function in script")

    # --- accessibility basics --------------------------------------------------------
    radio_inputs = [i for i in c.inputs if (i.get("type") or "") == "radio"]
    label_for = {l.get("for") for l in c.labels if l.get("for")}
    radio_ok = all((i.get("id") or "") in label_for for i in radio_inputs)
    check(bool(radio_inputs) and radio_ok, "radio inputs have labels", f"{len(radio_inputs)} radios")
    check(c.fieldsets >= 1 and c.legends >= 1, "radio group has fieldset + legend")
    check(c.has_aria_live and c.has_role_status, "result uses role=status + aria-live")
    check(c.details >= 5 and c.summaries == c.details, "FAQ uses details/summary pairs", f"{c.details} details")
    check(all(b.get("type") == "button" for b in c.buttons), "buttons declare type=button", f"{len(c.buttons)} buttons")
    svgs = [a for t, a in c.tags if t == "svg"]
    check(all((a.get("aria-hidden") == "true" or a.get("aria-label")) for a in svgs), "decorative svgs are hidden", f"{len(svgs)} svg")
    check('<a class="skip" href="#main">' in html, "skip link markup")
    check('aria-label="Sections"' in html and '<nav' in html, "nav has accessible name")
    check('aria-labelledby' in html, "sections labelled by their headings")

    # --- CSS gates -------------------------------------------------------------------
    css = "".join(c.style_text)
    tokens = ["--night", "--ink", "--muted", "--lamp", "--alive", "--dead", "--paper", "--paper-ink", "--paper-muted", "--paper-accent", "--line", "--serif", "--sans", "--mono"]
    missing_tokens = [t for t in tokens if t not in css]
    check(not missing_tokens, "design tokens defined", ", ".join(missing_tokens) or f"{len(tokens)} tokens")
    check(":focus-visible" in css, "focus-visible rule")
    check("prefers-reduced-motion:reduce" in css.replace(" ", ""), "reduced-motion media query")
    check(":root" in css and "clamp(" in css, "root tokens + fluid clamp type")

    # --- contrast (WCAG 2.x ratios, AA thresholds) -----------------------------------
    pairs = [
        ("ink on night", "#f0eee5", "#0a0c0f", 7.0),
        ("muted on night", "#a5a8ad", "#0a0c0f", 4.5),
        ("muted on panel", "#a5a8ad", "#101319", 4.5),
        ("lamp on night", "#ffb454", "#0a0c0f", 4.5),
        ("alive on night", "#9fe870", "#0a0c0f", 4.5),
        ("dead on night", "#ff8470", "#0a0c0f", 4.5),
        ("line numbers on code", "#8b93a1", "#0d1015", 4.5),
        ("code text on code", "#cfd3d9", "#0d1015", 7.0),
        ("test code on code", "#b9bec6", "#0d1015", 4.5),
        ("paper ink on paper", "#1a1916", "#f1ece0", 7.0),
        ("paper muted on paper", "#585549", "#f1ece0", 4.5),
        ("paper muted on paper-2", "#585549", "#f7f3e8", 4.5),
        ("paper accent on paper", "#8a4b0a", "#f1ece0", 4.5),
        ("receipt ink on receipt", "#201f1b", "#f7f3e8", 7.0),
    ]
    bad = []
    for name, fg, bg, need in pairs:
        ratio = contrast(fg, bg)
        if ratio < need:
            bad.append(f"{name}: {ratio:.2f} < {need}")
    check(not bad, "token contrast pairs meet AA", "; ".join(bad) or f"{len(pairs)} pairs")

    # --- script syntax ---------------------------------------------------------------
    script = "".join(c.script_text)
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
    for needle, label in (
        ("367", "queue size 367"),
        ("284", "mutable-site count 284"),
        ("33.6", "live run 33.6 s"),
        ("mut-5e82265397", "live mutant 1"),
        ("mut-1de4b449c6", "live mutant 2"),
        ("np-src-pricing-shipping-L6-L11", "live unit id"),
    ):
        check(needle in html, f"real claim present: {label}")
    check(html.count("<img") == 0, "no raster images (single-file, fast)")
    check(len(html) < 100_000, "page weight under 100 KB", f"{len(html) / 1024:.1f} KB")
    check("if (orderCents > 5000) base = 0;" in script and "if (orderCents >= 5000) base = 0;" in script, "bench has healthy + mutated implementations")
    check("KILLED" in script and "SURVIVED" in script and "NEEDS-HUMAN" in script, "bench covers killed, survived, needs-human")
    check("aria-pressed" in script, "inject button exposes pressed state")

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
