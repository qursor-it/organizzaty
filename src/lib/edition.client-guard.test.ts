import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

function hasDirective(source: ts.SourceFile, directive: string): boolean {
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return false;
    if (statement.expression.text === directive) return true;
  }
  return false;
}

function runtimeImports(source: ts.SourceFile): string[] {
  // Next trasforma gli import dalle Server Actions in riferimenti RPC.
  if (hasDirective(source, "use server")) return [];
  const imports: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const named = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings));
      const onlyTypes = named && bindings.elements.length > 0 && bindings.elements.every(({ isTypeOnly }) => isTypeOnly)
        && (!ts.isImportDeclaration(node) || !node.importClause?.name);
      if (!clause?.isTypeOnly && !onlyTypes && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        imports.push(node.moduleSpecifier.text);
      }
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === "require")) {
      const specifier = node.arguments[0];
      if (specifier && ts.isStringLiteral(specifier)) imports.push(specifier.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

it("edition resta fuori dal grafo runtime client, anche tramite riesportazioni e import dinamici", () => {
  const root = process.cwd();
  const files = ts.sys.readDirectory(path.join(root, "src"), [".ts", ".tsx"], ["**/generated/**", "**/*.test.*", "**/*.d.ts"]);
  const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const clients = new Set<string>();
  const parents = new Map<string, Set<string>>();
  const normalize = (file: string) => path.resolve(file).replaceAll("\\", "/");

  for (const file of files) {
    const source = ts.createSourceFile(file, ts.sys.readFile(file)!, ts.ScriptTarget.Latest, true);
    if (hasDirective(source, "use client")) clients.add(normalize(file));
    for (const specifier of runtimeImports(source)) {
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) continue;
      const dependency = ts.resolveModuleName(specifier, file, options, ts.sys, cache).resolvedModule;
      if (!dependency) continue;
      const key = normalize(dependency.resolvedFileName);
      const importers = parents.get(key) ?? new Set<string>();
      importers.add(normalize(file));
      parents.set(key, importers);
    }
  }

  const reachable = new Set([normalize("src/lib/edition.ts")]);
  for (const file of reachable) for (const importer of parents.get(file) ?? []) reachable.add(importer);
  expect([...reachable].filter((file) => clients.has(file))).toEqual([]);
});

it("rileva le riesportazioni e ignora tipi e moduli di Server Actions", () => {
  const parse = (text: string) => ts.createSourceFile("fixture.ts", text, ts.ScriptTarget.Latest, true);
  expect(runtimeImports(parse('export { hasFeature } from "./edition"; import type { Feature } from "./edition"; import("./bridge");')))
    .toEqual(["./edition", "./bridge"]);
  expect(runtimeImports(parse('"use server"; import { hasFeature } from "./edition";'))).toEqual([]);
});
