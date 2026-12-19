import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSpec, checkSpecs, secaoVerificacao, SUBSECOES } from "./spec-check.mjs";

const FIX = fileURLToPath(new URL("./spec-check-fixtures/", import.meta.url));
const real = (n) => readFileSync(join(FIX, `timer-${n}.md`), "utf8");
// Mexe só na tabela do Plano de testes (a seção Design também tem linhas "| AC-10.n |").
const noPlano = (md, fn) => {
  const i = md.indexOf("### Plano de testes");
  assert.ok(i > 0);
  return md.slice(0, i) + fn(md.slice(i));
};
const semLinha = (ac) => (p) => p.replace(new RegExp(`^\\| ${ac.replace(".", "\\.")} \\|.*\\n`, "m"), "");
const falhas = (md) => checkSpec(md).checks.filter((c) => !c.ok).map((c) => c.id);
const trocar = (md, de, para) => {
  assert.ok(md.includes(de), `fixture não tem: ${de}`);
  return md.replace(de, () => para);
};

test("specs reais da story 10 (saídas do eval spec-timer) passam em tudo", () => {
  for (const n of [1, 2, 3]) {
    const r = checkSpec(real(n));
    assert.equal(r.issue, 10);
    assert.deepEqual(r.acs, ["AC-10.1", "AC-10.2", "AC-10.3", "AC-10.4"]);
    assert.deepEqual(falhas(real(n)), [], `timer-${n}`);
  }
});

test("cada item do checklist reprova sozinho quando falta", () => {
  const md = real(1);
  const casos = [
    ["status", trocar(md, "status: spec", "status: design")],
    ["design-aprovado", trocar(md, "### Rotas", "_Pendente._\n\n### Rotas")],
    ["tecnica-preenchida", trocar(md, "### Visão geral", "_Pendente._\n\n### Visão geral")],
    ["subsecoes", trocar(md, "### Estados reais", "### Estados")],
    ["plano-cobre-acs", noPlano(md, semLinha("AC-10.3"))],
    ["regras-apontam-ac", trocar(md, "lista vazia aciona o convite (AC-10.4)", "lista vazia aciona o convite")],
    ["regras-recebem-db", trocar(md, "`obterTimerAtivo(db)`", "`obterTimerAtivo(agora)`")],
    ["actions-com-erros", trocar(md, " · erros: \"Não há timer rodando.\"", "")],
    ["sem-ac-inexistente", trocar(md, "(AC-10.4)", "(AC-10.4, AC-10.9)")],
  ];
  for (const [id, mutada] of casos) assert.deepEqual(falhas(mutada), [id], id);
});

test("plano: linha do AC com coluna vazia reprova e diz qual AC", () => {
  const md = noPlano(real(1), (p) => p.replace(/^(\| AC-10\.2 \|[^|]*\|)[^|]*\|/m, "$1 |"));
  const c = checkSpec(md).checks.find((x) => x.id === "plano-cobre-acs");
  assert.equal(c.ok, false);
  assert.match(c.detalhe, /AC-10\.2 com coluna vazia/);
});

test("subseção com 'Não se aplica' sem motivo reprova; com motivo passa", () => {
  const sem = trocar(real(1), "### Troca dos mocks\n", "### Troca dos mocks\n\nNão se aplica.\n\n### Rascunho\n");
  assert.match(checkSpec(sem).checks.find((c) => c.id === "subsecoes").detalhe, /sem motivo/);
  const tracos = trocar(real(1), "### Decisões e riscos\n", "### Decisões e riscos\n\n—\n\n### Fim\n");
  assert.match(checkSpec(tracos).checks.find((c) => c.id === "subsecoes").detalhe, /"Decisões e riscos" vazia/, "só um traço conta como vazia");
});

test("story de conteúdo: 'Não se aplica: <motivo>' e regras ligadas ao código passam", () => {
  const md = `---\nissue: 20\nepic: 3\nslug: pagina-privacidade\nstatus: spec\n---\n\n# #20 — Página de privacidade\n\n## Produto\n\n### Critérios de aceite\n\n#### AC-20.1 — Vejo o que fica guardado\n\n\`\`\`gherkin\nCenário: x\n## não é cabeçalho dentro do bloco\n\`\`\`\n\n#### AC-20.2 — Volto para o timer\n\n## Design\n\n### Rotas\n- \`/privacidade\`\n\n## Técnica\n\n### Visão geral\nPágina estática.\n\n${SUBSECOES.slice(1).map((s) => {
    if (s === "Regras de negócio") return `### ${s}\n- O aviso diz que os registros ficam no servidor: \`src/lib/sessao.ts\` grava no banco (AC-20.1)\n- O link volta para \`/timer\` (AC-20.2)\n`;
    if (s === "Plano de testes") return `### ${s}\n| AC | Teste | Dado | Unidade |\n|---|---|---|---|\n| AC-20.1 | abre /privacidade | nenhum | Não se aplica |\n| AC-20.2 | toca em Voltar | nenhum | Não se aplica |\n`;
    if (s === "Contratos") return `### ${s}\n- **Leitura:** nenhuma; texto fixo\n`;
    return `### ${s}\nNão se aplica: página sem dados do usuário.\n`;
  }).join("\n")}`;
  assert.deepEqual(falhas(md), []);
});

test("CRLF e BOM (spec salva no Windows) não mudam o resultado", () => {
  const md = "﻿" + real(2).replace(/\n/g, "\r\n");
  assert.deepEqual(falhas(md), []);
});

test("checkSpecs: erros de uso e resultado por arquivo", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-spec-check-"));
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), real(1));
  writeFileSync(join(dir, "docs/specs/11-ruim.md"), real(1).replace("status: spec", "status: design"));
  assert.equal(checkSpecs([], { cwd: dir }).ok, false);
  assert.match(checkSpecs(["docs/specs/nao.md"], { cwd: dir }).error, /não encontrados/);
  const r = checkSpecs(["docs/specs/10-timer.md", "docs/specs/11-ruim.md"], { cwd: dir });
  assert.equal(r.ok, true);
  assert.equal(r.aprovadas, false);
  assert.deepEqual(r.specs.map((s) => s.ok), [true, false]);
  assert.ok(r.pedeJulgamento.length > 0);
});

test("seção do PR: itens conferidos, reprovados com motivo e o que fica para o julgamento", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-spec-check-"));
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), noPlano(real(1), semLinha("AC-10.3")));
  const secao = secaoVerificacao(checkSpecs(["docs/specs/10-timer.md"], { cwd: dir }));
  assert.match(secao, /### Verificação automática \(spec-check\)/);
  assert.match(secao, /❌ há itens reprovados/);
  assert.match(secao, /\| Todo AC tem uma linha completa no Plano de testes \| ❌ AC-10\.3 sem linha \|/);
  assert.match(secao, /Para o seu julgamento/);
  assert.match(secao, /contradiz nenhum critério de aceite/);
});

test("CLI imprime JSON e só sai com erro por uso errado", () => {
  const script = fileURLToPath(new URL("./spec-check.mjs", import.meta.url));
  const out = JSON.parse(execFileSync(process.execPath, [script, "timer-1.md", "--cwd", FIX], { encoding: "utf8" }));
  assert.equal(out.aprovadas, true);
  assert.throws(() => execFileSync(process.execPath, [script, "nao-existe.md", "--cwd", FIX], { stdio: "pipe" }));
});

test("skills: spec e review usam o spec-check, e nenhuma skill aprova ou mergeia sozinha", () => {
  const skill = (s) => readFileSync(fileURLToPath(new URL(`../skills/${s}/SKILL.md`, import.meta.url)), "utf8");
  const ferramentas = (s) => /^allowed-tools: (.*)$/m.exec(skill(s))[1];
  for (const s of ["spec", "review"]) {
    assert.match(ferramentas(s), /Bash\(node \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/spec-check\.mjs \*\)/, s);
  }
  const review = skill("review");
  assert.match(review, /stage=spec[\s\S]*Parecer no gate de spec/);
  assert.match(review, /## Parecer no gate de spec[\s\S]*A decisão de merge é sua/);
  for (const s of ["spec", "review", "dev", "testes", "whiz"]) {
    assert.doesNotMatch(ferramentas(s), /gh pr merge|--approve|gh api/, `${s} não pode mergear nem aprovar`);
  }
});

test("regras-recebem-db: função marcada (pura) passa com aviso; sem a marca continua reprovando", async () => {
  const pura = trocar(real(1), "`obterTimerAtivo(db)` em `src/lib/domain/timer.ts` —", "`normalizarDescricao(texto)` em `src/lib/domain/timer.ts` (pura) —");
  const c = checkSpec(pura).checks.find((x) => x.id === "regras-recebem-db");
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.match(c.aviso, /puras.*normalizarDescricao\(texto\)/, "o revisor vê quais funções foram declaradas puras");
  assert.deepEqual(falhas(pura), []);
  const semMarca = trocar(real(1), "`obterTimerAtivo(db)` em `src/lib/domain/timer.ts` —", "`normalizarDescricao(texto)` em `src/lib/domain/timer.ts` — função pura de texto,");
  assert.deepEqual(falhas(semMarca), ["regras-recebem-db"], "só a marca (pura) libera: texto solto na descrição não");
  const { parseRegras } = await import("../templates/app/fsf/traceability.mjs");
  assert.ok(parseRegras(pura).some((r) => r.funcao === "normalizarDescricao" && r.arquivo === "src/lib/domain/timer.ts"), "a marca não tira a regra da rastreabilidade");
});

test("o aviso das funções (pura) aparece como ⚠️ na seção do PR de spec", () => {
  const pura = trocar(real(1), "`obterTimerAtivo(db)` em `src/lib/domain/timer.ts` —", "`normalizarDescricao(texto)` em `src/lib/domain/timer.ts` (pura) —");
  const secao = secaoVerificacao({ specs: [{ path: "docs/specs/10-timer.md", ...checkSpec(pura) }], pedeJulgamento: [] });
  assert.match(secao, /\| ⚠️ declaradas puras[^|]*normalizarDescricao/);
});

test("retro 2026-12-19: AC de outra story na Técnica reprova dizendo como citar a outra story", () => {
  // Lida: a spec da #18 citou AC-19.1 e a da #19 citou AC-18.4 (as duas dividem a tela). Cada uma perdeu uma rodada.
  const r = checkSpec(trocar(real(1), "(AC-10.4)", "(AC-10.4, AC-11.2)"));
  const c = r.checks.find((x) => x.id === "sem-ac-inexistente");
  assert.equal(c.ok, false);
  assert.match(c.detalhe, /AC-11\.2 é da #11: cite a story \(#11\), sem o ID do AC/);
  const inventado = checkSpec(trocar(real(1), "(AC-10.4)", "(AC-10.4, AC-10.9)")).checks.find((x) => x.id === "sem-ac-inexistente");
  assert.match(inventado.detalhe, /AC-10\.9 não existe no Produto/);
});
