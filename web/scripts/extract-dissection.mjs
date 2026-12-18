import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../.."), target = resolve(root, "dissection");
const copied = new Set();
function safe(path) {
  const child = relative(root, path);
  if (child === ".." || child.startsWith(`..${sep}`)) throw new Error("Dependency outside the repository");
  return child;
}
function resolveImport(from, name) {
  const base = resolve(dirname(from), name);
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.json`].find((path) => existsSync(path) && statSync(path).isFile());
}
function add(path) {
  const name = safe(path), output = resolve(target, name);
  if (copied.has(name)) return;
  copied.add(name);
  // Handwritten application entry points already exist in the independent project.
  if (!existsSync(output)) { mkdirSync(dirname(output), { recursive: true }); copyFileSync(path, output); }
  if (![".ts", ".tsx", ".mjs"].includes(extname(output))) return;
  const tree = ts.createSourceFile(output, readFileSync(output, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    let name;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) name = node.moduleSpecifier.text;
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) name = node.arguments[0].text;
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL" && node.arguments?.length && ts.isStringLiteral(node.arguments[0])) name = node.arguments[0].text;
    if (name?.startsWith(".")) {
      const local = resolveImport(output, name), original = resolveImport(path, name);
      if (local) add(resolve(root, relative(target, local)));
      else if (original) add(original);
      else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) throw new Error(`Missing dependency ${name} in ${name}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
}
const seeds = ["web/src/main.tsx", "web/server/sessionApi.ts", "web/server/production.ts", "web/server/start.ts", "web/src/styles.css", "web/src/sliceSettings.css", "web/scripts/download-data.mjs", "web/scripts/prepare-bradipho.mjs", "web/data/bradipho-v1.json", "web/pnpm-lock.yaml"];
for (const name of seeds) add(resolve(root, name));
for (const name of readdirSync(resolve(root, "web/tests"))) if (/^dissection-.*\.test\.mjs$/.test(name) && name !== "dissection-specimens.test.mjs") add(resolve(root, "web/tests", name));
for (const name of readdirSync(resolve(root, "registration/src"))) if (/dissection|bradipho/.test(name) && name.endsWith(".py")) add(resolve(root, "registration/src", name));
for (const name of ["preparation_timings.py", "task_progress.py"]) add(resolve(root, "registration/src", name));
console.log(`Independent dissection source prepared: ${copied.size} files checked. Existing data untouched.`);
