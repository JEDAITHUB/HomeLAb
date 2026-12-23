import fs from "node:fs";
import path from "node:path";
import pkg from "../../package.json";

export const VERSION: string = pkg.version;

export interface Release { version: string; date: string; changes: string[] }

/** Reads "## 1.2.3 - 2026-01-31" headings and the "- " lines below them. */
export function parseChangelog(text: string): Release[] {
  const out: Release[] = [];
  for (const line of text.split(/\r?\n/)) {
    const h = /^## (\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})$/.exec(line);
    if (h) out.push({ version: h[1], date: h[2], changes: [] });
    else if (line.startsWith("- ")) out.at(-1)?.changes.push(line.slice(2));
  }
  return out;
}

export function changelog(): Release[] {
  try { return parseChangelog(fs.readFileSync(path.join(process.cwd(), "CHANGELOG.md"), "utf8")); } catch { return []; }
}
