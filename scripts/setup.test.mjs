import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeGitignore, patchEslintConfig, patchEslintArch, addScripts, setup, missingParts, packageName, patchTurbopackRoot, patchTsconfigInclude, SETUP_PATHS } from "./setup.mjs";
import { nomeDoProduto } from "./lib.mjs";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const NEXT_ESLINT = `import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**"]),
]);

export default eslintConfig;
`;

test("eslint.config.mjs do Next 16 recebe import e bloco da regra", () => {
  const out = patchEslintConfig(NEXT_ESLINT);
  assert.match(out, /import nextTs from "eslint-config-next\/typescript";\nimport fsfDs from "\.\/eslint-rules\/fsf-ds\.mjs";/);
  assert.match(out, /\.\.\.nextTs,\n  fsfDs,/);
  assert.equal(patchEslintConfig(out), out, "idempotente");
});

test("regra de camadas entra logo depois da regra do DS, como lista (...fsfArch)", () => {
  const out = patchEslintArch(patchEslintConfig(NEXT_ESLINT));
  assert.match(out, /import fsfDs from "\.\/eslint-rules\/fsf-ds\.mjs";\nimport fsfArch from "\.\/eslint-rules\/fsf-arch\.mjs";/);
  assert.match(out, /\.\.\.nextTs,\n  fsfDs,\n  \.\.\.fsfArch,\n/);
  assert.equal(patchEslintArch(out), out, "idempotente");
  assert.match(patchEslintArch(NEXT_ESLINT), /\.\.\.nextTs,\n  \.\.\.fsfArch,/, "sem a regra do DS, depois do nextTs");
  assert.throws(() => patchEslintArch("export default [];"), /regra de camadas/);
  assert.ok(SETUP_PATHS.includes("docs/arquitetura.md"));
});

test("formato sem nextTs cai no início do defineConfig; formato desconhecido é erro", () => {
  assert.match(patchEslintConfig(`import { defineConfig } from "eslint/config";\nexport default defineConfig([\n  {}\n]);\n`), /defineConfig\(\[\n  fsfDs,/);
  assert.throws(() => patchEslintConfig("export default [];"), /Não reconheci/);
});

test(".gitignore é unido sem duplicar e ganha .fsf/", () => {
  const out = mergeGitignore("node_modules\n.env\n", "# deps\n/node_modules\nnode_modules\n.next/\n.env\n");
  assert.match(out, /^node_modules\n\.env\n\n# fábrica \/ Next\.js\n\/node_modules\n\.next\/\n\.fsf\/\n$/);
  assert.equal(mergeGitignore(out, "/node_modules\n"), out);
  assert.equal(mergeGitignore("", ""), "# fábrica / Next.js\n.fsf/\n");
});

test("script de typecheck é adicionado sem apagar os outros", () => {
  assert.deepEqual(addScripts({ scripts: { dev: "next dev" } }).scripts, { dev: "next dev", typecheck: "next typegen && tsc --noEmit" });
  assert.equal(addScripts({ scripts: { typecheck: "x" } }).scripts.typecheck, "x");
});

test("package.json que não é de Next é recusado", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-setup-t-"));
  writeFileSync(join(dir, "package.json"), "{}");
  const r = setup({ cwd: dir });
  assert.equal(r.ok, false);
  assert.match(r.error, /não é de um app Next/);
});

// App Next "pela metade": como fica se npm install ou shadcn falharam depois da mescla.
function halfApp() {
  const dir = mkdtempSync(join(tmpdir(), "fsf-setup-half-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", scripts: { dev: "next dev" }, dependencies: { next: "16.4.6" } }));
  writeFileSync(join(dir, "eslint.config.mjs"), NEXT_ESLINT);
  mkdirSync(join(dir, "src/app"), { recursive: true });
  writeFileSync(join(dir, "src/app/page.tsx"), "export default function P() { return null }\n");
  return dir;
}

test("revisão F2: setup incompleto é retomado (não vira already) e devolve os paths para o gate", () => {
  const dir = halfApp();
  assert.deepEqual(missingParts(dir), ["typecheck", "regra do DS", "componentes de estado", "ESLint com a regra do DS", "workflow ci.yml", "workflow fsf-gates.yml", "dependências", "shadcn"]);
  const r = setup({ cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.already, false);
  assert.equal(r.resumed, true);
  assert.match(r.steps[0], /retomando/);
  assert.ok(existsSync(join(dir, "eslint-rules/fsf-ds.mjs")));
  assert.match(readFileSync(join(dir, "eslint.config.mjs"), "utf8"), /fsfDs,/);
  assert.deepEqual(r.paths, [".github/workflows/ci.yml", ".github/workflows/fsf-gates.yml", "docs/arquitetura.md", "eslint-rules", "eslint.config.mjs", "package.json", "src"]);
});

test("revisão F2: app completo é already, com os paths", () => {
  const dir = halfApp();
  setup({ cwd: dir, "skip-install": true });
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "components.json"), "{}");
  const r = setup({ cwd: dir });
  assert.equal(r.already, true);
  assert.ok(r.paths.includes("components.json"));
});

test("dry-run F6: nome do pacote vem da pasta do repo (não 'app' do diretório temporário)", async () => {
  const { packageName } = await import("./setup.mjs");
  assert.equal(packageName("fsf-dryrun"), "fsf-dryrun");
  assert.equal(packageName("Meu Produto!"), "meu-produto");
  assert.equal(packageName("___"), "app");
});

const comDiscovery = (dir, conteudo) => {
  mkdirSync(join(dir, "docs/product"), { recursive: true });
  writeFileSync(join(dir, "docs/product/discovery.md"), conteudo);
  return dir;
};

test("nome do produto: vem do título do discovery, ou da linha Escolhido; placeholder não conta", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-nome-"));
  assert.equal(nomeDoProduto(dir), null);
  comDiscovery(dir, "# Discovery — Tempo Certo\n\n## 7. Nome\n\n**Escolhido:** Outro\n");
  assert.equal(nomeDoProduto(dir), "Tempo Certo");
  comDiscovery(dir, "# Discovery — {{nome_do_produto}}\n\n**Escolhido:** **Ritmo** — curto e fácil de falar.\n");
  assert.equal(nomeDoProduto(dir), "Ritmo");
  comDiscovery(dir, "# Discovery\n\n**Escolhido:** Tempo.io (domínio livre)\n");
  assert.equal(nomeDoProduto(dir), "Tempo.io");
  assert.equal(packageName("Tempo Certo"), "tempo-certo");
  assert.equal(packageName("Ação Já"), "acao-ja");
});

test("setup antes do discovery deixou o nome da pasta no package.json: o setup troca pelo nome do produto", () => {
  const dir = halfApp();
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg.name = packageName(basename(dir));
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  comDiscovery(dir, "# Discovery — Ritmo\n");
  assert.ok(missingParts(dir).includes("nome do produto no package.json"));
  const r = setup({ cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.nome, { pacote: "ritmo", origem: "discovery" });
  assert.equal(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name, "ritmo");
  assert.ok(!missingParts(dir).includes("nome do produto no package.json"));
});

test("nome escolhido à mão no package.json não é trocado pelo do discovery", () => {
  const dir = comDiscovery(halfApp(), "# Discovery — Ritmo\n");
  assert.ok(!missingParts(dir).includes("nome do produto no package.json"));
  const r = setup({ cwd: dir, "skip-install": true });
  assert.equal(r.nome.pacote, "p");
});

test("--nome vence o discovery", () => {
  const dir = comDiscovery(halfApp(), "# Discovery — Ritmo\n");
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, name: "app" }));
  assert.equal(setup({ cwd: dir, "skip-install": true, nome: "Compasso" }).nome.pacote, "compasso");
});

const NEXT_CONFIG = `import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
`;

test("turbopack.root: entra no bloco turbopack que o create-next-app 16 gera, ou num bloco novo; idempotente", () => {
  const out = patchTurbopackRoot(NEXT_CONFIG);
  assert.match(out, /turbopack: \{\n    root: process\.cwd\(\),[^\n]*\n    rules: \{/);
  assert.equal(patchTurbopackRoot(out), out);
  const semBloco = patchTurbopackRoot(`import type { NextConfig } from "next";\n\nconst nextConfig: NextConfig = {\n  /* config options here */\n};\n\nexport default nextConfig;\n`);
  assert.match(semBloco, /const nextConfig: NextConfig = \{\n  turbopack: \{\n    root: process\.cwd\(\),/);
  assert.equal(patchTurbopackRoot(semBloco), semBloco);
  assert.throws(() => patchTurbopackRoot("module.exports = config;"), /turbopack\.root/);
});

test("setup grava turbopack.root no next.config.ts do app", () => {
  const dir = halfApp();
  writeFileSync(join(dir, "next.config.ts"), NEXT_CONFIG);
  setup({ cwd: dir, "skip-install": true });
  assert.match(readFileSync(join(dir, "next.config.ts"), "utf8"), /root: process\.cwd\(\)/);
});

// Retro do Fuça (2026-12-18): ~25 entradas (dev, testes, review, protótipo) com o mesmo contorno. Uma pasta solta na
// raiz do produto (um clone do repo da fábrica, sem git add) entrava no tsc e no next build pelo include **/*.ts do
// create-next-app, e no npm run lint, que varre a raiz. Cada etapa excluía a pasta no tsconfig e desfazia antes do gate.
const NEXT_TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, paths: { "@/*": ["./src/*"] } },
  include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", ".next/dev/types/**/*.ts", "**/*.mts"],
  exclude: ["node_modules"],
}, null, 2) + "\n";

test("tsconfig: o include deixa de pegar a raiz inteira (src, e2e e os arquivos de config); idempotente", () => {
  const out = patchTsconfigInclude(NEXT_TSCONFIG);
  const { include } = JSON.parse(out);
  assert.deepEqual(include, ["next-env.d.ts", "src/**/*.ts", "src/**/*.tsx", "e2e/**/*.ts", "*.ts", "*.mts", ".next/types/**/*.ts", ".next/dev/types/**/*.ts"]);
  assert.ok(!include.some((p) => p.startsWith("**/")), "nenhum padrão pega uma pasta qualquer da raiz");
  assert.equal(patchTsconfigInclude(out), out);
  const proprio = JSON.stringify({ include: ["src"] });
  assert.equal(patchTsconfigInclude(proprio), proprio, "include já mudado à mão fica como está");
});

test("lint: o npm run lint olha só as pastas do produto, sem falhar quando e2e ainda não existe", () => {
  const { lint } = addScripts({ scripts: { lint: "eslint" } }).scripts;
  assert.equal(lint, 'eslint --no-error-on-unmatched-pattern src e2e scripts eslint-rules "*.{ts,mjs}"');
  assert.equal(addScripts({ scripts: { lint: "eslint --fix src" } }).scripts.lint, "eslint --fix src", "lint mudado à mão fica");
});

test("setup grava o tsconfig com include restrito", () => {
  const dir = halfApp();
  writeFileSync(join(dir, "tsconfig.json"), NEXT_TSCONFIG);
  setup({ cwd: dir, "skip-install": true });
  assert.ok(JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8")).include.includes("src/**/*.tsx"));
});

test("revisão F6: ao retomar, o pacote 'app' também ganha o nome do repo", () => {
  const dir = halfApp();
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg.name = "app";
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  setup({ cwd: dir, "skip-install": true });
  const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;
  assert.notEqual(name, "app");
  assert.match(name, /^fsf-setup-half-/);
});
