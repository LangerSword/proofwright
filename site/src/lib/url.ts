const BASE = import.meta.env.BASE_URL || "/";

/** Build a root-relative URL that respects the configured base path and trailing slash. */
export function url(path = "/"): string {
  const b = BASE.endsWith("/") ? BASE : BASE + "/";
  let p = path.replace(/^\/+/, "");
  if (p === "") return b;
  if (!p.endsWith("/") && !/\.[a-z0-9]+$/i.test(p)) p += "/";
  return b + p;
}
