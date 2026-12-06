export function toDottedModuleName(relPath: string): string {
  const withoutExt = relPath.replace(/\.py$/, "");
  const parts = withoutExt.split("/");
  if (parts[parts.length - 1] === "__init__") parts.pop();
  return parts.filter(Boolean).join(".");
}

export function packageOf(moduleName: string, isPackage: boolean): string[] {
  const parts = moduleName.split(".").filter(Boolean);
  if (isPackage) return parts;
  return parts.slice(0, -1);
}
