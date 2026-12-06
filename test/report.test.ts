import { describe, expect, it } from "vitest";
import path from "node:path";
import { analyzeRepository } from "../src/graph/analysis.js";
import { collectReportData, renderReport } from "../src/output/report.js";

const fixtureRoot = path.join(import.meta.dirname, "fixtures", "sample_py");

describe("collectReportData", () => {
  it("summarizes stats, modules, and symbols", () => {
    const analysis = analyzeRepository(fixtureRoot);
    const data = collectReportData(analysis);

    expect(data.stats.symbols).toBeGreaterThan(0);
    expect(data.stats.modules).toBe(5);
    expect(data.stats.deadCode).toBeGreaterThanOrEqual(1);
    expect(data.modules.length).toBeGreaterThan(0);

    const app = data.modules.find((m) => m.path === "app.py")!;
    expect(app.out).toBeGreaterThan(0);
    expect(app.deps.some(([d]) => d === "service.py")).toBe(true);

    const main = data.symbols.find((s) => s.q === "main" && s.file === "app.py")!;
    expect(main.cls).toBe("entry-point");
    expect(data.symbols[0].in).toBeGreaterThanOrEqual(data.symbols[data.symbols.length - 1].in);
  });
});

describe("renderReport", () => {
  it("renders self-contained HTML with inlined data and escapes labels", () => {
    const analysis = analyzeRepository(fixtureRoot);
    const html = renderReport("/tmp/fake<root>", collectReportData(analysis));

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("&lt;root&gt;");
    expect(html).toContain('"stats"');
    expect(html).toContain("fan-in");
    expect(html).toContain("renderRows");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("href=");
  });
});
