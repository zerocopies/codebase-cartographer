import type { CallEdge, CodeSymbol, ParsedFile, RawAssignment } from "./types.js";
import { packageOf } from "../utils/module-name.js";

const BUILTINS = new Set([
  "print", "len", "range", "int", "str", "float", "bool", "list", "dict", "set",
  "tuple", "type", "isinstance", "issubclass", "getattr", "setattr", "hasattr",
  "delattr", "enumerate", "zip", "map", "filter", "sorted", "reversed", "sum",
  "min", "max", "abs", "round", "any", "all", "open", "input", "iter", "next",
  "super", "id", "hash", "repr", "format", "vars", "dir", "divmod", "pow",
  "staticmethod", "classmethod", "property", "Exception", "ValueError",
  "TypeError", "KeyError", "IndexError", "AttributeError", "RuntimeError",
  "StopIteration", "NotImplementedError", "OSError", "IOError", "FileNotFoundError",
]);

export interface ResolutionIndexes {
  moduleFiles: Map<string, string>;
  symbolsByModule: Map<string, Map<string, CodeSymbol>>;
  symbolsByFile: Map<string, Map<string, CodeSymbol>>;
  methodsByClass: Map<string, Map<string, CodeSymbol>>;
  classesBySimpleName: Map<string, CodeSymbol[]>;
}

export function buildIndexes(files: ParsedFile[], allSymbols: Map<string, CodeSymbol>): ResolutionIndexes {
  const moduleFiles = new Map<string, string>();
  const symbolsByModule = new Map<string, Map<string, CodeSymbol>>();
  const symbolsByFile = new Map<string, Map<string, CodeSymbol>>();
  const methodsByClass = new Map<string, Map<string, CodeSymbol>>();
  const classesBySimpleName = new Map<string, CodeSymbol[]>();

  for (const file of files) {
    if (file.moduleName) moduleFiles.set(file.moduleName, file.path);
    const byModule = symbolsByModule.get(file.moduleName) ?? new Map<string, CodeSymbol>();
    const byFile = symbolsByFile.get(file.path) ?? new Map<string, CodeSymbol>();
    symbolsByModule.set(file.moduleName, byModule);
    symbolsByFile.set(file.path, byFile);

    for (const sym of file.symbols) {
      allSymbols.set(sym.id, sym);
      byFile.set(sym.qualifiedName, sym);
      if (sym.kind === "module") continue;

      const simple = sym.qualifiedName.split(".")[0];
      if (sym.qualifiedName === simple) byModule.set(sym.qualifiedName, sym);
      if (simple === sym.name && sym.kind === "class") {
        const arr = classesBySimpleName.get(sym.name) ?? [];
        if (!arr.some((s) => s.id === sym.id)) arr.push(sym);
        classesBySimpleName.set(sym.name, arr);
      }

      if (sym.kind === "class") {
        methodsByClass.set(`${file.path}::${sym.qualifiedName}`, new Map());
      } else if (sym.kind === "method" && sym.className) {
        const key = `${file.path}::${sym.className}`;
        const methods = methodsByClass.get(key) ?? new Map<string, CodeSymbol>();
        methods.set(sym.name, sym);
        methodsByClass.set(key, methods);
        byModule.set(sym.qualifiedName, sym);
      }
    }
  }

  return { moduleFiles, symbolsByModule, symbolsByFile, methodsByClass, classesBySimpleName };
}

interface ResolvedImports {
  moduleAlias: Map<string, string>;
  fromImports: Map<string, { module: string; name: string }>;
  wildcardModules: string[];
}

function resolveImportsForFile(file: ParsedFile): ResolvedImports {
  const moduleAlias = new Map<string, string>();
  const fromImports = new Map<string, { module: string; name: string }>();
  const wildcardModules: string[] = [];
  const pkg = packageOf(file.moduleName, file.isPackage);

  const absoluteModule = (mod: string, level: number): string | null => {
    if (level === 0) return mod || null;
    const base = pkg.slice(0, pkg.length - (level - 1));
    if (base.length === 0) return mod || null;
    return mod ? `${base.join(".")}.${mod}` : base.join(".");
  };

  for (const imp of file.imports) {
    if (imp.kind === "import") {
      moduleAlias.set(imp.alias, imp.module);
    } else if (imp.alias === "*") {
      const abs = absoluteModule(imp.module, imp.level);
      if (abs) wildcardModules.push(abs);
    } else if (imp.name) {
      const abs = absoluteModule(imp.module, imp.level);
      if (abs) fromImports.set(imp.alias, { module: abs, name: imp.name });
    }
  }

  return { moduleAlias, fromImports, wildcardModules };
}

export function resolveCalls(
  files: ParsedFile[],
  allSymbols: Map<string, CodeSymbol>,
  idx: ResolutionIndexes,
): CallEdge[] {
  const edges: CallEdge[] = [];
  const externalNodes = new Map<string, CodeSymbol>();
  const importsByFile = new Map<string, ResolvedImports>();
  const varTargets = new Map<string, Map<string, string>>();

  for (const file of files) {
    importsByFile.set(file.path, resolveImportsForFile(file));
    const byCaller = new Map<string, string>();
    for (const a of file.assignments) byCaller.set(a.varName, a.target);
    if (byCaller.size > 0) varTargets.set(file.path, byCaller);
  }

  for (const file of files) {
    const imports = importsByFile.get(file.path)!;
    const vars = varTargets.get(file.path) ?? new Map<string, string>();

    for (const call of file.calls) {
      resolveCall(call, file, imports, vars, idx, externalNodes, edges, 0);
    }
  }

  for (const ext of externalNodes.values()) allSymbols.set(ext.id, ext);
  return edges;
}

function resolveCall(
  call: { callerId: string; target: string; callSiteLine: number },
  file: ParsedFile,
  imports: ResolvedImports,
  varTargets: Map<string, string>,
  idx: ResolutionIndexes,
  externalNodes: Map<string, CodeSymbol>,
  edgesOut: CallEdge[],
  depth: number,
): void {
  const push = (calleeId: string, resolved: boolean, calleeName: string): void => {
    edgesOut.push({
      callerId: call.callerId,
      calleeId,
      calleeName,
      callSiteLine: call.callSiteLine,
      resolved,
    });
  };

  const makeExternal = (name: string): void => {
    const id = `external::${name}`;
    if (!externalNodes.has(id)) {
      externalNodes.set(id, {
        id,
        name,
        qualifiedName: name,
        kind: "module",
        file: "",
        startLine: 0,
        endLine: 0,
        decorators: [],
      });
    }
    push(id, false, name);
  };

  const target = call.target;
  if (!target) {
    makeExternal("<dynamic>");
    return;
  }

  const parts = target.split(".");
  const callerFile = call.callerId.slice(0, call.callerId.lastIndexOf("::"));

  const resolveSymbol = (symTarget: string): CodeSymbol | undefined => {
    const symParts = symTarget.split(".");
    if (symParts.length === 1) {
      const name = symParts[0];
      if (BUILTINS.has(name)) return undefined;
      const local = idx.symbolsByFile.get(callerFile)?.get(name);
      if (local) return local;
      const from = imports.fromImports.get(name);
      if (from) return lookupInModule(from.module, from.name, idx);
      for (const mod of imports.wildcardModules) {
        const resolved = lookupInModule(mod, name, idx);
        if (resolved) return resolved;
      }
      const classes = idx.classesBySimpleName.get(name);
      if (classes && classes.length === 1) return classes[0];
      return undefined;
    }
    if (symParts[0] === "self" || symParts[0] === "cls") return undefined;
    const localClass = idx.symbolsByFile.get(callerFile)?.get(symParts[0]);
    if (localClass?.kind === "class") {
      const methods = idx.methodsByClass.get(`${callerFile}::${localClass.qualifiedName}`);
      return methods?.get(symParts.slice(1).join(".")) ?? localClass;
    }
    const moduleForAlias = imports.moduleAlias.get(symParts[0]);
    if (moduleForAlias) {
      return (
        lookupInModule(moduleForAlias, symParts.slice(1).join("."), idx) ??
        lookupInModule(moduleForAlias, symParts[1], idx)
      );
    }
    const from = imports.fromImports.get(symParts[0]);
    if (from) {
      const classSymbol = lookupInModule(from.module, from.name, idx);
      if (classSymbol?.kind === "class") {
        const methods = idx.methodsByClass.get(`${classSymbol.file}::${classSymbol.qualifiedName}`);
        return methods?.get(symParts.slice(1).join(".")) ?? classSymbol;
      }
    }
    return undefined;
  };

  const pushResolved = (sym: CodeSymbol): void => {
    push(sym.id, true, sym.qualifiedName);
    if (sym.kind === "class") {
      const init = idx.methodsByClass.get(`${sym.file}::${sym.qualifiedName}`)?.get("__init__");
      if (init) push(init.id, true, init.qualifiedName);
    }
  };

  if (parts.length === 1) {
    const name = parts[0];
    if (BUILTINS.has(name)) {
      makeExternal(name);
      return;
    }
    const resolved = resolveSymbol(name);
    if (resolved) {
      pushResolved(resolved);
      return;
    }
    makeExternal(name);
    return;
  }

  if (parts[0] === "self" || parts[0] === "cls") {
    const callerQual = call.callerId.slice(call.callerId.lastIndexOf("::") + 2);
    const callerSym = idx.symbolsByFile.get(callerFile)?.get(callerQual);
    const className = callerSym?.className;
    if (className) {
      const methods = idx.methodsByClass.get(`${callerFile}::${className}`);
      const method = methods?.get(parts.slice(1).join("."));
      if (method) {
        push(method.id, true, method.qualifiedName);
        return;
      }
      const cls = idx.symbolsByFile.get(callerFile)?.get(className);
      if (cls) {
        push(cls.id, true, cls.qualifiedName);
        return;
      }
    }
    makeExternal(target);
    return;
  }

  const varTarget = varTargets.get(parts[0]);
  if (varTarget && depth < 3) {
    const varClass = resolveSymbol(varTarget);
    if (varClass?.kind === "class") {
      const methods = idx.methodsByClass.get(`${varClass.file}::${varClass.qualifiedName}`);
      const method = methods?.get(parts.slice(1).join("."));
      if (method) {
        push(method.id, true, method.qualifiedName);
        return;
      }
      push(varClass.id, true, varClass.qualifiedName);
      return;
    }
  }

  const localClass = idx.symbolsByFile.get(callerFile)?.get(parts[0]);
  if (localClass?.kind === "class") {
    const methods = idx.methodsByClass.get(`${callerFile}::${localClass.qualifiedName}`);
    const method = methods?.get(parts.slice(1).join("."));
    if (method) {
      push(method.id, true, method.qualifiedName);
      return;
    }
    push(localClass.id, true, localClass.qualifiedName);
    return;
  }

  const moduleForAlias = imports.moduleAlias.get(parts[0]);
  if (moduleForAlias) {
    const remainder = parts.slice(1).join(".");
    const resolved = lookupInModule(moduleForAlias, remainder, idx) ?? lookupInModule(moduleForAlias, parts[1], idx);
    if (resolved) {
      push(resolved.id, true, resolved.qualifiedName);
      return;
    }
    makeExternal(target);
    return;
  }

  const from = imports.fromImports.get(parts[0]);
  if (from) {
    const classSymbol = lookupInModule(from.module, from.name, idx);
    if (classSymbol?.kind === "class") {
      const methods = idx.methodsByClass.get(`${classSymbol.file}::${classSymbol.qualifiedName}`);
      const method = methods?.get(parts.slice(1).join("."));
      if (method) {
        push(method.id, true, method.qualifiedName);
        return;
      }
      push(classSymbol.id, true, classSymbol.qualifiedName);
      return;
    }
  }

  const head = resolveSymbol(parts[0]);
  if (head && depth < 3) {
    const methods =
      head.kind === "class"
        ? idx.methodsByClass.get(`${head.file}::${head.qualifiedName}`)
        : undefined;
    const method = methods?.get(parts.slice(1).join("."));
    if (method) {
      push(method.id, true, method.qualifiedName);
      return;
    }
  }

  makeExternal(target);
}

function lookupInModule(moduleName: string, qualName: string, idx: ResolutionIndexes): CodeSymbol | undefined {
  const byModule = idx.symbolsByModule.get(moduleName);
  if (!byModule) return undefined;
  const direct = byModule.get(qualName);
  if (direct) return direct;
  const firstPart = qualName.split(".")[0];
  return byModule.get(firstPart);
}

export type { RawAssignment };
