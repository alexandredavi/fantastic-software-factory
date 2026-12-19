// Utilitários compartilhados pelos scripts da fábrica (sem dependências).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

export function run(cmd, args, cwd, { input } = {}) {
  try {
    const out = execFileSync(cmd, args, { cwd, encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    return { ok: true, out: out.trim() };
  } catch (e) {
    return { ok: false, out: (e.stdout ?? "").toString().trim(), err: (e.stderr ?? e.message ?? "").toString().trim() };
  }
}

export const git = (cwd, ...args) => run("git", args, cwd);

// No GitHub Actions a claude-code-action restaura o .git/config depois de cada sessão e avisa ("The session changed
// files that later steps trust"). O que só grava config (o upstream do push -u, o --track) fica de fora lá: o
// workspace morre com o job, e os scripts sempre dizem o remoto e o branch por extenso (retro 2026-12-19).
export const noGithubActions = (env = process.env) => env.GITHUB_ACTIONS === "true";

// gh real, ou falso quando FSF_FAKE_GH=<arquivo-de-log> (testes): registra a chamada e devolve respostas plausíveis.
let fakeCounter = 100;
export function gh(cwd, ...args) {
  const log = process.env.FSF_FAKE_GH;
  if (!log) return run("gh", args, cwd);
  appendFileSync(log, JSON.stringify(args) + "\n");
  const [a, b] = args;
  if (a === "--version") return { ok: true, out: "gh version 2.0.0 (fake)" };
  if (a === "repo" && b === "view" && args[2] && !args[2].startsWith("-")) {
    // Repo pelo nome (repo.mjs confere se já existe): só existe com FSF_FAKE_GH_REPO_EXISTS=1.
    return process.env.FSF_FAKE_GH_REPO_EXISTS === "1" ? { ok: true, out: JSON.stringify({ nameWithOwner: args[2] }) } : { ok: false, out: "", err: `GraphQL: Could not resolve to a Repository with the name '${args[2]}'.` };
  }
  if (a === "repo" && b === "create") {
    // --remote origin: o gh real liga o remoto; aqui ele aponta para FSF_FAKE_GH_REMOTE (um repo bare dos testes).
    if (args.includes("--remote") && process.env.FSF_FAKE_GH_REMOTE) run("git", ["remote", "add", "origin", process.env.FSF_FAKE_GH_REMOTE], cwd);
    return { ok: true, out: `https://github.com/${args[2]}` };
  }
  if (a === "repo" && b === "view") {
    return { ok: true, out: JSON.stringify({ nameWithOwner: "fake/produto", visibility: process.env.FSF_FAKE_GH_VISIBILITY ?? "PUBLIC", defaultBranchRef: { name: "main" } }) };
  }
  if (a === "issue" && b === "comment") {
    if (process.env.FSF_FAKE_GH_COMMENT_FAIL) return { ok: false, out: "", err: "HTTP 403: Resource not accessible by personal access token" };
    return { ok: true, out: `https://github.com/fake/fsf/issues/1#issuecomment-${++fakeCounter}` };
  }
  if (a === "pr" && b === "list") return { ok: true, out: process.env.FSF_FAKE_GH_PRS ?? "[]" };
  if (a === "secret" && b === "list") return { ok: true, out: process.env.FSF_FAKE_GH_SECRETS ?? "[]" };
  if (a === "variable" && b === "list") return { ok: true, out: process.env.FSF_FAKE_GH_VARIABLES ?? "[]" };
  if (a === "repo" && b === "view" && args.join(" ").includes("defaultBranchRef")) return { ok: true, out: '{"nameWithOwner":"fake/produto","defaultBranchRef":{"name":"main"}}' };
  if (a === "api") {
    // FSF_FAKE_GH_API: JSON { "<caminho da api>": resposta }
    const routes = JSON.parse(process.env.FSF_FAKE_GH_API ?? "{}");
    const path = args.find((x, i) => i > 0 && !x.startsWith("-")) ?? "";
    return path in routes ? { ok: true, out: JSON.stringify(routes[path]) } : { ok: false, out: "", err: `HTTP 404: ${path}` };
  }
  if (a === "pr" && b === "create") return { ok: true, out: "https://github.com/fake/produto/pull/1" };
  if (a === "issue" && b === "list") return { ok: true, out: process.env.FSF_FAKE_GH_ISSUES ?? "[]" };
  if (a === "issue" && b === "create") return { ok: true, out: `https://github.com/fake/produto/issues/${++fakeCounter}` };
  return { ok: true, out: "" };
}

export function defaultBranch(cwd) {
  const ref = git(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD");
  if (ref.ok && ref.out) return ref.out.replace(/^origin\//, "");
  for (const b of ["main", "master"]) if (git(cwd, "rev-parse", "--verify", "--quiet", b).ok) return b;
  return "main";
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) args[key] = true;
      else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

/** Nome válido de pacote npm e de repositório no GitHub ("Tempo Certo" → "tempo-certo"). */
export function slug(nome) {
  const n = String(nome).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-").replace(/^[._-]+|[._-]+$/g, "");
  return n || "app";
}

/**
 * Nome do produto escolhido no discovery (docs/product/discovery.md): o título "# Discovery — <Nome>" do template,
 * ou a linha "**Escolhido:** <Nome>" da seção Nome. null quando não há discovery ou o nome ainda é o placeholder.
 */
export function nomeDoProduto(cwd) {
  const arquivo = join(cwd, "docs", "product", "discovery.md");
  if (!existsSync(arquivo)) return null;
  const texto = readFileSync(arquivo, "utf8").replace(/^﻿/, "");
  const limpa = (s) => (s ?? "").replace(/[*_`"]/g, "").split(/\s+[—–-]\s+|\s*\(|[:.;,](?=\s|$)/)[0].trim();
  const titulo = limpa(/^#\s+Discovery\s*[—–-]\s*(.+)$/m.exec(texto)?.[1]);
  const escolhido = limpa(/\*\*Escolhido:?\*\*:?\s*(.+)$/m.exec(texto)?.[1]);
  const valido = (n) => n && !/[{}<>]/.test(n) ? n : null;
  return valido(titulo) ?? valido(escolhido);
}

export const list = (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

/**
 * Anota no diário local (.fsf/diario/fatos.jsonl) o resultado de um script da fábrica: são os "fatos"
 * que o /fsf:<etapa> junta ao autorrelato no fim da execução (scripts/diario.mjs).
 * Só em repo de produto (com .fsf/ no .gitignore). FSF_DIARIO=0 desliga. Nunca falha o script.
 */
export function anotarFato(obj, { cwd = process.cwd(), argv = process.argv, env = process.env, code = 0 } = {}) {
  try {
    if (env.FSF_DIARIO === "0") return false;
    const script = basename(argv[1] ?? "");
    if (!script.endsWith(".mjs") || script === "diario.mjs") return false;
    const gi = join(cwd, ".gitignore");
    if (!existsSync(gi) || !/^\/?\.fsf\/?\s*$/m.test(readFileSync(gi, "utf8"))) return false;
    const ok = code === 0 && obj?.ok !== false && !obj?.blocking;
    let erro = obj?.error ?? (!ok || obj?.opened === false ? obj?.reason : undefined);
    if (!erro && Array.isArray(obj?.failures) && obj.failures.length) erro = `${obj.failures.length} item(ns) reprovado(s)`;
    const linha = { ts: new Date().toISOString(), script, args: argv.slice(2).join(" ").slice(0, 200), ok, ...(erro ? { erro: String(erro).slice(0, 400) } : {}) };
    mkdirSync(join(cwd, ".fsf", "diario"), { recursive: true });
    appendFileSync(join(cwd, ".fsf", "diario", "fatos.jsonl"), JSON.stringify(linha) + "\n");
    return true;
  } catch {
    return false;
  }
}

export function print(obj, code = 0) {
  process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
  process.exitCode = code;
  anotarFato(obj, { code });
}
