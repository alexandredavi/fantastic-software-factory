#!/usr/bin/env node
// Instala no app do produto as camadas que as etapas de engenharia precisam. Idempotente.
//
// node ensure.mjs db     → Drizzle + PGlite (local/testes) + Neon (produção), src/db/, drizzle.config.ts
// node ensure.mjs tests  → Vitest + Playwright, e2e/support.ts, rastreabilidade, checagem de migrações
// node ensure.mjs deploy → migração no build da Vercel (scripts/fsf/migrate.mjs) + docs/deploy.md
// node ensure.mjs release → release-please (workflow, config e manifest com a versão do package.json)
// node ensure.mjs whiz → Mr. Whiz (workflow fsf-whiz + gates e CI que o disparam)
// node ensure.mjs componentes → componentes de estado genéricos em src/components/estados (produto montado antes do 0.14.0)
// node ensure.mjs preview → links do preview da Vercel no PR de protótipo (workflow fsf-preview + scripts/fsf/preview-links.mjs)
//   [--cwd repo] [--skip-install]
//
// Nunca sobrescreve arquivo existente.
// Imprime JSON com o que mudou e os caminhos para o commit.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, print } from "./lib.mjs";
import { COMPONENTES_DE_ESTADO, mergeGitignore, sh } from "./setup.mjs";

const T = fileURLToPath(new URL("../templates/app/", import.meta.url));

export const PACKAGES = {
  db: {
    deps: ["drizzle-orm@0.45.4", "@electric-sql/pglite@0.6.0", "@neondatabase/serverless@1.2.1"],
    dev: ["drizzle-kit@0.31.11"],
  },
  // @types/node ^24: o template do Next traz ^20, e o Vitest 5 exige >= 22.
  tests: { deps: [], dev: ["vitest@5.1.2", "@playwright/test@1.65.1", "@types/node@^24"] },
  deploy: { deps: [], dev: [] },
  release: { deps: [], dev: [] },
  whiz: { deps: [], dev: [] },
  preview: { deps: [], dev: [] },
  componentes: { deps: [], dev: [] },
};

const FILES = {
  db: [
    ["db/index.ts", "src/db/index.ts"],
    ["db/local.ts", "src/db/local.ts"],
    ["db/schema.ts", "src/db/schema.ts"],
    ["db/testing.ts", "src/db/testing.ts"],
    ["drizzle.config.ts", "drizzle.config.ts"],
  ],
  tests: [
    ["vitest.config.ts", "vitest.config.ts"],
    ["playwright.config.ts", "playwright.config.ts"],
    ["e2e/support.ts", "e2e/support.ts"],
    ["fsf/traceability.mjs", "scripts/fsf/traceability.mjs"],
    ["fsf/migracoes.mjs", "scripts/fsf/migracoes.mjs"],
  ],
  deploy: [
    ["fsf/migrate.mjs", "scripts/fsf/migrate.mjs"],
    ["../deploy.md", "docs/deploy.md"],
  ],
  release: [
    ["workflows/release-please.yml", ".github/workflows/release-please.yml"],
    ["release-please-config.json", "release-please-config.json"],
  ],
  whiz: [],
  preview: [["fsf/preview-links.mjs", "scripts/fsf/preview-links.mjs"]],
  componentes: COMPONENTES_DE_ESTADO,
};
const NEXT_CONFIGS = ["next.config.ts", "next.config.mjs", "next.config.js"];
const RESET_ROUTE = ["api-e2e-reset/route.ts", "src/app/api/e2e/reset/route.ts"];

const SCRIPTS = {
  db: { "db:generate": "drizzle-kit generate" },
  tests: { test: "vitest run", "test:e2e": "playwright test", trace: "node scripts/fsf/traceability.mjs", migracoes: "node scripts/fsf/migracoes.mjs" },
  deploy: {},
  release: {},
  whiz: {},
  preview: {},
  componentes: {},
};

const GITIGNORE = { db: [".fsf/"], tests: ["test-results/", "playwright-report/", "blob-report/"], deploy: [], release: [], whiz: [".fsf/"], preview: [], componentes: [] };

const MIGRATE = "node scripts/fsf/migrate.mjs";
/** O build passa a migrar antes do next build (a migração só roda na Vercel com FSF_MIGRATE=1). */
export function withMigrateBuild(build) {
  if (!build) return `${MIGRATE} && next build`;
  if (build.includes(MIGRATE)) return build;
  return `${MIGRATE} && ${build}`;
}

export function patchNextConfig(src) {
  if (src.includes("serverExternalPackages")) {
    if (src.includes("@electric-sql/pglite")) return src;
    return src.replace(/serverExternalPackages:\s*\[/, 'serverExternalPackages: ["@electric-sql/pglite", ');
  }
  const m = /const nextConfig(?::\s*NextConfig)?\s*=\s*\{/.exec(src) ?? /export default\s*(?:\(\s*)?\{/.exec(src);
  if (!m) throw new Error("Não reconheci o next.config para adicionar serverExternalPackages.");
  const at = m.index + m[0].length;
  return src.slice(0, at) + '\n  serverExternalPackages: ["@electric-sql/pglite"],' + src.slice(at);
}

const normalize = (s) => s.replace(/\r\n/g, "\n").trim();

/**
 * Instala um workflow da fábrica no produto: cria se não existe e nunca sobrescreve o que já está lá.
 * Se o produto tem uma versão mais nova que a deste plugin (instalada por um plugin mais novo), avisa:
 * quem roda a etapa fica sabendo que o plugin está velho.
 */
export function installWorkflow(current, latest) {
  const content = readFileSync(join(T, "workflows", latest), "utf8");
  if (current == null) return { action: "create", content };
  if (normalize(current) === normalize(content)) return { action: "keep" };
  const noProduto = versaoDoCabecalho(current);
  const doPlugin = versaoDoCabecalho(content);
  if (noProduto != null && doPlugin != null && noProduto > doPlugin) {
    return { action: "warn", note: `O ${latest} do produto é a v${noProduto}, mais nova que a v${doPlugin} deste plugin: não mexi. Atualize o plugin (/plugin update fsf@fsf e reinicie a sessão) antes de rodar esta etapa de novo.` };
  }
  // Produto com a versão antiga: o ensure não sobrescreve (o arquivo pode ter mudança da pessoa), mas diz como atualizar.
  // Sem versão no produto e com versão no plugin: é de antes da primeira versão numerada (o fsf-gates até a v2).
  if (doPlugin != null && (noProduto == null || noProduto < doPlugin)) {
    const qual = noProduto == null ? "de antes da numeração das versões" : `a v${noProduto}`;
    return { action: "outdated", note: `O ${latest} do produto é ${qual}; este plugin traz a v${doPlugin}. Não sobrescrevi: para atualizar, copie templates/app/workflows/${latest} do plugin por cima de .github/workflows/${latest} (secrets e variáveis ficam no GitHub, não no arquivo), confira no diff que nada seu se perdeu e abra um PR só com ele.` };
  }
  return { action: "keep" };
}

/** O "(vN)" do comentário de cabeçalho de um workflow da fábrica, ou null. */
function versaoDoCabecalho(texto) {
  const m = /\(v(\d+)\)/.exec(texto.split("\n").slice(0, 6).join("\n"));
  return m ? Number(m[1]) : null;
}

export function ensure(feature, opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  if (!FILES[feature]) return { ok: false, error: `Camada desconhecida: ${feature}. Use db, tests, deploy, release, whiz, preview ou componentes.` };
  const pkgPath = join(cwd, "package.json");
  if (!existsSync(pkgPath)) return { ok: false, error: "Sem package.json: rode /fsf:setup antes." };

  const changed = [];
  const notes = [];

  // Valida o que pode falhar ANTES de escrever qualquer coisa (nada de repo pela metade).
  let nextConfigPatch = null;
  if (feature === "db") {
    const ncName = NEXT_CONFIGS.find((n) => existsSync(join(cwd, n)));
    if (ncName) {
      const before = readFileSync(join(cwd, ncName), "utf8");
      try { nextConfigPatch = { name: ncName, before, after: patchNextConfig(before) }; }
      catch (err) { return { ok: false, error: `${err.message} Adicione serverExternalPackages: ["@electric-sql/pglite"] em ${ncName} e rode de novo.` }; }
    } else notes.push('next.config não encontrado: adicione serverExternalPackages: ["@electric-sql/pglite"] à mão.');
  }
  const write = (rel, content) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    changed.push(rel);
  };
  const copy = ([from, to]) => { if (!existsSync(join(cwd, to))) write(to, readFileSync(join(T, from), "utf8")); };

  for (const f of FILES[feature]) copy(f);
  // A rota de reset precisa das duas camadas: banco (para zerar) e testes (quem usa).
  if (existsSync(join(cwd, "src/db/index.ts")) && existsSync(join(cwd, "e2e/support.ts"))) copy(RESET_ROUTE);

  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const scripts = { ...pkg.scripts };
  for (const [k, v] of Object.entries(SCRIPTS[feature])) if (!scripts[k]) scripts[k] = v;
  if (feature === "deploy") scripts.build = withMigrateBuild(scripts.build);
  if (JSON.stringify(scripts) !== JSON.stringify(pkg.scripts)) { pkg.scripts = scripts; write("package.json", JSON.stringify(pkg, null, 2) + "\n"); }

  if (feature === "release" && !existsSync(join(cwd, ".release-please-manifest.json"))) {
    // A versão atual do app é o ponto de partida do release-please.
    write(".release-please-manifest.json", JSON.stringify({ ".": pkg.version ?? "0.1.0" }, null, 2) + "\n");
  }

  if (nextConfigPatch && nextConfigPatch.after !== nextConfigPatch.before) write(nextConfigPatch.name, nextConfigPatch.after);

  const install = (rel, latest) => {
    const abs = join(cwd, rel);
    const r = installWorkflow(existsSync(abs) ? readFileSync(abs, "utf8") : null, latest);
    if (r.action === "create") write(rel, r.content);
    if (r.action === "warn" || r.action === "outdated") notes.push(r.note);
  };
  if (feature === "tests" || feature === "whiz") install(".github/workflows/ci.yml", "ci.yml");
  if (feature === "whiz") {
    install(".github/workflows/fsf-gates.yml", "fsf-gates.yml");
    install(".github/workflows/fsf-whiz.yml", "fsf-whiz.yml");
  }
  if (feature === "preview") {
    install(".github/workflows/fsf-preview.yml", "fsf-preview.yml");
    // O script não é sobrescrito (copy), mas uma versão mais velha que a do plugin ganha o caminho de atualização.
    const rel = "scripts/fsf/preview-links.mjs";
    const noProduto = existsSync(join(cwd, rel)) && !changed.includes(rel) ? versaoDoCabecalho(readFileSync(join(cwd, rel), "utf8")) : null;
    const doPlugin = versaoDoCabecalho(readFileSync(join(T, "fsf/preview-links.mjs"), "utf8"));
    if (noProduto != null && doPlugin != null && noProduto < doPlugin) {
      notes.push(`O ${rel} do produto é a v${noProduto}; este plugin traz a v${doPlugin}. Não sobrescrevi: copie templates/app/fsf/preview-links.mjs do plugin por cima dele e abra um PR só com ele.`);
    }
  }

  // O migrate.mjs do produto (do /fsf:deploy) não é sobrescrito. Antes da v2 ele não confere o histórico do banco
  // (migração pulada em silêncio, preview com a migração trocada): o dev e o deploy dizem como trazer a nova.
  if (feature === "db" || feature === "deploy") {
    const rel = "scripts/fsf/migrate.mjs";
    if (existsSync(join(cwd, rel)) && !changed.includes(rel)) {
      const noProduto = versaoDoCabecalho(readFileSync(join(cwd, rel), "utf8")) ?? 1;
      const doPlugin = versaoDoCabecalho(readFileSync(join(T, "fsf/migrate.mjs"), "utf8"));
      if (doPlugin != null && noProduto < doPlugin) {
        notes.push(`O ${rel} do produto é a v${noProduto}; este plugin traz a v${doPlugin}, que confere o histórico do banco antes de migrar (migração que seria pulada em silêncio, preview com uma migração trocada) e mostra a mensagem do Postgres. Não sobrescrevi: copie templates/app/fsf/migrate.mjs do plugin por cima dele e abra um PR só com ele.`);
      }
    }
  }

  if (feature === "componentes") {
    // A regra de lint do produto não é sobrescrita: sem a fsf-arch/estados, diz como trazer a nova.
    const regra = join(cwd, "eslint-rules/fsf-arch.mjs");
    if (existsSync(regra) && !readFileSync(regra, "utf8").includes("fsf-arch/estados")) {
      notes.push("O eslint-rules/fsf-arch.mjs do produto é de antes das regras de componentes (fsf-arch/estados e o import entre áreas). Não sobrescrevi: para ligá-las, copie templates/app/eslint-rules/fsf-arch.mjs do plugin por cima dele, rode npm run lint e corrija o que ele apontar (ou mova o que for de outra área para src/components/comum) num PR só com isso.");
    }
  }

  const gi = join(cwd, ".gitignore");
  const giBefore = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  const giAfter = mergeGitignore(giBefore, "", GITIGNORE[feature]);
  if (giAfter !== giBefore) write(".gitignore", giAfter);

  const installed = [];
  if (!opts["skip-install"]) {
    const { deps, dev } = PACKAGES[feature];
    const has = (spec) => {
      const name = spec.replace(/@[^@/]+$/, "");
      const current = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
      if (!current) return false;
      // @types/node precisa ser >= 22 (Vitest 5); a versão ^20 do template do Next é trocada.
      if (name === "@types/node") return Number(/\d+/.exec(current)?.[0]) >= 22;
      return true;
    };
    const missingDeps = deps.filter((d) => !has(d));
    const missingDev = dev.filter((d) => !has(d));
    if (missingDeps.length) {
      const r = sh("npm", ["install", "--no-audit", "--no-fund", ...missingDeps], cwd);
      if (!r.ok) return { ok: false, error: `npm install falhou: ${r.err.slice(-800)}`, changed };
      installed.push(...missingDeps);
    }
    if (missingDev.length) {
      const r = sh("npm", ["install", "--no-audit", "--no-fund", "-D", ...missingDev], cwd);
      if (!r.ok) return { ok: false, error: `npm install -D falhou: ${r.err.slice(-800)}`, changed };
      installed.push(...missingDev);
    }
    if (installed.length) { changed.push("package.json", "package-lock.json"); }
  }

  const paths = [...new Set(changed)].filter((p) => existsSync(join(cwd, p))).sort();
  return { ok: true, feature, changed: paths, installed, notes, paths };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  let result;
  try { result = ensure(args._[0], args); }
  catch (err) { result = { ok: false, error: `Falha inesperada: ${err.message}` }; }
  print(result, result.ok ? 0 : 1);
}
