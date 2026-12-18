// Mr. Whiz v12: depois do review, trabalhar nos achados. Pedido da pessoa (Fuça, story #7): o review não pode ser o
// fim quando aponta Bloqueia ou Importante. No Actions, uma nova execução (achados=true, rodada=N) corrige no mesmo PR
// e revisa de novo, no máximo 2 vezes; no /fsf:whiz local, o mesmo critério, com subagentes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const WF = read("templates/app/workflows/fsf-whiz.yml");

function scriptDoJob() {
  const m = /cat > "\$RUNNER_TEMP\/fsf-sessao\.mjs" <<'JS'\n([\s\S]*?)\n(\s*)JS\n/.exec(WF);
  assert.ok(m, "o workflow não grava o fsf-sessao.mjs");
  const indent = /^( *)/.exec(m[1])[1].length;
  return m[1].split("\n").map((l) => l.slice(indent)).join("\n") + "\n";
}

function achados(texto, etapa) {
  const dir = mkdtempSync(join(tmpdir(), "fsf-achados-"));
  try {
    writeFileSync(join(dir, "s.mjs"), scriptDoJob());
    writeFileSync(join(dir, "r.md"), texto);
    return execFileSync(process.execPath, [join(dir, "s.mjs"), "achados", join(dir, "r.md"), etapa], { encoding: "utf8" }).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const passo = (nome) => {
  const i = WF.indexOf(`- name: ${nome}`);
  assert.ok(i >= 0, `falta o passo ${nome}`);
  const fim = WF.indexOf("\n      - ", i + 1);
  return WF.slice(i, fim < 0 ? undefined : fim);
};

const SHA = "a".repeat(40);
const REVIEW_LIMPO = `## Review da fábrica — #7 Motor\n\n| Checagem | Resultado |\n|---|---|\n| CI do PR | ✅ |\n\nSem achados.\n\n<!-- fsf:review sha=${SHA} bloqueia=nao -->\n`;

test("achados: Bloqueia ou Importante no review do PR de código pedem outra rodada; review limpo não", () => {
  assert.equal(achados(REVIEW_LIMPO, "dev"), "nao");
  assert.equal(achados(REVIEW_LIMPO.replace("bloqueia=nao", "bloqueia=sim"), "dev"), "sim");
  assert.equal(achados(REVIEW_LIMPO.replace("Sem achados.", "Issues dos achados Importantes: #31, #32"), "dev"), "sim");
  assert.equal(achados(REVIEW_LIMPO.replace("Sem achados.", "### A abrir como issue\n\n- x"), "dev"), "sim");
  assert.equal(achados("", "dev"), "nao");
});

test("achados: no parecer da spec só ❌ no checklist conta; ⚠️ e as decisões da pessoa não", () => {
  const parecer = (simbolo) => `## Parecer da fábrica — gate de spec #7\n\n| Item do checklist | Parecer | Evidência |\n|---|---|---|\n| ACs cobertos | ${simbolo} | §Técnica |\n\n### O que só você decide\n\n- arredondar? ❌ não decidido\n`;
  assert.equal(achados(parecer("❌"), "spec"), "sim");
  assert.equal(achados(parecer("⚠️"), "spec"), "nao");
  assert.equal(achados(parecer("✅"), "spec"), "nao");
});

test("workflow v12: entradas achados e rodada; a pré-checagem lê o review do PR para um arquivo, nunca para o shell", () => {
  assert.match(WF, /^# Mr\. Whiz da fábrica \(v1[3-9]\)/m, "v12 trouxe os achados; a v13, o run-name");
  assert.match(WF, /\n      achados:\n        description: [^\n]+\n        type: boolean/);
  assert.match(WF, /\n      rodada:\n/);
  const pre = passo("Pré-checagem");
  assert.match(pre, /if \[ "\$ACHADOS" = "true" \]/);
  assert.match(pre, /--json reviews --jq '[^']*fsf:review sha=\|Parecer da fábrica[^']*' > "\$RUNNER_TEMP\/achados\.md"/);
  assert.match(pre, /echo "MODO=achados" >> "\$GITHUB_ENV"/);
  assert.match(pre, /echo "branch=\$open"/, "o checkout é o branch do PR");
  assert.match(passo("Achados para o modelo"), /cp "\$RUNNER_TEMP\/achados\.md" \.fsf\/achados\.md/);
});

test("workflow v12: a rodada roda o dev ou a spec com --achados, e os testes e o CI só se o PR mudou", () => {
  assert.match(WF, /prompt: "\/fsf:dev \$\{\{ env\.STORY \}\}\$\{\{ env\.MODO == 'pedido' && ' --pedido' \|\| env\.MODO == 'achados' && ' --achados' \|\| '' \}\}"/);
  assert.match(passo("Ajuste da spec (/fsf:spec --pedido ou --achados)"), /env\.MODO != 'etapa'/);
  // A rodada é disparada pelo GITHUB_TOKEN (bot github-actions): sem allowed_bots, a claude-code-action recusa.
  for (const nome of ["Dev (/fsf:dev)", "Testes de aceite (/fsf:testes)", "Ajuste da spec (/fsf:spec --pedido ou --achados)", "Review (/fsf:review)"]) {
    assert.match(passo(nome), /allowed_bots: github-actions/, nome);
  }
  assert.match(passo("Spec técnica (/fsf:spec)"), /env\.MODO == 'etapa'/, "a spec nova não roda numa rodada de achados");
  assert.match(passo("O pedido mudou o PR?"), /env\.MODO != 'etapa'/);
});

test("workflow v12: depois do review (e do merge), outra rodada por workflow_dispatch, no máximo 2, nunca num pedido", () => {
  const p = passo("Achados do review (outra rodada?)");
  assert.ok(WF.indexOf("- name: Achados do review (outra rodada?)") > WF.indexOf("- name: Merge automático"), "vem depois do merge");
  assert.match(p, /steps\.review\.outcome == 'success'/);
  assert.match(p, /env\.MODO != 'pedido'/);
  assert.match(p, /vars\.FSF_WHIZ_ACHADOS != 'manual'/);
  assert.match(p, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(p, /FSF_WHIZ_TOKEN/);
  assert.match(p, /if \[ "\$estado" != "OPEN" \]/, "PR mergeado não ganha rodada");
  assert.match(p, /fsf-sessao\.mjs" achados /);
  assert.match(p, /if \[ "\$RODADA" -ge 2 \]/);
  assert.match(p, /gh workflow run fsf-whiz\.yml --ref "\$BASE" -f story="\$STORY" -f etapa="\$ETAPA" -f achados=true -f rodada="\$proxima"/);
});

test("dev e spec com --achados seguem instrucoes/achados-do-review.md; o modo local usa a mesma flag", () => {
  for (const s of ["dev", "spec"]) {
    const md = read(`skills/${s}/SKILL.md`);
    assert.match(md, /\*\*`--achados` em `\$ARGUMENTS`\*\*[^\n]*\$\{CLAUDE_PLUGIN_ROOT\}\/instrucoes\/achados-do-review\.md/, s);
    assert.match(/^argument-hint: (.*)$/m.exec(md)[1], /--achados/, s);
  }
  const inst = read("instrucoes/achados-do-review.md");
  assert.match(inst, /\.fsf\/achados\.md/);
  assert.match(inst, /Nunca abra outro PR/);
  assert.match(inst, /\*\*Nunca\*\* decida o que está em "O que só você decide"/);
  assert.match(inst, /\*\*Não mude o que já foi aprovado\*\*/);
  assert.match(inst, /mesmo comando do `gate\.mjs`/);
  const local = read("skills/whiz/SKILL.md");
  assert.match(local, /`fsf:dev`, args `<n> --achados`/);
  assert.match(local, /`fsf:spec`, args `<n> --achados`/);
  assert.match(local, /FSF_WHIZ_ACHADOS/);
});
