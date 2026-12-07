#!/usr/bin/env node
// Estado dos deploys do produto, lido do GitHub (onde a integração da Vercel reporta).
//
// node deploy-status.mjs [--cwd repo]
// → JSON { ok, vercel, production, previews[], buildMigrates, apagaBranchNoMerge, notes[] }
//
// Fontes (validadas no dry-run da F6 — a integração atual da Vercel NÃO usa a API de Deployments):
// - estado: o commit status com contexto "Vercel" do commit (main para produção, head do PR para preview);
//   target_url = página do deploy no painel da Vercel.
// - URL do preview: o comentário do vercel[bot] no PR.
// production = o deploy do ÚLTIMO commit da main (depois de um Instant Rollback, pode não ser o que está no ar).
// apagaBranchNoMerge = o GitHub apaga o branch no merge? A integração Neon-Managed só apaga o branch do
// preview no Neon quando o branch do Git some; sem isso, o plano gratuito chega ao limite de branches.
// null = não deu para ler (sem permissão de admin no repo, por exemplo).
// storage = o banco de produção é o do Storage da Vercel (Neon Vercel-Managed, "Billed via Vercel")? Lido com a CLI
// da Vercel (`vercel api /v1/storage/stores`), só leitura e só nomes: nunca imprime URL de banco nem valor de variável.
// A integração Neon-Managed (conta do Neon ligada) não aparece nessa lista; um store com produto "neon" ligado ao
// projeto é o banco do Storage, cujos branches preview/* nunca são apagados (retro do Lida, 2026-12-07).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gh, parseArgs, print } from "./lib.mjs";

const api = (cwd, path) => {
  const r = gh(cwd, "api", path);
  return r.ok ? JSON.parse(r.out || "null") : null;
};

/** Status "Vercel" de um commit (ref = branch ou sha). null = sem deploy da Vercel. */
export function vercelStatus(cwd, ref) {
  const combined = api(cwd, `repos/{owner}/{repo}/commits/${ref}/status`);
  // Contexto exato "Vercel" (ou "Vercel – <projeto>"); "Vercel Preview Comments" é outro status, sempre verde.
  const s = (combined?.statuses ?? []).find((x) => /^Vercel(?: [–-] .+)?$/.test(x.context ?? "") && !/preview comments/i.test(x.context ?? ""));
  return s ? { state: s.state, inspect: s.target_url ?? null, description: s.description ?? null } : null;
}

/** URL do preview no comentário do vercel[bot] no PR. */
export function previewUrl(cwd, pr) {
  const comments = api(cwd, `repos/{owner}/{repo}/issues/${pr}/comments?per_page=50`);
  for (const c of Array.isArray(comments) ? comments : []) {
    if (!/vercel/i.test(c.user?.login ?? "")) continue;
    const m = /https:\/\/[a-z0-9.-]+\.vercel\.app/i.exec(c.body ?? "");
    if (m) return m[0];
  }
  return null;
}

/**
 * CLI da Vercel (só `vercel api`, leitura). FSF_FAKE_VERCEL (testes) = JSON { "<endpoint>": resposta | { "erro": "…" } }.
 * MSYS_NO_PATHCONV=1: no Git Bash do Windows, sem isso o /v1/... vira um caminho do Windows.
 */
export function vercelApi(cwd, endpoint) {
  const fake = process.env.FSF_FAKE_VERCEL;
  if (fake !== undefined) {
    const r = JSON.parse(fake || "{}")[endpoint];
    if (r === undefined) return { ok: false, err: "vercel: command not found" };
    return r?.erro ? { ok: false, err: r.erro } : { ok: true, data: r };
  }
  // No Windows a CLI é um vercel.cmd, que só roda pelo shell: a linha vai inteira (o endpoint é montado aqui, sem
  // entrada de fora além de um teamId já validado).
  const win = process.platform === "win32";
  const p = spawnSync(win ? `vercel api ${endpoint} --raw` : "vercel", win ? [] : ["api", endpoint, "--raw"], {
    cwd, encoding: "utf8", timeout: 60000, env: { ...process.env, MSYS_NO_PATHCONV: "1" },
    stdio: ["ignore", "pipe", "pipe"], shell: win,
  });
  if (p.status !== 0) return { ok: false, err: (p.stderr || p.error?.message || "vercel api falhou").trim().split("\n").pop() };
  try { return { ok: true, data: JSON.parse(p.stdout) }; } catch { return { ok: false, err: "resposta da Vercel não é JSON" }; }
}

/** Nomes pelos quais o projeto da Vercel pode aparecer: o link local (.vercel/project.json), o package.json e o repo. */
function projetoVercel(cwd, repoName) {
  const ler = (p) => { try { return JSON.parse(readFileSync(join(cwd, p), "utf8")); } catch { return null; } };
  const link = ler(".vercel/project.json");
  const nomes = new Set([link?.projectName, ler("package.json")?.name, repoName].filter(Boolean));
  const ids = new Set([link?.projectId].filter(Boolean));
  const teamId = /^team_[A-Za-z0-9]+$/.test(link?.orgId ?? "") ? link.orgId : null;
  return { nomes, ids, teamId };
}

/**
 * O banco do projeto é o do Storage da Vercel? Só leitura e só nomes.
 * → { checked: true, vercelManaged: [{ name, product, projects }] } ou { checked: false, reason }.
 */
export function storageCheck(cwd, repoName = null) {
  const { nomes, ids, teamId } = projetoVercel(cwd, repoName);
  const r = vercelApi(cwd, `/v1/storage/stores${teamId ? `?teamId=${teamId}` : ""}`);
  if (!r.ok) return { checked: false, reason: `não deu para conferir pela CLI da Vercel (${r.err}): rode \`vercel login\` e /fsf:deploy status de novo` };
  const stores = Array.isArray(r.data) ? r.data : r.data?.stores ?? [];
  const neon = (s) => [s.product?.slug, s.product?.integration?.slug, s.product?.name].some((x) => /neon/i.test(x ?? ""));
  const projetos = (s) => (s.projectsMetadata ?? []).map((m) => ({ id: m.projectId ?? m.id ?? null, name: m.name ?? m.projectName ?? null }));
  const doProjeto = (s) => projetos(s).some((m) => ids.has(m.id) || nomes.has(m.name));
  const vercelManaged = stores
    .filter((s) => neon(s) && doProjeto(s))
    .map((s) => ({ name: s.name ?? s.id, product: s.product?.name ?? "Neon", projects: projetos(s).map((m) => m.name).filter(Boolean) }));
  return { checked: true, vercelManaged };
}

export function deployStatus(opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const notes = [];
  const pkgPath = join(cwd, "package.json");
  const build = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, "utf8")).scripts?.build ?? "" : "";
  const buildMigrates = build.includes("scripts/fsf/migrate.mjs");
  if (!buildMigrates) notes.push("O build ainda não migra o banco: rode /fsf:deploy para instalar a migração no build.");

  const repo = gh(cwd, "repo", "view", "--json", "defaultBranchRef,name");
  const repoName = repo.ok ? JSON.parse(repo.out || "{}").name ?? null : null;
  const storage = storageCheck(cwd, repoName);
  if (!storage.checked) notes.push(`Banco do Storage da Vercel: ${storage.reason}.`);
  for (const s of storage.vercelManaged ?? []) {
    notes.push(`O banco é o do Storage da Vercel (${s.name}, "Billed via Vercel"): troque para a Neon-Managed (veja "Produto que já usa o banco do Storage da Vercel" no docs/deploy.md). Nele, os branches preview/* do Neon nunca são apagados, e o plano gratuito acaba depois de alguns PRs ("Resource provisioning failed").`);
  }

  if (!repo.ok) {
    return { ok: true, github: "indisponível (sem remoto ou gh sem login)", vercel: "desconhecido", production: null, previews: [], buildMigrates, storage, notes };
  }
  const main = JSON.parse(repo.out || "{}").defaultBranchRef?.name ?? "main";

  const prodStatus = vercelStatus(cwd, main);
  const production = prodStatus ? { ref: main, ...prodStatus } : null;

  const prsOut = gh(cwd, "pr", "list", "--state", "open", "--json", "number,headRefName,headRefOid,title");
  const prs = prsOut.ok ? JSON.parse(prsOut.out || "[]") : [];
  const previews = prs.map((pr) => {
    // Pelo SHA do head: nome de branch de fork pode coincidir com um branch daqui (ex.: main) ou ter # ? %.
    const st = vercelStatus(cwd, pr.headRefOid ?? encodeURIComponent(pr.headRefName));
    return { pr: pr.number, title: pr.title, ref: pr.headRefName, state: st?.state ?? "sem deploy", url: st ? previewUrl(cwd, pr.number) : null, inspect: st?.inspect ?? null };
  });

  const repoInfo = api(cwd, "repos/{owner}/{repo}");
  const apagaBranchNoMerge = typeof repoInfo?.delete_branch_on_merge === "boolean" ? repoInfo.delete_branch_on_merge : null;
  if (apagaBranchNoMerge === false) {
    notes.push("O GitHub não apaga o branch no merge: ligue Settings → General → Automatically delete head branches. Sem isso, a integração Neon não apaga os branches dos previews e, depois de alguns PRs, eles falham por limite de branches (veja docs/deploy.md).");
  }
  const connected = Boolean(prodStatus) || previews.some((p) => p.state !== "sem deploy");
  if (!connected) notes.push("Nenhum deploy da Vercel reportado no GitHub: importe o repo em vercel.com/new (veja docs/deploy.md). Commits anteriores à conexão não têm deploy.");
  return { ok: true, github: "ok", vercel: connected ? "conectada" : "não conectada", production, previews, buildMigrates, apagaBranchNoMerge, storage, notes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let result;
  try { result = deployStatus(parseArgs(process.argv.slice(2))); }
  catch (err) { result = { ok: false, error: `Falha inesperada: ${err.message}` }; }
  print(result, result.ok ? 0 : 1);
}
