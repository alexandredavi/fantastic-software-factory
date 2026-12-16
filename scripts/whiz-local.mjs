#!/usr/bin/env node
// Mr. Whiz local: o mesmo piloto automático do GitHub Actions, orquestrado pelo /fsf:whiz local <n> numa sessão do
// Claude Code nesta máquina. Cada etapa (spec, dev, testes, review) roda num subagente de contexto zerado; este
// script guarda o estado da execução e faz, sem modelo, o que no Actions é shell: o merge automático.
//
// node whiz-local.mjs iniciar --story <n> --etapa dev|spec [--automerge]
//   Grava .fsf/whiz-local.json. Enquanto ele vale (ativo e dentro do prazo), o status.mjs devolve
//   rodandoNoWhiz: true e whizOnde: "local": as etapas seguem sem perguntar nada à pessoa, como no Actions.
// node whiz-local.mjs review          → marca o início do review deste ciclo (o merge só aceita review daqui em diante)
// node whiz-local.mjs merge --pr <n>  → mergeia só com --automerge no iniciar, etapa dev, review deste ciclo com
//   bloqueia=nao para o commit atual, CI verde nesse commit, PR aberto, sem rascunho, sem fsf:segurar e sem
//   "Alterações depois da aprovação" novas na spec. Nunca na etapa spec: esse merge é o gate humano.
// node whiz-local.mjs encerrar        → desliga o modo local (o arquivo fica, com ativo: false)
// node whiz-local.mjs estado          → o estado atual
//
// Nunca roda dentro do GitHub Actions: lá o Mr. Whiz é o workflow fsf-whiz.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultBranch, gh, git, parseArgs, print } from "./lib.mjs";

export const ARQUIVO = join(".fsf", "whiz-local.json");
// Prazo de uma execução local: passado dele, o arquivo esquecido (sessão fechada no meio) não vale mais.
export const PRAZO_HORAS = 6;
const ETAPAS = ["dev", "spec"];
const ALTERACOES = /^#{2,4}[ \t]+Alterações depois da aprovação[ \t]*$/m;

const caminho = (cwd) => join(resolve(cwd), ARQUIVO);

export function lerEstado(cwd) {
  try {
    return JSON.parse(readFileSync(caminho(cwd), "utf8"));
  } catch {
    return null;
  }
}

function gravar(cwd, estado) {
  mkdirSync(join(resolve(cwd), ".fsf"), { recursive: true });
  writeFileSync(caminho(cwd), `${JSON.stringify(estado, null, 2)}\n`);
  return estado;
}

/** O modo local ativo (ligado e dentro do prazo), ou null. O status.mjs usa para saber que ninguém responde. */
export function whizLocal(cwd, agora = new Date()) {
  const e = lerEstado(cwd);
  if (!e || e.ativo !== true) return null;
  const ate = new Date(e.ate);
  if (Number.isNaN(ate.getTime()) || agora >= ate) return null;
  return e;
}

export function iniciar(cwd, { story, etapa, automerge = false, env = process.env, agora = new Date() } = {}) {
  if (env.GITHUB_ACTIONS === "true") return { ok: false, error: "No GitHub Actions o Mr. Whiz é o workflow fsf-whiz: o modo local só roda nesta máquina." };
  const n = Number(story);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, error: "--story aceita só o número da issue." };
  if (!ETAPAS.includes(etapa)) return { ok: false, error: `--etapa inválida: ${etapa}. Use dev ou spec.` };
  const atual = whizLocal(cwd, agora);
  if (atual && atual.story !== n) {
    return { ok: false, error: `O Mr. Whiz local já está rodando a story #${atual.story} (desde ${atual.inicio}). Espere terminar ou rode encerrar.` };
  }
  const estado = gravar(cwd, {
    ativo: true, story: n, etapa,
    // O merge automático nunca vale para a spec: o merge do PR da spec é o gate humano.
    automerge: etapa === "dev" && automerge === true,
    inicio: agora.toISOString(),
    ate: new Date(agora.getTime() + PRAZO_HORAS * 3600_000).toISOString(),
  });
  return { ok: true, arquivo: ARQUIVO, ...estado };
}

export function marcarReview(cwd, { agora = new Date() } = {}) {
  const e = whizLocal(cwd, agora);
  if (!e) return { ok: false, error: "O Mr. Whiz local não está ativo: rode iniciar antes." };
  gravar(cwd, { ...e, inicioReview: agora.toISOString() });
  return { ok: true, story: e.story, inicioReview: agora.toISOString() };
}

export function encerrar(cwd, { agora = new Date() } = {}) {
  const e = lerEstado(cwd);
  if (!e) return { ok: true, ativo: false, motivo: "nada a encerrar" };
  gravar(cwd, { ...e, ativo: false, fim: agora.toISOString() });
  return { ok: true, ativo: false, story: e.story };
}

// O conteúdo da seção "Alterações depois da aprovação" (até o próximo título de nível 2 ou 3), ou "".
// O mesmo critério do passo "A spec mudou depois da aprovação?" do fsf-whiz.yml.
export function secaoAlteracoes(spec) {
  const texto = String(spec ?? "").replace(/\r\n/g, "\n");
  const m = ALTERACOES.exec(texto);
  if (!m) return "";
  const resto = texto.slice(m.index + m[0].length);
  const fim = resto.search(/^#{2,3}[ \t]/m);
  return (fim < 0 ? resto : resto.slice(0, fim)).trim();
}
export const recuo = (antes, depois) => secaoAlteracoes(depois) !== "" && secaoAlteracoes(depois) !== secaoAlteracoes(antes);

/**
 * As mesmas travas do passo "Merge automático" do fsf-whiz.yml. Puro: recebe o que o gh devolveu.
 * info: gh pr view --json state,isDraft,headRefOid,labels,reviews · ci: "status/conclusion" do ci.yml no commit.
 */
export function decidirMerge({ estado, pr, info, ci, recuou }) {
  const nao = (motivo) => ({ merge: false, motivo });
  if (!estado) return nao("o Mr. Whiz local não está ativo.");
  if (estado.etapa !== "dev") return nao("o PR da spec nunca é mergeado pelo Mr. Whiz: o merge é seu (é o gate).");
  if (!estado.automerge) return nao("o merge automático não foi pedido (--automerge). O merge é seu.");
  if (!estado.inicioReview) return nao("o review deste ciclo não foi marcado: rode o review antes do merge.");
  if (recuou !== false) return nao(`o PR #${pr} muda o que já tinha sido aprovado (Alterações depois da aprovação, na spec) ou não deu para conferir. O merge é seu.`);
  if (!info) return nao(`não consegui ler o PR #${pr}.`);
  if (info.state !== "OPEN" || info.isDraft) return nao(`o PR #${pr} não está aberto e pronto (estado ${info.state}, rascunho ${info.isDraft}).`);
  if ((info.labels ?? []).some((l) => l.name === "fsf:segurar")) return nao(`o PR #${pr} tem a label fsf:segurar.`);
  const sha = String(info.headRefOid ?? "");
  const marca = `<!-- fsf:review sha=${sha} bloqueia=nao -->`;
  const liberado = (info.reviews ?? []).some((r) => String(r.submittedAt ?? "") >= estado.inicioReview && String(r.body ?? "").includes(marca));
  if (!sha || !liberado) return nao(`o review deste ciclo não liberou o commit ${sha.slice(0, 7)} (bloqueio, CI vermelho ou review ausente).`);
  if (ci !== "completed/success") return nao(`o CI do commit ${sha.slice(0, 7)} não está verde (${ci || "sem execução"}).`);
  return { merge: true, sha, motivo: `review sem bloqueio e CI verde no commit ${sha.slice(0, 7)}.` };
}

const jsonDe = (r) => {
  if (!r?.ok) return null;
  try { return JSON.parse(r.out); } catch { return null; }
};

// A spec da story mudou depois da aprovação neste PR? null quando não deu para conferir (conta como sim).
function conferirRecuo(cwd, story, branch) {
  const base = defaultBranch(cwd);
  if (!git(cwd, "fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`, `+refs/heads/${base}:refs/remotes/origin/${base}`).ok) return null;
  const arvore = git(cwd, "ls-tree", "-r", "--name-only", `origin/${branch}`, "--", "docs/specs");
  if (!arvore.ok) return null;
  const spec = arvore.out.split("\n").find((p) => new RegExp(`^docs/specs/${story}-[^/]*\\.md$`).test(p));
  if (!spec) return false;
  const depois = git(cwd, "show", `origin/${branch}:${spec}`);
  const antes = git(cwd, "show", `origin/${base}:${spec}`);
  return depois.ok ? recuo(antes.ok ? antes.out : "", depois.out) : null;
}

export function merge(cwd, { pr, agora = new Date() } = {}) {
  const n = Number(pr);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, error: "--pr aceita só o número do PR." };
  const estado = whizLocal(cwd, agora);
  const info = jsonDe(gh(cwd, "pr", "view", String(n), "--json", "state,isDraft,headRefOid,headRefName,labels,reviews"));
  const recuou = estado && info?.headRefName ? conferirRecuo(cwd, estado.story, info.headRefName) : null;
  const ciRun = info?.headRefOid ? jsonDe(gh(cwd, "run", "list", "--workflow", "ci.yml", "--commit", info.headRefOid, "--limit", "1", "--json", "status,conclusion")) : null;
  const ci = ciRun?.[0] ? `${ciRun[0].status}/${ciRun[0].conclusion}` : "";
  const d = decidirMerge({ estado, pr: n, info, ci, recuou });
  if (!d.merge) return { ok: true, mergeado: false, texto: `Não mergeado: ${d.motivo}` };
  const r = gh(cwd, "pr", "merge", String(n), "--squash", "--match-head-commit", d.sha);
  if (!r.ok) return { ok: false, mergeado: false, error: `gh pr merge falhou: ${(r.err || r.out).slice(0, 300)}` };
  return { ok: true, mergeado: true, texto: `PR #${n} mergeado (squash do commit ${d.sha.slice(0, 7)}): ${d.motivo}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const [cmd] = args._;
  const cwd = process.cwd();
  if (cmd === "iniciar") {
    const r = iniciar(cwd, { story: args.story, etapa: args.etapa, automerge: args.automerge === true });
    print(r, r.ok ? 0 : 1);
  } else if (cmd === "review") {
    const r = marcarReview(cwd);
    print(r, r.ok ? 0 : 1);
  } else if (cmd === "merge") {
    const r = merge(cwd, { pr: args.pr });
    print(r, r.ok ? 0 : 1);
  } else if (cmd === "encerrar") {
    print(encerrar(cwd));
  } else if (cmd === "estado") {
    const e = lerEstado(cwd);
    print({ ok: true, ...(e ?? {}), ativo: Boolean(whizLocal(cwd)), ...(existsSync(caminho(cwd)) ? {} : { motivo: "sem execução local" }) });
  } else {
    print({ ok: false, error: "uso: whiz-local.mjs iniciar --story <n> --etapa dev|spec [--automerge] | review | merge --pr <n> | encerrar | estado" }, 2);
  }
}
