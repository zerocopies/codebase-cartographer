import Parser from "tree-sitter";
import Python from "tree-sitter-python";
import type { CodeSymbol, ImportedName, ParsedFile, RawAssignment, RawCall } from "../graph/types.js";
import { toDottedModuleName } from "../utils/module-name.js";

let parser: Parser | null = null;

function getParser(): Parser {
  if (!parser) {
    parser = new Parser();
    parser.setLanguage(Python as never);
  }
  return parser;
}

interface WalkContext {
  file: string;
  symbols: CodeSymbol[];
  calls: RawCall[];
  assignments: RawAssignment[];
  imports: ImportedName[];
  moduleSymbolId: string;
  classStack: string[];
}

export function parsePythonFile(absPath: string, relPath: string, source: string): ParsedFile {
  const tree = getParser().parse(source);
  const moduleName = toDottedModuleName(relPath);
  const moduleSymbolId = `${relPath}::<module>`;

  const moduleSymbol: CodeSymbol = {
    id: moduleSymbolId,
    name: "<module>",
    qualifiedName: "<module>",
    kind: "module",
    file: relPath,
    startLine: 1,
    endLine: tree.rootNode.endPosition.row + 1,
    decorators: [],
  };

  const ctx: WalkContext = {
    file: relPath,
    symbols: [moduleSymbol],
    calls: [],
    assignments: [],
    imports: [],
    moduleSymbolId,
    classStack: [],
  };

  walkNode(tree.rootNode, ctx);
  collectModuleLevelCalls(tree.rootNode, ctx);

  return {
    path: relPath,
    moduleName,
    isPackage: relPath.endsWith("__init__.py"),
    symbols: ctx.symbols,
    calls: ctx.calls,
    assignments: ctx.assignments,
    imports: ctx.imports,
  };
}

function walkNode(node: Parser.SyntaxNode, ctx: WalkContext): void {
  for (const child of node.namedChildren) {
    switch (child.type) {
      case "decorated_definition":
        walkDecorated(child, ctx);
        break;
      case "function_definition":
        walkFunction(child, [], ctx);
        break;
      case "class_definition":
        walkClass(child, [], ctx);
        break;
      case "import_statement":
        extractImportStatement(child, ctx);
        break;
      case "import_from_statement":
        extractImportFromStatement(child, ctx);
        break;
      default:
        walkNode(child, ctx);
        break;
    }
  }
}

function walkDecorated(node: Parser.SyntaxNode, ctx: WalkContext): void {
  const decoratorNames: string[] = [];
  let definition: Parser.SyntaxNode | null = null;

  for (const child of node.namedChildren) {
    if (child.type === "decorator") {
      decoratorNames.push(cleanDecorator(child.text));
    } else if (
      child.type === "function_definition" ||
      child.type === "class_definition"
    ) {
      definition = child;
    }
  }

  if (!definition) return;
  if (definition.type === "function_definition") {
    walkFunction(definition, decoratorNames, ctx);
  } else {
    walkClass(definition, decoratorNames, ctx);
  }
}

function cleanDecorator(text: string): string {
  return text.replace(/^@\s*/, "").replace(/\s+/g, " ").trim();
}

function walkFunction(
  node: Parser.SyntaxNode,
  decorators: string[],
  ctx: WalkContext,
): void {
  const nameNode = node.childForFieldName("name");
  if (!nameNode) return;

  const name = nameNode.text;
  const className = ctx.classStack.length > 0 ? ctx.classStack[ctx.classStack.length - 1] : undefined;
  const qualifiedName = className ? `${className}.${name}` : name;
  const id = `${ctx.file}::${qualifiedName}`;

  const symbol: CodeSymbol = {
    id,
    name,
    qualifiedName,
    kind: className ? "method" : "function",
    file: ctx.file,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    decorators,
    className,
    docstring: extractDocstring(node),
  };
  ctx.symbols.push(symbol);

  const params = node.childForFieldName("parameters");
  if (params) collectCalls(params, id, ctx);
  const body = node.childForFieldName("body");
  if (body) collectCalls(body, id, ctx);

  walkNestedDefs(node, ctx);
}

function walkClass(
  node: Parser.SyntaxNode,
  decorators: string[],
  ctx: WalkContext,
): void {
  const nameNode = node.childForFieldName("name");
  if (!nameNode) return;

  const name = nameNode.text;
  const parentClass = ctx.classStack.length > 0 ? ctx.classStack[ctx.classStack.length - 1] : undefined;
  const className = parentClass ? `${parentClass}.${name}` : name;
  const id = `${ctx.file}::${className}`;

  const symbol: CodeSymbol = {
    id,
    name,
    qualifiedName: className,
    kind: "class",
    file: ctx.file,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    decorators,
    className: parentClass,
    docstring: extractDocstring(node),
  };
  ctx.symbols.push(symbol);

  ctx.classStack.push(className);
  const body = node.childForFieldName("body");
  if (body) {
    for (const child of body.namedChildren) {
      if (child.type === "decorated_definition") {
        walkDecorated(child, ctx);
      } else if (child.type === "function_definition") {
        walkFunction(child, [], ctx);
      } else if (child.type === "class_definition") {
        walkClass(child, [], ctx);
      }
    }
  }
  ctx.classStack.pop();
}

function walkNestedDefs(node: Parser.SyntaxNode, ctx: WalkContext): void {
  const body = node.childForFieldName("body");
  if (!body) return;
  for (const child of body.namedChildren) {
    if (child.type === "decorated_definition") {
      walkDecorated(child, ctx);
    } else if (child.type === "function_definition") {
      walkFunction(child, [], ctx);
    } else if (child.type === "class_definition") {
      walkClass(child, [], ctx);
    }
  }
}

function collectCalls(node: Parser.SyntaxNode, callerId: string, ctx: WalkContext): void {
  for (const child of node.namedChildren) {
    if (child.type === "function_definition" || child.type === "class_definition") continue;
    if (child.type === "decorated_definition") {
      const def = child.namedChildren.find(
        (d) => d.type === "function_definition" || d.type === "class_definition",
      );
      if (def) collectCalls(def, callerId, ctx);
      continue;
    }
    if (child.type === "assignment") {
      const left = child.childForFieldName("left");
      const right = child.childForFieldName("right");
      if (left?.type === "identifier" && right?.type === "call") {
        const fn = right.childForFieldName("function");
        if (fn) {
          const target = flattenCallTarget(fn);
          if (target) ctx.assignments.push({ callerId, varName: left.text, target });
        }
      }
      collectCalls(child, callerId, ctx);
      continue;
    }
    if (child.type === "call") {
      const fn = child.childForFieldName("function");
      if (fn) {
        ctx.calls.push({
          callerId,
          target: flattenCallTarget(fn),
          callSiteLine: child.startPosition.row + 1,
        });
      }
      const args = child.childForFieldName("arguments");
      if (args) collectCalls(args, callerId, ctx);
      continue;
    }
    collectCalls(child, callerId, ctx);
  }
}

function collectModuleLevelCalls(root: Parser.SyntaxNode, ctx: WalkContext): void {
  const mainBlocks: Parser.SyntaxNode[] = [];

  const findMain = (node: Parser.SyntaxNode): void => {
    for (const child of node.namedChildren) {
      if (child.type === "if_statement") {
        const cond = child.childForFieldName("condition");
        if (cond && cond.text.includes("__name__") && cond.text.includes("__main__")) {
          const cons = child.childForFieldName("consequence");
          if (cons) mainBlocks.push(cons);
          continue;
        }
      }
      if (
        child.type === "function_definition" ||
        child.type === "class_definition" ||
        child.type === "decorated_definition"
      ) {
        continue;
      }
      findMain(child);
    }
  };
  findMain(root);

  const gather = (node: Parser.SyntaxNode, inMain: boolean): void => {
    for (const child of node.namedChildren) {
      if (child.type === "call") {
        const fn = child.childForFieldName("function");
        if (fn) {
          ctx.calls.push({
            callerId: ctx.moduleSymbolId,
            target: flattenCallTarget(fn),
            callSiteLine: child.startPosition.row + 1,
          });
        }
        const args = child.childForFieldName("arguments");
        if (args) gather(args, inMain);
        continue;
      }
      if (child.type === "function_definition" || child.type === "class_definition") continue;
      gather(child, inMain || mainBlocks.some((m) => m.id === child.id));
    }
  };

  for (const child of root.namedChildren) {
    if (
      child.type === "function_definition" ||
      child.type === "class_definition" ||
      child.type === "decorated_definition" ||
      child.type === "import_statement" ||
      child.type === "import_from_statement"
    ) {
      continue;
    }
    gather(child, mainBlocks.some((m) => m.id === child.id));
  }
}

function flattenCallTarget(fn: Parser.SyntaxNode): string {
  if (fn.type === "identifier") return fn.text;
  if (fn.type === "attribute") {
    const obj = fn.childForFieldName("object");
    const attr = fn.childForFieldName("attribute");
    if (obj && attr) {
      const base = flattenCallTarget(obj);
      return base ? `${base}.${attr.text}` : attr.text;
    }
  }
  return fn.text;
}

function extractDocstring(node: Parser.SyntaxNode): string | undefined {
  const body = node.childForFieldName("body");
  if (!body) return undefined;
  const first = body.namedChildren[0];
  if (!first || first.type !== "expression_statement") return undefined;
  const expr = first.namedChildren[0];
  if (!expr || (expr.type !== "string" && expr.type !== "concatenated_string")) return undefined;
  const text = expr.text;
  if (!text.startsWith('"""') && !text.startsWith("'''")) return undefined;
  return text.slice(3, -3).trim();
}

function extractImportStatement(node: Parser.SyntaxNode, ctx: WalkContext): void {
  for (const child of node.namedChildren) {
    if (child.type === "dotted_name") {
      ctx.imports.push({ kind: "import", module: child.text, alias: child.text, level: 0 });
    } else if (child.type === "aliased_import") {
      const nameNode = child.childForFieldName("name");
      const aliasNode = child.childForFieldName("alias");
      if (nameNode) {
        ctx.imports.push({
          kind: "import",
          module: nameNode.text,
          alias: aliasNode?.text ?? nameNode.text,
          level: 0,
        });
      }
    }
  }
}

function extractImportFromStatement(node: Parser.SyntaxNode, ctx: WalkContext): void {
  const moduleNode = node.childForFieldName("module_name");
  let moduleText = "";
  let level = 0;

  if (moduleNode) {
    if (moduleNode.type === "relative_import") {
      const dots = moduleNode.text.match(/^\.+/);
      level = dots ? dots[0].length : 1;
      const inner = moduleNode.namedChildren.find((c) => c.type === "dotted_name");
      moduleText = inner?.text ?? "";
    } else {
      moduleText = moduleNode.text;
    }
  } else {
    const rel = node.namedChildren.find((c) => c.type === "relative_import");
    if (rel) {
      const dots = rel.text.match(/^\.+/);
      level = dots ? dots[0].length : 1;
      const inner = rel.namedChildren.find((c) => c.type === "dotted_name");
      moduleText = inner?.text ?? "";
    }
  }

  for (const child of node.namedChildren) {
    if (child.type === "dotted_name" && child.id !== moduleNode?.id) {
      ctx.imports.push({ kind: "from", module: moduleText, name: child.text, alias: child.text, level });
    } else if (child.type === "aliased_import") {
      const nameNode = child.childForFieldName("name");
      const aliasNode = child.childForFieldName("alias");
      if (nameNode) {
        ctx.imports.push({
          kind: "from",
          module: moduleText,
          name: nameNode.text,
          alias: aliasNode?.text ?? nameNode.text,
          level,
        });
      }
    } else if (child.type === "wildcard_import") {
      ctx.imports.push({ kind: "from", module: moduleText, alias: "*", level });
    }
  }
}
