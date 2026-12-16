// Mr. Whiz local (/fsf:whiz local <n>): o mesmo ciclo do Actions orquestrado nesta máquina, cada etapa num subagente
// de contexto zerado. Pedido da pessoa (Fuça, story #7): dev, testes e review sempre juntos, também sem o Actions,
// e depois do review trabalhar nos achados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decidirMerge, encerrar, iniciar, lerEstado, marcarReview, recuo, whizLocal } from "./whiz-local.mjs";
import { collect } from "./status.mjs";
import { montarEntrada } from "./diario.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const pasta = () => mkdtempSync(join(tmpdir(), "fsf-whiz-local-"));
const T0 = new Date("2026-12-16T12:00:00Z");
const depois = (min) => new Date(T0.getTime() + min * 60_000);
const SEM_ACTIONS = {};

test("iniciar grava o estado; vale até o prazo e encerrar desliga", () => {
  const dir = pasta();
  const r = iniciar(dir, { story: 7, etapa: "dev", automerge: true, env: SEM_ACTIONS, agora: T0 });
  assert.equal(r.ok, true);
  assert.equal(whizLocal(dir, depois(30)).story, 7);
  assert.equal(whizLocal(dir, depois(7 * 60)), null, "arquivo esquecido não vale depois do prazo");
  encerrar(dir, { agora: depois(40) });
  assert.equal(whizLocal(dir, depois(41)), null);
  assert.equal(lerEstado(dir).ativo, false, "encerrar não apaga o arquivo (delete só com git rm)");
});

test("iniciar recusa no GitHub Actions, story inválida, etapa inválida e outra story em andamento", () => {
  const dir = pasta();
  assert.equal(iniciar(dir, { story: 7, etapa: "dev", env: { GITHUB_ACTIONS: "true" } }).ok, false);
  assert.equal(iniciar(dir, { story: "x", etapa: "dev", env: SEM_ACTIONS }).ok, false);
  assert.equal(iniciar(dir, { story: 7, etapa: "testes", env: SEM_ACTIONS }).ok, false);
  assert.equal(iniciar(dir, { story: 7, etapa: "dev", env: SEM_ACTIONS, agora: T0 }).ok, true);
  const outra = iniciar(dir, { story: 8, etapa: "dev", env: SEM_ACTIONS, agora: depois(5) });
  assert.equal(outra.ok, false);
  assert.match(outra.error, /#7/);
});

test("o merge automático nunca vale para a spec, mesmo pedido", () => {
  const dir = pasta();
  const r = iniciar(dir, { story: 7, etapa: "spec", automerge: true, env: SEM_ACTIONS, agora: T0 });
  assert.equal(r.automerge, false);
});

test("status: com o modo local ativo, rodandoNoWhiz é true e whizOnde é local (as etapas não perguntam)", () => {
  const antes = process.env.GITHUB_WORKFLOW;
  delete process.env.GITHUB_WORKFLOW;
  delete process.env.FSF_GH_FIXTURE;
  try {
    const dir = pasta();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, stdio: "ignore" });
    const fora = collect(dir);
    assert.equal(fora.rodandoNoWhiz, false);
    assert.equal(fora.whizOnde, null);
    iniciar(dir, { story: 7, etapa: "dev", env: SEM_ACTIONS });
    const dentro = collect(dir);
    assert.equal(dentro.rodandoNoWhiz, true);
    assert.equal(dentro.whizOnde, "local");
    assert.equal(dentro.whizLocal.story, 7);
    encerrar(dir);
    assert.equal(collect(dir).rodandoNoWhiz, false);
  } finally {
    if (antes !== undefined) process.env.GITHUB_WORKFLOW = antes;
  }
});

test("diário: a entrada diz que rodou no Mr. Whiz local", () => {
  const corpo = montarEntrada({ etapa: "dev", resultado: "ok", story: 7, produto: "repo privado", plugin: "0.13.0", onde: "whiz-local", relato: "x", san: (x) => x });
  assert.match(corpo, /onde=whiz-local/);
  assert.match(corpo, /Mr\. Whiz local/);
});

// ---------- merge automático: as mesmas travas do passo de merge do fsf-whiz.yml ----------

const SHA = "a".repeat(40);
const estadoDev = { ativo: true, story: 7, etapa: "dev", automerge: true, inicioReview: "2026-12-16T12:30:00.000Z" };
const review = (bloqueia, quando = "2026-12-16T12:40:00Z", sha = SHA) => ({ submittedAt: quando, body: `## Review\n\n<!-- fsf:review sha=${sha} bloqueia=${bloqueia} -->` });
const info = (extra = {}) => ({ state: "OPEN", isDraft: false, headRefOid: SHA, labels: [], reviews: [review("nao")], ...extra });
const caso = (over = {}) => decidirMerge({ estado: estadoDev, pr: 22, info: info(), ci: "completed/success", recuou: false, ...over });

test("merge: review deste ciclo sem bloqueio + CI verde → mergeia o commit revisado", () => {
  const d = caso();
  assert.equal(d.merge, true);
  assert.equal(d.sha, SHA);
});

test("merge: cada trava segura o merge", () => {
  assert.equal(caso({ estado: null }).merge, false);
  assert.match(caso({ estado: { ...estadoDev, etapa: "spec" } }).motivo, /spec nunca/);
  assert.match(caso({ estado: { ...estadoDev, automerge: false } }).motivo, /--automerge/);
  assert.equal(caso({ estado: { ...estadoDev, inicioReview: undefined } }).merge, false);
  assert.equal(caso({ info: info({ reviews: [review("sim")] }) }).merge, false, "review bloqueia");
  assert.equal(caso({ info: info({ reviews: [review("nao", "2026-12-16T12:10:00Z")] }) }).merge, false, "review de antes deste ciclo");
  assert.equal(caso({ info: info({ reviews: [review("nao", undefined, "b".repeat(40))] }) }).merge, false, "review de outro commit");
  assert.equal(caso({ ci: "completed/failure" }).merge, false);
  assert.equal(caso({ ci: "" }).merge, false);
  assert.equal(caso({ info: info({ labels: [{ name: "fsf:segurar" }] }) }).merge, false);
  assert.equal(caso({ info: info({ isDraft: true }) }).merge, false);
  assert.equal(caso({ info: info({ state: "MERGED" }) }).merge, false);
  assert.equal(caso({ recuou: true }).merge, false, "spec mudou depois da aprovação");
  assert.equal(caso({ recuou: null }).merge, false, "não deu para conferir a spec");
});

test("recuo: só conta entrada nova em Alterações depois da aprovação", () => {
  const base = "# Spec\n\n## Técnica\n\nx\n";
  const com = `${base}\n### Alterações depois da aprovação\n\n- AC-7.2 mudou\n`;
  assert.equal(recuo(base, base), false);
  assert.equal(recuo(base, com), true);
  assert.equal(recuo(com, com), false);
  assert.equal(recuo(com, `${com}- AC-7.3 novo\n`), true);
});

test("marcarReview exige o modo local ativo e grava o início do review", () => {
  const dir = pasta();
  assert.equal(marcarReview(dir, { agora: T0 }).ok, false);
  iniciar(dir, { story: 7, etapa: "dev", env: SEM_ACTIONS, agora: T0 });
  const r = marcarReview(dir, { agora: depois(20) });
  assert.equal(r.ok, true);
  assert.equal(lerEstado(dir).inicioReview, depois(20).toISOString());
});

// ---------- a skill ----------

test("whiz: a seção local orquestra spec e dev em subagentes, trabalha nos achados e não mergeia a spec", () => {
  const md = read("skills/whiz/SKILL.md");
  const local = md.slice(md.indexOf("## `local <número>"), md.indexOf("## `status`"));
  assert.ok(local.length > 0, "falta a seção local");
  assert.match(local, /subagente de contexto zerado/);
  assert.match(local, /whiz-local\.mjs iniciar --story <n> --etapa <dev\|spec>/);
  assert.match(local, /whiz-local\.mjs review/);
  assert.match(local, /whiz-local\.mjs encerrar/);
  assert.match(local, /whiz-local\.mjs merge --pr <pr>/);
  assert.match(local, /Nunca rode dois subagentes ao mesmo tempo/);
  assert.match(local, /gh pr checks <pr> --watch/);
  assert.match(local, /fsf:dev[\s\S]*fsf:testes[\s\S]*fsf:review/);
  assert.match(local, /\*\*Trabalhar nos achados\*\* \(até 2 rodadas\)[\s\S]*Bloqueia[\s\S]*Importante/);
  assert.match(local, /\*\*Trabalhar nos achados do parecer\*\*/);
  assert.match(local, /o merge do PR da spec é da pessoa/);
  assert.match(local, /Você nunca roda `gh pr merge`/);
  assert.match(local, /fsf-whiz\.yml --limit 5/, "confere se o Actions já está rodando");
  const tools = /^allowed-tools: (.*)$/m.exec(md)[1];
  for (const t of ["Agent", "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs *)", "PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs *)", "Bash(gh pr checks *)"]) {
    assert.ok(tools.includes(t), `allowed-tools sem ${t}`);
  }
});

test("review e auto-fix reconhecem o subagente do Mr. Whiz local", () => {
  assert.match(read("skills/review/SKILL.md"), /\*\*Mr\. Whiz local\*\* \(`whizOnde: "local"`[\s\S]*revise e publique neste mesmo turno/);
  assert.match(read("instrucoes/auto-fix.md"), /\*\*No Mr\. Whiz local\*\*[\s\S]*não tente/);
});
