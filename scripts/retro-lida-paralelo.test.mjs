// Retro 2026-12-19 (Lida, stories 18, 19 e 20 pelo Mr. Whiz): as provas dos scripts estão em status.test.mjs
// (esperaDaStory), migrate.test.mjs, gate.test.mjs (--comment-file e .git/config), spec-check.test.mjs, diario.test.mjs
// e workflows.test.mjs. Aqui ficam as das skills e das instruções que usam esses scripts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const DEV = read("skills/dev/SKILL.md");
const SPEC = read("skills/spec/SKILL.md");

test("dev: a story com espera para antes do passo 1, com o motivo do status e, no Mr. Whiz, como disparar de novo", () => {
  const pre = DEV.slice(DEV.indexOf("## 0. Pré-checagem"), DEV.indexOf("## 1. Preparar"));
  assert.match(pre, /`espera` em `stories\[\]`/);
  assert.match(pre, /Parei: <espera\.motivo>/);
  assert.match(pre, /dispare de novo com \/fsf:whiz <n>/);
  assert.match(pre, /--resultado falhou/);
});

test("spec: não redefine o que outra story cria (era a origem das duas migrações 0007) e cita a outra story pelo número", () => {
  assert.doesNotMatch(SPEC, /defina aqui o \*\*mínimo\*\* dessas tabelas/);
  assert.match(SPEC, /\*\*não redefina\*\* a tabela/);
  assert.match(SPEC, /Depende da #<m>, que cria/);
  assert.match(SPEC, /nunca os ACs dela/);
});

test("spec: estados/ e comum/ só se existirem (produto de antes do 0.14.0 não tem)", () => {
  assert.match(SPEC, /`src\/components\/estados\/` e `src\/components\/comum\/`, se existirem/);
});

test("dev: um arquivo de teste de unidade roda com npm run test -- <arquivo>, não com npx vitest", () => {
  assert.match(DEV, /`npm run test -- <arquivo>`/);
});

test("achados: a rodada comenta no PR o que corrigiu em cada achado, pelo --comment-file do gate", () => {
  const ach = read("instrucoes/achados-do-review.md");
  assert.match(ach, /\.fsf\/achados-corrigidos\.md/);
  assert.match(ach, /--comment-file \.fsf\/achados-corrigidos\.md/);
  assert.match(ach, /\| Achado \| O que mudou \| Arquivos \|/);
  assert.match(ach, /`## Achados corrigidos`/, "o título que o painel lê");
  assert.match(read("templates/app/workflows/fsf-whiz.yml"), /\.fsf\/ está no \.gitignore/, "o arquivo fica fora do commit");
});

test("pedido de resolver conflito: migração da main fica, a do PR sai, e o preview com a migração antiga é avisado", () => {
  const ped = read("instrucoes/pedido-no-pr.md");
  assert.match(ped, /nunca junte duas migrações nem edite `drizzle\/meta\/_journal\.json` à mão/);
  assert.match(ped, /branch do Neon do preview/);
  assert.match(ped, /\*\*toda\*\* a Técnica/);
});
