import { describe, expect, it } from "vitest";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { analyzeRepository } from "../src/graph/analysis.js";
import { formatStats } from "../src/output/stats.js";

const fixtureRoot = path.join(import.meta.dirname, "fixtures", "sample_py");

function analyzeFixture() {
  return analyzeRepository(fixtureRoot);
}

describe("parsePythonFile", () => {
  it("extracts functions, methods, and classes with locations", () => {
    const result = analyzeFixture();
    const ids = [...result.symbols.keys()];

    expect(ids).toContain("app.py::main");
    expect(ids).toContain("service.py::OrderService");
    expect(ids).toContain("service.py::OrderService.process_order");
    expect(ids).toContain("service.py::OrderService.calculate_total");
    expect(ids).toContain("repo.py::OrderRepo.save");
    expect(ids).toContain("models.py::Order.__init__");
    expect(ids).toContain("utils.py::unused_helper");

    const main = result.symbols.get("app.py::main")!;
    expect(main.kind).toBe("function");
    expect(main.startLine).toBe(7);
  });

  it("captures docstrings", () => {
    const result = analyzeFixture();
    expect(result.symbols.get("service.py::OrderService")?.docstring).toBe("Handles order processing.");
    expect(result.symbols.get("utils.py::unused_helper")?.docstring).toBe("Never called anywhere.");
  });

  it("records imports", () => {
    const result = analyzeFixture();
    const app = result.files.find((f) => f.path === "app.py")!;
    expect(app.imports.some((i) => i.kind === "from" && i.module === "service" && i.name === "OrderService")).toBe(true);
    expect(app.imports.some((i) => i.kind === "import" && i.module === "os")).toBe(true);
  });
});

describe("call resolution", () => {
  it("resolves from-import calls across files", () => {
    const result = analyzeFixture();
    const edges = result.edges.filter(
      (e) => e.callerId === "app.py::main" && e.resolved && e.calleeId === "service.py::OrderService",
    );
    expect(edges.length).toBeGreaterThanOrEqual(1);
  });

  it("resolves self.method calls within a class", () => {
    const result = analyzeFixture();
    const edges = result.edges.filter(
      (e) => e.callerId === "service.py::OrderService.process_order" && e.calleeId === "service.py::OrderService.calculate_total",
    );
    expect(edges.length).toBe(1);
    expect(edges[0].resolved).toBe(true);
  });

  it("resolves constructor calls to the class and its __init__", () => {
    const result = analyzeFixture();
    const targets = new Set(
      result.edges
        .filter((e) => e.callerId === "service.py::OrderService.process_order" && e.resolved)
        .map((e) => e.calleeId),
    );
    expect(targets).toContain("models.py::Order");
    expect(targets).toContain("repo.py::OrderRepo");
    expect(targets).toContain("models.py::Order.__init__");
  });

  it("resolves method calls on imported instances via class lookup", () => {
    const result = analyzeFixture();
    const targets = new Set(
      result.edges
        .filter((e) => e.callerId === "service.py::OrderService.process_order" && e.resolved)
        .map((e) => e.calleeId),
    );
    expect(targets).toContain("repo.py::OrderRepo.save");
  });

  it("marks builtin calls as unresolved externals without crashing", () => {
    const result = analyzeFixture();
    const printEdges = result.edges.filter((e) => e.calleeName === "print");
    expect(printEdges.length).toBeGreaterThanOrEqual(1);
    expect(printEdges.every((e) => !e.resolved)).toBe(true);
  });

  it("achieves high resolution rate on the fixture", () => {
    const result = analyzeFixture();
    expect(result.resolutionRate).toBeGreaterThan(0.6);
  });
});

describe("empty repository", () => {
  it("reports resolution as null instead of 100% when there are no call sites", () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "carto-empty-"));
    try {
      const result = analyzeRepository(emptyDir);
      expect(result.edges.length).toBe(0);
      expect(result.resolutionRate).toBeNull();

      const stats = formatStats(result, emptyDir);
      expect(stats).toContain("n/a (no call sites)");
      expect(stats).not.toMatch(/Call resolution: \d/);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});

describe("classification", () => {
  it("detects __main__ entry points", () => {
    const result = analyzeFixture();
    expect(result.entryPoints.has("app.py::main")).toBe(true);
    expect(result.ranked.get("app.py::main")?.classification).toBe("entry-point");
  });

  it("flags unreachable functions as dead-code suspects", () => {
    const result = analyzeFixture();
    expect(result.ranked.get("utils.py::unused_helper")?.classification).toBe("dead-code-suspect");
    expect(result.ranked.get("utils.py::format_currency")?.classification).not.toBe("dead-code-suspect");
  });

  it("computes transitive reachability from entry points", () => {
    const result = analyzeFixture();
    const processOrder = result.ranked.get("service.py::OrderService.process_order")!;
    expect(processOrder.entryPointReachCount).toBeGreaterThanOrEqual(1);
    const save = result.ranked.get("repo.py::OrderRepo.save")!;
    expect(save.entryPointReachCount).toBeGreaterThanOrEqual(1);
  });
});

describe("module dependencies", () => {
  it("records cross-file call edges between modules", () => {
    const result = analyzeFixture();
    const appDeps = result.moduleDeps.get("app.py");
    expect(appDeps?.get("service.py")).toBeGreaterThan(0);
    const serviceDeps = result.moduleDeps.get("service.py");
    expect(serviceDeps?.get("repo.py")).toBeGreaterThan(0);
    expect(serviceDeps?.get("models.py")).toBeGreaterThan(0);
  });
});
