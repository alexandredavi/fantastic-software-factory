// Retro do Fuça (2026-12-18): 83 entradas do diário de um produto privado (conteúdo versionado, sem banco), rodado
// com o Mr. Whiz local. As provas do status.mjs estão em status.test.mjs ("Fuça: …"); aqui ficam as das skills e do
// setup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const entre = (md, de, ate) => {
  const i = md.indexOf(de);
  assert.ok(i >= 0, `falta: ${de}`);
  const f = md.indexOf(ate, i + de.length);
  return md.slice(i, f < 0 ? undefined : f);
};

// 4 entradas (dev #7, #8, #15 e o relato da #16): o passo 3 rodava o trace com a spec ainda em status: spec, e o
// trace só exige as regras de specs em dev/done ("nada exigido"). A checagem "nenhuma linha ✖ regra" passava vazia.
test("dev: troca a spec para status: dev antes do trace do passo 3", () => {
  const md = read("skills/dev/SKILL.md");
  const p3 = entre(md, "## 3. Verificar", "## 4.");
  const troca = p3.indexOf("troque `status: spec` por `status: dev`");
  assert.ok(troca >= 0, "o passo 3 manda trocar o status");
  assert.ok(troca < p3.indexOf("npm run trace"), "a troca vem antes do npm run trace");
  assert.match(p3, /nada exigido/, "diz por quê: com status spec o trace não confere as regras");
  const p4 = entre(md, "## 4.", "## 5.");
  assert.doesNotMatch(p4, /troque `status: spec` por `status: dev`/, "o passo 4 não repete a troca");
});

// 10 entradas do review: o link do review publicado (gh pr view --json reviews vem sem url; o gh api, que o traria,
// fica fora da etapa porque aprova e mergeia), o gh pr checks que sai
// com código 8 quando há check pendente, e caminhos com (app) que quebram o Bash sem aspas.
test("review: diz como obter o link do review, o que fazer com CI pendente e cita caminhos com (app)", () => {
  const md = read("skills/review/SKILL.md");
  assert.match(md, /o link que vai na resposta é o do PR/, "o link do review publicado: o do PR, sem procurar outro");
  assert.match(md, /código 8/);
  assert.match(md, /gh pr checks <PR> --watch/);
  assert.match(md, /git show "origin\/<padrão>:src\/app\/\(app\)\//);
  const tools = md.split(/\r?\n/).find((l) => l.startsWith("allowed-tools:")) ?? "";
  assert.ok(tools, "a skill tem allowed-tools");
  assert.doesNotMatch(tools, /gh api/, "o gh api continua fora (spec-check.test.mjs: nenhuma skill aprova nem mergeia)");
});

// CI do PR #43: com a nota das aspas na mesma frase, o eval review-consistencia leu a arquitetura
// com Grep, não com Read. A frase pede a ferramenta Read e a nota fica numa frase própria.
test("review: o item 8 manda ler docs/arquitetura.md inteiro com a ferramenta Read", () => {
  const md = read("skills/review/SKILL.md");
  assert.match(md, /O item 8 \(consistência\)[^\n]*leia `docs\/arquitetura\.md` inteiro com a ferramenta \*\*Read\*\*/);
});

test("revisor: o exemplo de git show do item 8 vai entre aspas", () => {
  const md = read("agents/reviewer.md");
  assert.doesNotMatch(md, /`git show origin\/<padrão>:<caminho>`/);
  assert.match(md, /`git show "origin\/<padrão>:<caminho>"`/);
});
