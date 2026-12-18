#!/usr/bin/env node
// Monta o app do produto no repo: Next.js (App Router, TS, Tailwind, ESLint) + shadcn/ui
// + regras de lint do Design System e das camadas + docs/arquitetura.md + componentes de estado + workflows de CI e de labels dos gates.
//
// node setup.mjs [--cwd repo] [--skip-install]
//
// Nunca sobrescreve o que já existe no repo (README, docs/, .gitignore é mesclado).
// Imprime JSON com o que foi feito e os caminhos para o gate.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nomeDoProduto, parseArgs, print, slug } from "./lib.mjs";

export const VERSIONS = { "create-next-app": "16.4.6", shadcn: "4.23.1" };
export const UI_COMPONENTS = ["button", "card", "input", "label", "badge", "table", "dialog", "select", "textarea", "sonner", "skeleton", "separator", "tabs", "alert", "dropdown-menu", "tooltip"];
const TEMPLATES = fileURLToPath(new URL("../templates/app/", import.meta.url));
// Componentes de estado genéricos (carregando, vazio, erro): toda tela usa estes, nenhuma escreve o seu.
// [template em templates/app, destino no produto]. O ensure.mjs componentes instala nos produtos antigos.
export const COMPONENTES_DE_ESTADO = ["aviso-de-erro", "estado-vazio", "carregando-lista"]
  .map((n) => [`components/estados/${n}.tsx`, `src/components/estados/${n}.tsx`]);
const SKIP = new Set(["node_modules", ".next", ".git"]);

// No Windows, npx/npm são .cmd e precisam de shell; monta a linha com aspas em vez de passar a lista (DEP0190).
const quote = (a) => (/^[\w@./:=*-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`);
export function sh(cmd, args, cwd) {
  const opts = { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 };
  const r = process.platform === "win32"
    ? spawnSync([cmd, ...args].map(quote).join(" "), { ...opts, shell: true })
    : spawnSync(cmd, args, opts);
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: ((r.stderr ?? "") + (r.error?.message ?? "")).trim() };
}

export function mergeGitignore(current, incoming, extra = [".fsf/"]) {
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim()));
  const add = [...incoming.split(/\r?\n/), ...extra].map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !have.has(l));
  const unique = [...new Set(add)];
  if (!unique.length) return current;
  return `${current.trimEnd()}${current.trim() ? "\n\n" : ""}# fábrica / Next.js\n${unique.join("\n")}\n`;
}

/** Registra um bloco da fábrica no eslint.config.mjs do Next: import + entrada logo depois do nextTs. Idempotente. */
function registerEslintBlock(src, { file, ident, entry, label }) {
  if (src.includes(file)) return src;
  const importLine = `import ${ident} from "./eslint-rules/${file}";\n`;
  const lastImport = [...src.matchAll(/^import .*;[ \t]*$/gm)].pop();
  const withImport = lastImport
    ? src.slice(0, lastImport.index + lastImport[0].length) + "\n" + importLine.trimEnd() + src.slice(lastImport.index + lastImport[0].length)
    : importLine + src;
  // Depois do bloco do DS, se ele já estiver lá; senão, depois do nextTs ou no início do defineConfig.
  if (/^\s*fsfDs,/m.test(withImport) && ident !== "fsfDs") return withImport.replace(/^(\s*)fsfDs,/m, `$1fsfDs,\n$1${entry},`);
  if (/\.\.\.nextTs,/.test(withImport)) return withImport.replace(/(\.\.\.nextTs,)/, `$1\n  ${entry},`);
  if (/defineConfig\(\[/.test(withImport)) return withImport.replace(/defineConfig\(\[/, `defineConfig([\n  ${entry},`);
  throw new Error(`Não reconheci o formato do eslint.config.mjs para registrar ${label}.`);
}

export function patchEslintConfig(src) {
  return registerEslintBlock(src, { file: "fsf-ds.mjs", ident: "fsfDs", entry: "fsfDs", label: "a regra do DS" });
}

/** Regra de camadas (fsf-arch/camadas) + eslint-disable sem efeito em src/. O módulo exporta uma lista. */
export function patchEslintArch(src) {
  return registerEslintBlock(src, { file: "fsf-arch.mjs", ident: "fsfArch", entry: "...fsfArch", label: "a regra de camadas" });
}

/** Nome de pacote npm válido ("Tempo Certo" → "tempo-certo"). */
export const packageName = slug;

/**
 * Nome do pacote: o do produto (--nome, ou o escolhido no discovery); sem discovery, o da pasta do repo.
 * origem diz de onde veio, para a skill avisar quando caiu na pasta.
 */
export function nomeDoPacote(cwd, nome) {
  if (typeof nome === "string" && nome.trim()) return { nome: packageName(nome), origem: "argumento" };
  const doProduto = nomeDoProduto(cwd);
  if (doProduto) return { nome: packageName(doProduto), origem: "discovery" };
  return { nome: packageName(basename(cwd)), origem: "pasta" };
}

// O package.json ainda tem um nome provisório: "app" (o diretório temporário do create-next-app) ou o da pasta,
// de um setup feito antes do discovery. Um nome escolhido à mão não é trocado.
const nomeProvisorio = (cwd, atual) => atual === "app" || atual === packageName(basename(cwd));

/**
 * turbopack.root no next.config: sem ele, um package-lock.json fora do projeto (ex.: no diretório home) faz o
 * Next escolher a pasta errada como raiz e avisar no build. process.cwd() é a pasta do app quando o next roda
 * pelos scripts do npm (local, CI e Vercel), e funciona nos dois carregadores do next.config.ts (ESM nativo e
 * CommonJS), ao contrário de __dirname e import.meta.url.
 */
export function patchTurbopackRoot(src) {
  if (/turbopack\s*:\s*\{[^}]*\broot\s*:/.test(src)) return src;
  const linha = "root: process.cwd(), // fsf: a raiz é o app, mesmo com outro package-lock.json acima da pasta";
  const bloco = /turbopack\s*:\s*\{/.exec(src);
  if (bloco) {
    const at = bloco.index + bloco[0].length;
    return src.slice(0, at) + `\n    ${linha}` + src.slice(at);
  }
  const m = /const nextConfig(?::\s*NextConfig)?\s*=\s*\{/.exec(src) ?? /export default\s*(?:\(\s*)?\{/.exec(src);
  if (!m) throw new Error("Não reconheci o next.config para adicionar turbopack.root.");
  const at = m.index + m[0].length;
  return src.slice(0, at) + `\n  turbopack: {\n    ${linha}\n  },` + src.slice(at);
}

// O lint olha só as pastas do produto: o "eslint" do create-next-app varre a raiz e pega uma pasta solta (ex.: um
// clone do repo da fábrica). --no-error-on-unmatched-pattern: o e2e só nasce no /fsf:dev.
export const LINT = 'eslint --no-error-on-unmatched-pattern src e2e scripts eslint-rules "*.{ts,mjs}"';

export function addScripts(pkg) {
  // next typegen gera os tipos de rota (LayoutProps, PageProps) que o tsc precisa antes do primeiro build.
  pkg.scripts = { ...pkg.scripts, typecheck: pkg.scripts?.typecheck ?? "next typegen && tsc --noEmit" };
  if (pkg.scripts.lint === "eslint") pkg.scripts.lint = LINT;
  return pkg;
}

// O include do create-next-app (**/*.ts, **/*.tsx, **/*.mts) pega qualquer pasta da raiz: uma pasta solta, fora do
// produto, quebra o tsc e o next build. Retro do Fuça (2026-12-18): ~25 etapas contornaram à mão. Só troca os
// padrões do create-next-app; um include já mudado à mão fica como está.
const INCLUDE_AMPLO = new Set(["**/*.ts", "**/*.tsx", "**/*.mts"]);
const INCLUDE_PRODUTO = ["src/**/*.ts", "src/**/*.tsx", "e2e/**/*.ts", "*.ts", "*.mts"];
export function patchTsconfigInclude(text) {
  const json = JSON.parse(text);
  if (!Array.isArray(json.include) || !json.include.some((p) => INCLUDE_AMPLO.has(p))) return text;
  const resto = json.include.filter((p) => !INCLUDE_AMPLO.has(p) && !INCLUDE_PRODUTO.includes(p));
  const at = resto.indexOf("next-env.d.ts") + 1;
  json.include = [...resto.slice(0, at), ...INCLUDE_PRODUTO, ...resto.slice(at)];
  return JSON.stringify(json, null, 2) + "\n";
}

// Copia src → dst sem sobrescrever.
function mergeTree(src, dst) {
  for (const name of readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(name.name)) continue;
    const from = join(src, name.name);
    const to = join(dst, name.name);
    if (name.isDirectory()) {
      if (!existsSync(to)) cpSync(from, to, { recursive: true });
      else mergeTree(from, to);
    } else if (!existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
    }
  }
}

function writeIfMissing(cwd, rel, content) {
  const abs = join(cwd, rel);
  if (existsSync(abs)) return false;
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return true;
}

// Tudo o que o setup cria ou altera no repo: é o que vai para o commit do gate (filtrado pelo que existe).
export const SETUP_PATHS = [
  ".github/workflows/ci.yml", ".github/workflows/fsf-gates.yml", ".gitignore", "AGENTS.md", "CLAUDE.md",
  "components.json", "docs/arquitetura.md", "eslint-rules", "eslint.config.mjs", "next.config.ts", "package.json",
  "package-lock.json", "postcss.config.mjs", "public", "src", "tsconfig.json",
];

const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const isNextApp = (pkg) => Boolean(pkg?.dependencies?.next ?? pkg?.devDependencies?.next);

/** O que ainda falta num repo (vazio = setup completo). */
export function missingParts(cwd) {
  const missing = [];
  const pkg = readJson(join(cwd, "package.json"));
  if (!pkg) return ["app"];
  const produto = nomeDoProduto(cwd);
  if (produto && pkg.name !== packageName(produto) && nomeProvisorio(cwd, pkg.name)) missing.push("nome do produto no package.json");
  if (!pkg.scripts?.typecheck) missing.push("typecheck");
  if (!existsSync(join(cwd, "eslint-rules/fsf-ds.mjs"))) missing.push("regra do DS");
  if (COMPONENTES_DE_ESTADO.some(([, to]) => !existsSync(join(cwd, to)))) missing.push("componentes de estado");
  const eslint = join(cwd, "eslint.config.mjs");
  if (!existsSync(eslint) || !readFileSync(eslint, "utf8").includes("fsf-ds")) missing.push("ESLint com a regra do DS");
  for (const wf of ["ci.yml", "fsf-gates.yml"]) if (!existsSync(join(cwd, ".github/workflows", wf))) missing.push(`workflow ${wf}`);
  if (!existsSync(join(cwd, "node_modules"))) missing.push("dependências");
  if (!existsSync(join(cwd, "components.json"))) missing.push("shadcn");
  return missing;
}

const pathsIn = (cwd) => SETUP_PATHS.filter((p) => existsSync(join(cwd, p)));

export function setup(opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const steps = [];
  const fail = (error) => ({ ok: false, error, steps, paths: pathsIn(cwd), resumable: existsSync(join(cwd, "package.json")) });
  const pkgPath = join(cwd, "package.json");
  const existing = readJson(pkgPath);
  if (existsSync(pkgPath) && !isNextApp(existing)) {
    return { ok: false, error: "Já existe um package.json que não é de um app Next.js. O setup da fábrica não se aplica a este repo." };
  }
  const missing = missingParts(cwd);
  if (missing.length === 0) return { ok: true, already: true, reason: "O app já está montado e completo. Nada a fazer.", paths: pathsIn(cwd) };
  const resumed = Boolean(existing);
  if (resumed) steps.push(`retomando um setup incompleto (faltava: ${missing.join(", ")})`);

  // 1. Next.js num diretório temporário (o create-next-app recusa diretórios com arquivos que não conhece).
  if (!existing) {
    const tmp = mkdtempSync(join(tmpdir(), "fsf-setup-"));
    try {
      const app = join(tmp, "app");
      const cna = sh("npx", ["--yes", `create-next-app@${VERSIONS["create-next-app"]}`, app,
        "--ts", "--tailwind", "--eslint", "--app", "--src-dir", "--import-alias", "@/*", "--use-npm",
        "--yes", "--disable-git", "--no-agent-feedback", "--empty", "--skip-install"], tmp);
      if (!cna.ok) return fail(`create-next-app falhou: ${cna.err.slice(-800)}`);
      steps.push(`create-next-app@${VERSIONS["create-next-app"]}`);

      // 2. Mescla no repo sem sobrescrever; .gitignore é unido.
      const gi = join(cwd, ".gitignore");
      const incomingGi = existsSync(join(app, ".gitignore")) ? readFileSync(join(app, ".gitignore"), "utf8") : "";
      const currentGi = existsSync(gi) ? readFileSync(gi, "utf8") : "";
      mergeTree(app, cwd);
      writeFileSync(gi, mergeGitignore(currentGi, incomingGi));
      steps.push("app mesclado no repo");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // 3. Script de typecheck (idempotente).
  const pkgJson = addScripts(JSON.parse(readFileSync(pkgPath, "utf8")));
  // O create-next-app gerou numa pasta temporária "app": o pacote leva o nome do produto, escolhido no discovery
  // (vai para a release), e não o da pasta.
  const nome = nomeDoPacote(cwd, opts.nome);
  if (nomeProvisorio(cwd, pkgJson.name) && pkgJson.name !== nome.nome) {
    pkgJson.name = nome.nome;
    const de = { discovery: "do produto, escolhido no discovery", argumento: "do --nome", pasta: "da pasta: não há discovery" }[nome.origem];
    steps.push(`package.json com o nome ${nome.nome} (${de})`);
  }
  writeFileSync(pkgPath, JSON.stringify(pkgJson, null, 2) + "\n");

  // 3b. turbopack.root no next.config.ts (idempotente; formato desconhecido vira aviso, não falha).
  const notes = [];
  const ncPath = join(cwd, "next.config.ts");
  if (existsSync(ncPath)) {
    try { writeFileSync(ncPath, patchTurbopackRoot(readFileSync(ncPath, "utf8"))); }
    catch (err) { notes.push(`${err.message} Adicione turbopack: { root: process.cwd() } à mão.`); }
  }

  // 3c. tsconfig com include restrito (idempotente; JSON que não parseia vira aviso).
  const tsPath = join(cwd, "tsconfig.json");
  if (existsSync(tsPath)) {
    try { writeFileSync(tsPath, patchTsconfigInclude(readFileSync(tsPath, "utf8"))); }
    catch (err) { notes.push(`tsconfig.json não foi ajustado (${err.message}): troque os padrões **/* do include por src, e2e e os arquivos de config da raiz.`); }
  }

  // 4. Regras de lint do Design System e das camadas (idempotente).
  writeIfMissing(cwd, "eslint-rules/fsf-ds.mjs", readFileSync(join(TEMPLATES, "eslint-rules/fsf-ds.mjs"), "utf8"));
  writeIfMissing(cwd, "eslint-rules/fsf-arch.mjs", readFileSync(join(TEMPLATES, "eslint-rules/fsf-arch.mjs"), "utf8"));
  const eslintPath = join(cwd, "eslint.config.mjs");
  if (!existsSync(eslintPath)) return fail("eslint.config.mjs não encontrado: o app não foi gerado com --eslint.");
  writeFileSync(eslintPath, patchEslintArch(patchEslintConfig(readFileSync(eslintPath, "utf8"))));
  steps.push("regras fsf-ds/no-raw-styles, fsf-arch/camadas e fsf-arch/aceite registradas no ESLint");

  // 4b. Padrões de arquitetura em vigor: a spec técnica lê e atualiza a cada story.
  writeIfMissing(cwd, "docs/arquitetura.md", readFileSync(join(TEMPLATES, "../arquitetura.md"), "utf8"));
  steps.push("docs/arquitetura.md");

  // 4c. Componentes de estado (src/components/estados): o carregando, o vazio e o erro de toda tela.
  for (const [from, to] of COMPONENTES_DE_ESTADO) writeIfMissing(cwd, to, readFileSync(join(TEMPLATES, from), "utf8"));
  steps.push("componentes de estado em src/components/estados (AvisoDeErro, EstadoVazio, CarregandoLista)");

  // 5. Workflows: CI e labels dos gates (não sobrescreve).
  for (const wf of ["ci.yml", "fsf-gates.yml"]) {
    writeIfMissing(cwd, `.github/workflows/${wf}`, readFileSync(join(TEMPLATES, "workflows", wf), "utf8"));
  }
  steps.push("workflows ci.yml e fsf-gates.yml");

  // 6. Dependências e shadcn/ui. Cada passo é idempotente: rodar de novo depois de uma falha completa o que faltou.
  if (!opts["skip-install"]) {
    const install = sh("npm", ["install", "--no-audit", "--no-fund"], cwd);
    if (!install.ok) return fail(`npm install falhou: ${install.err.slice(-800)}. Rode /fsf:setup de novo para retomar.`);
    steps.push("npm install");
    if (!existsSync(join(cwd, "components.json"))) {
      const init = sh("npx", ["--yes", `shadcn@${VERSIONS.shadcn}`, "init", "-d", "-y"], cwd);
      if (!init.ok) return fail(`shadcn init falhou: ${init.err.slice(-800)}. Rode /fsf:setup de novo para retomar.`);
    }
    const add = sh("npx", ["--yes", `shadcn@${VERSIONS.shadcn}`, "add", ...UI_COMPONENTS, "-y"], cwd);
    if (!add.ok) return fail(`shadcn add falhou: ${add.err.slice(-800)}. Rode /fsf:setup de novo para retomar.`);
    steps.push(`shadcn@${VERSIONS.shadcn} init + ${UI_COMPONENTS.length} componentes`);
  }

  return {
    ok: true, already: false, resumed, versions: VERSIONS, steps, paths: pathsIn(cwd), components: UI_COMPONENTS,
    nome: { pacote: pkgJson.name, origem: nome.origem }, ...(notes.length ? { notes } : {}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let result;
  try { result = setup(parseArgs(process.argv.slice(2))); }
  catch (err) { result = { ok: false, error: `Falha inesperada: ${err.message}` }; }
  print(result, result.ok ? 0 : 1);
}
