export type SymbolKind = "function" | "method" | "class" | "module";

export interface CodeSymbol {
  id: string;
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  file: string;
  startLine: number;
  endLine: number;
  decorators: string[];
  className?: string;
  docstring?: string;
}

export interface CallEdge {
  callerId: string;
  calleeId: string;
  calleeName: string;
  callSiteLine: number;
  resolved: boolean;
}

export interface ImportedName {
  kind: "import" | "from";
  module: string;
  name?: string;
  alias: string;
  level: number;
}

export interface ParsedFile {
  path: string;
  moduleName: string;
  isPackage: boolean;
  symbols: CodeSymbol[];
  calls: RawCall[];
  assignments: RawAssignment[];
  imports: ImportedName[];
}

export interface RawCall {
  callerId: string;
  target: string;
  callSiteLine: number;
}

export interface RawAssignment {
  callerId: string;
  varName: string;
  target: string;
}

export type Classification =
  | "entry-point"
  | "load-bearing"
  | "core"
  | "peripheral"
  | "dead-code-suspect"
  | "external";

export interface RankedSymbol {
  symbol: CodeSymbol;
  directInbound: number;
  outbound: number;
  entryPointReachCount: number;
  score: number;
  classification: Classification;
}

export interface AnalysisResult {
  files: ParsedFile[];
  symbols: Map<string, CodeSymbol>;
  edges: CallEdge[];
  ranked: Map<string, RankedSymbol>;
  entryPoints: Set<string>;
  moduleDeps: Map<string, Map<string, number>>;
  resolutionRate: number | null;
}
