// Sync the project's paper trail into src/content/docs/*.md with frontmatter.
// Run before every build: npm run sync-docs
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(HERE, "..");
const PROJECT = resolve(SITE, "..", ".."); // /opt/data/night-proof
const FLEET = resolve(SITE, ".."); // /opt/data/night-proof/fleet
const OUT = resolve(SITE, "src/content/docs");

const DOCS = [
  {
    slug: "readme",
    title: "Project README",
    kicker: "Start here",
    description: "What Proofwright is, how the five-agent shift runs, quickstart, configuration and the honest list of limits.",
    order: 1,
    file: resolve(FLEET, "README.md"),
  },
  {
    slug: "prd",
    title: "Product requirements",
    kicker: "Product",
    description: "The problem, the landscape, fourteen functional requirements, architecture, data model and the scoring map.",
    order: 2,
    file: resolve(PROJECT, "PRD.md"),
  },
  {
    slug: "verification-report",
    title: "Verification report",
    kicker: "Evidence",
    description: "Weighted completeness matrix against the PRD — what is proven locally, what is mocked, and the P0 gaps that need credentials.",
    order: 3,
    file: resolve(PROJECT, "VERIFICATION.md"),
  },
  {
    slug: "morning-report-sample",
    title: "Morning report · sample",
    kicker: "Evidence",
    description: "The real morning report written at 07:42 IST when night-shift-1 closed (6 h 40 m, 102 merged): what merged, what bounced and what needs a human.",
    order: 4,
    file: resolve(FLEET, "evidence/morning-report-sample.md"),
  },
  {
    slug: "security",
    title: "Security notes",
    kicker: "Trust",
    description: "Assets, trust boundaries, controls and residual risks — including how tokens and target test processes are handled.",
    order: 5,
    file: resolve(FLEET, "docs/SECURITY.md"),
  },
  {
    slug: "audit-independent",
    title: "Independent audit",
    kicker: "Review",
    description: "An adversarial audit of the fleet and testbed: one blocker plus six findings, each mapped to its resolution.",
    order: 6,
    file: resolve(FLEET, "docs/audit-independent.md"),
  },
  {
    slug: "rea-hermes-client",
    title: "REA on the Hermes clients",
    kicker: "Research",
    description: "Static reverse-engineering of Hermes' shipped web dashboard and desktop web bundle, with evidence ids and limitations.",
    order: 7,
    file: resolve(FLEET, "docs/rea-hermes-client.md"),
  },
  {
    slug: "hermes-teardown",
    title: "Hermes teardown",
    kicker: "Design source",
    description: "The design rules Proofwright inherits from Hermes: prompt assembly, tool discipline, budgets and the five-role crew mapping.",
    order: 8,
    file: resolve(FLEET, "docs/hermes-deep-teardown.md"),
  },
  {
    slug: "quality-checklist",
    title: "Quality checklist",
    kicker: "Design source",
    description: "The checklist every Proofwright role prompt and evidence bundle is held against.",
    order: 9,
    file: resolve(FLEET, "docs/quality-checklist.md"),
  },
  {
    slug: "env-example",
    title: "Environment template",
    kicker: "Configuration",
    description: "Every PROOFWRIGHT_* switch, the cloud credentials the live gate needs, and the fixture/simulation seams.",
    order: 10,
    file: resolve(FLEET, ".env.example"),
  },
];

function stripFrontmatter(text) {
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---", 4);
    if (end !== -1) return text.slice(text.indexOf("\n", end + 4) + 1);
  }
  return text;
}

function yamlString(s) {
  return JSON.stringify(String(s));
}

// ---- link rewriting (clean URLs, no dead relative links) -------------------------
const BASE = (process.env.BASE_PATH || "/").replace(/\/$/, "");
const DOC_ALIASES = {
  readme: "readme",
  prd: "prd",
  "verification-report": "verification-report",
  verification: "verification-report",
  security: "security",
  "morning-report-sample": "morning-report-sample",
  "audit-independent": "audit-independent",
  "rea-hermes-client": "rea-hermes-client",
  "hermes-deep-teardown": "hermes-teardown",
  "hermes-teardown": "hermes-teardown",
  "quality-checklist": "quality-checklist",
  "env-example": "env-example",
  ".env.example": "env-example",
};

function rewriteLinks(md) {
  // Escape angle-bracket placeholders like <basis> or <claim> so markdown does not read them as HTML.
  const HTML_OK = /^(?:\/?)(?:br|sub|sup|kbd|em|strong|code|a|img|details|summary|div|span|table|thead|tbody|tr|td|th|p|ul|ol|li|h[1-6]|blockquote|pre|hr|i|b|del|ins|s|u|small|mark)\b/i;
  md = md.replace(/<\/?([a-z][a-z0-9-]*)([^>]*)>/gi, (m) => (HTML_OK.test(m.slice(1)) ? m : m.replace(/</g, "&lt;").replace(/>/g, "&gt;")));
  return md.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (whole, bang, text, href) => {
    if (bang) return whole;
    if (/^(https?:|mailto:|#|tel:)/i.test(href)) return whole;
    const [file, hash] = href.split("#");
    const bn = (file.split("/").pop() || "").toLowerCase();
    const key = bn.endsWith(".md") ? bn.slice(0, -3) : bn;
    const slug = DOC_ALIASES[key];
    if (slug) return "[" + text + "](" + BASE + "/docs/" + slug + "/" + (hash ? "#" + hash : "") + ")";
    return text; // dead relative link → keep the words
  });
}

mkdirSync(OUT, { recursive: true });
const written = [];
for (const doc of DOCS) {
  if (!existsSync(doc.file)) {
    console.warn("sync-docs: missing " + doc.file + " — skipped");
    continue;
  }
  let body = stripFrontmatter(readFileSync(doc.file, "utf8")).replace(/\r\n/g, "\n").trimStart();
  if (doc.slug === "env-example") {
    body = "The committed template for `.env`. Copy it to `.env` and fill only what you need — fixture\nmode runs with no key.\n\n```bash\n" + body.trimEnd() + "\n```\n";
  }
  // Demote any leading H1 to an H2 so the page title is the only H1.
  body = body.replace(/^#\s+(.+)\n/, "## $1\n");
  body = rewriteLinks(body);
  const fm = [
    "---",
    "title: " + yamlString(doc.title),
    "kicker: " + yamlString(doc.kicker),
    "description: " + yamlString(doc.description),
    "order: " + doc.order,
    "---",
    "",
  ].join("\n");
  writeFileSync(resolve(OUT, doc.slug + ".md"), fm + body, "utf8");
  written.push(doc.slug);
}
console.log("sync-docs: wrote " + written.length + " docs → src/content/docs (" + written.join(", ") + ")");
