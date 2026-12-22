import { url } from "./url";

/** Build a width-descriptor srcset for one of the 1-bit halftone art families in public/art/. */
export function srcset(name: string, widths: number[]): string {
  return widths.map((w) => `${url(`art/${name}-${w}.png`)} ${w}w`).join(", ");
}
