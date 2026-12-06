import fs from "node:fs";
import path from "node:path";
import { parsePythonFile } from "./parser/python.js";
import type { ParsedFile } from "./graph/types.js";

const SKIP_DIRS = new Set([
  ".git", "node_modules", "__pycache__", ".venv", "venv", "env",
  "dist", "build", ".tox", ".mypy_cache", ".pytest_cache", ".carto",
  "site-packages", ".eggs", "eggs",
]);

export function scanPythonFiles(rootDir: string): ParsedFile[] {
  const files: { abs: string; rel: string }[] = [];

  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.endsWith(".egg-info")) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith(".py")) {
        const abs = path.join(dir, entry.name);
        const rel = path.relative(rootDir, abs).split(path.sep).join("/");
        files.push({ abs, rel });
      }
    }
  };

  walk(rootDir);
  files.sort((a, b) => a.rel.localeCompare(b.rel));

  const parsed: ParsedFile[] = [];
  for (const { abs, rel } of files) {
    try {
      const source = fs.readFileSync(abs, "utf8");
      parsed.push(parsePythonFile(abs, rel, source));
    } catch (err) {
      process.stderr.write(`warn: failed to parse ${rel}: ${err instanceof Error ? err.message : err}\n`);
    }
  }
  return parsed;
}
