// O Mr. Whiz roda cada etapa com um allowedTools curto e sem ninguém para aprovar nada. Lida, 2026-12-02 e
// 2026-12-04: o passo do /fsf:dev terminou "success" em segundos (21 turnos com 1 comando negado; 7 turnos), sem
// branch, sem PR e sem diário, e o motivo ficou escondido (show_full_output: false). Três provas aqui:
// 1. todo comando que as skills mandam rodar cabe no allowedTools do passo da etapa (sem Bash geral);
// 2. o dev (e a spec) que termina sem o PR deixa o job vermelho, e cada sessão vira um resumo no job;
// 3. o script desse resumo mostra os comandos negados e a última mensagem do modelo, sem segredos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replace(/\r\n/g, "\n");
const WF = read("templates/app/workflows/fsf-whiz.yml");

// ---------- allowedTools de cada passo do Claude ----------

// Chave: a skill do passo; o passo que só atende um pedido por comentário (prompt terminado em --pedido) vira
// "<skill>:pedido" (a spec tem os dois passos, com allowedTools diferentes).
function allowedPorEtapa(wf) {
  const out = {};
  for (const [, etapa, resto, args] of wf.matchAll(/prompt: "\/fsf:(\w+)([^\n]*)\n\s*claude_args: ([^\n]*)/g)) {
    const lista = /--allowedTools "([^"]*)"/.exec(args)?.[1] ?? "";
    out[/ --(?:pedido|\$\{\{ env\.MODO \}\})"$/.test(resto) ? `${etapa}:pedido` : etapa] = lista.split(",").map((s) => s.trim()).filter(Boolean);
  }
  return out;
}
const skillDa = (chave) => chave.split(":")[0];

// Regras do Claude Code: Bash(x:*) e Bash(x *) casam x e x seguido de argumentos; Bash(x) só x.
function cobre(regras, cmd) {
  return regras.some((r) => {
    const m = /^Bash\((.*)\)$/.exec(r);
    if (!m) return false;
    const corpo = m[1];
    const prefixo = corpo.endsWith(":*") ? corpo.slice(0, -2) : corpo.endsWith(" *") ? corpo.slice(0, -2) : null;
    return prefixo === null ? cmd === corpo : cmd === prefixo || cmd.startsWith(`${prefixo} `);
  });
}

const PROGRAMAS = /^(?:CI=1 )?(?:node|npm|npx|git|gh)\s/;

// Comandos que a skill manda rodar: linhas dos blocos de código sem linguagem (ou bash/sh) e spans inline.
function comandosDaSkill(md) {
  const cmds = new Set();
  for (const [, lang, bloco] of md.matchAll(/```(\w*)\n([\s\S]*?)```/g)) {
    if (lang && !["bash", "sh", "shell"].includes(lang)) continue;
    for (const l of bloco.split("\n")) if (PROGRAMAS.test(l.trim())) cmds.add(l.trim());
  }
  for (const [, c] of md.matchAll(/`([^`\n]+)`/g)) if (PROGRAMAS.test(c.trim())) cmds.add(c.trim());
  return [...cmds];
}

// No Mr. Whiz, ${CLAUDE_PLUGIN_ROOT} vira o caminho do plugin instalado pela claude-code-action.
const noWhiz = (cmd) => cmd.replaceAll("${CLAUDE_PLUGIN_ROOT}", "/home/runner/.claude/plugins/cache/fsf/fsf/0.0.0");

// Comandos que as skills citam e que o Mr. Whiz não libera de propósito, com o motivo.
const FORA_DO_WHIZ = {
  "npm ci": "o workflow roda o npm ci antes do Claude, sem o token; a skill só o usa quando falta node_modules",
  "CI=1 npm run test:e2e": "no Actions o CI já vem definido; a skill manda rodar npm run test:e2e sem o prefixo",
};

// Spans que citam um comando sem mandar rodar (proibição ou descrição de outra etapa).
const CITACOES = {
  "dev: git log": "proibição: ler o histórico não faz parte do dev",
  "dev: npm i": "proibição: pacote novo só com npm install --ignore-scripts --save-exact",
  "dev: npm add": "proibição, idem",
  "dev: npx <pacote>": "proibição, idem",
  "spec: npm run db:generate": "descreve o que o /fsf:dev roda; a spec não gera migração",
  "review: gh pr merge": "proibição: o merge é um passo de shell do workflow",
  "prototipo: npx shadcn add": "descreve o que o add faz; o comando que a skill manda rodar é o npx shadcn@<versão> add",
};
const citacao = (skill, cmd) => Boolean(CITACOES[`${skill}: ${cmd}`]);

test("todo comando que as skills mandam rodar cabe no allowedTools do passo da etapa no Mr. Whiz", () => {
  const porEtapa = allowedPorEtapa(WF);
  assert.deepEqual(Object.keys(porEtapa).sort(), ["dev", "prototipo:pedido", "review", "spec", "spec:pedido", "testes"]);
  const faltando = [];
  for (const etapa of Object.keys(porEtapa)) {
    for (const cmd of comandosDaSkill(read(`skills/${skillDa(etapa)}/SKILL.md`))) {
      if (FORA_DO_WHIZ[cmd] || citacao(skillDa(etapa), cmd)) continue;
      if (!cobre(porEtapa[etapa], noWhiz(cmd))) faltando.push(`${etapa}: ${cmd}`);
    }
  }
  assert.deepEqual(faltando, [], `comandos das skills negados no Mr. Whiz:\n${faltando.join("\n")}`);
});

test("o dev do Mr. Whiz instala pacote novo da spec e roda os testes de aceite antigos (a primeira story com login precisa)", () => {
  const dev = allowedPorEtapa(WF).dev;
  assert.ok(cobre(dev, "npm install --ignore-scripts --save-exact better-auth@1.4.2"));
  assert.ok(!cobre(dev, "npm install better-auth"), "npm install sem --ignore-scripts roda script de pacote com o token no ambiente");
  assert.ok(cobre(dev, "npx playwright install chromium"));
  assert.ok(cobre(dev, "npm run test:e2e"));
});

test("nenhum passo do Mr. Whiz abre Bash geral", () => {
  for (const [etapa, regras] of Object.entries(allowedPorEtapa(WF))) {
    for (const r of regras) {
      assert.doesNotMatch(r, /^Bash(\((\*|:\*)?\))?$/, `${etapa}: ${r}`);
      const prefixo = /^Bash\((.*?)(?::\*| \*)?\)$/.exec(r)?.[1];
      if (!prefixo) continue;
      // node:* é o padrão dos scripts da fábrica; qualquer outro programa precisa de subcomando.
      if (prefixo !== "node") assert.match(prefixo, /^\S+ \S+/, `${etapa}: ${r} libera um programa inteiro`);
      assert.doesNotMatch(prefixo, /^(npm (i|install|add)$|npm install(?! --ignore-scripts)|bash|sh|curl|wget|rm)\b/, `${etapa}: ${r}`);
    }
  }
});

test("dev e testes: os comandos que a skill manda rodar estão no allowed-tools dela (rodando à mão)", () => {
  for (const s of ["dev", "testes"]) {
    const md = read(`skills/${s}/SKILL.md`);
    const regras = (/^allowed-tools: (.*)$/m.exec(md)?.[1] ?? "").match(/Bash\([^)]*\)/g) ?? [];
    const faltando = comandosDaSkill(md).filter((c) => !citacao(s, c) && !cobre(regras, c));
    assert.deepEqual(faltando, [], `${s}: fora do allowed-tools: ${faltando.join(", ")}`);
  }
});

// ---------- passos do workflow ----------

function passos(wf) {
  const corpo = wf.slice(wf.indexOf("\n    steps:\n"));
  return corpo.split(/\n(?=      - )/).slice(1).map((t) => ({
    texto: t,
    name: /^      - name: (.*)$/m.exec(t)?.[1]?.trim() ?? null,
    id: /^        id: (\S+)$/m.exec(t)?.[1] ?? null,
    uses: /^      - uses: (\S+)|^        uses: (\S+)/m.exec(t)?.slice(1).find(Boolean) ?? null,
    if: /^        if: (.*)$/m.exec(t)?.[1] ?? "",
  }));
}

test("cada sessão do Claude tem id e um resumo logo depois, antes da próxima sessão (todas gravam o mesmo arquivo)", () => {
  const ps = passos(WF);
  const claude = ps.map((p, i) => [p, i]).filter(([p]) => p.uses?.startsWith("anthropics/claude-code-action"));
  assert.equal(claude.length, 6);
  for (const [p, i] of claude) {
    assert.ok(p.id, `${p.name}: sem id`);
    const proxima = claude.find(([, j]) => j > i)?.[1] ?? ps.length;
    const resumo = ps.slice(i + 1, proxima).find((q) => q.texto.includes(`steps.${p.id}.outputs.execution_file`) && q.texto.includes("fsf-sessao.mjs\" resumo"));
    assert.ok(resumo, `${p.name}: sem passo de resumo antes da próxima sessão`);
    assert.match(resumo.if, /always\(\)/, `${resumo.name}: o resumo precisa rodar também quando a sessão falha`);
  }
});

test("dev ou spec sem o PR: o job fica vermelho, com o motivo, e os testes e o review não rodam", () => {
  const ps = passos(WF);
  for (const [id, prefixo] of [["dev", "feat/${STORY}-"], ["spec", "${PREFIXO}"]]) {
    const i = ps.findIndex((p) => p.id === id);
    const check = ps.slice(i + 1).find((p) => p.texto.includes(`steps.${id}.outputs.execution_file`));
    assert.ok(check, `${id}: sem conferência do PR`);
    assert.ok(check.texto.includes(`startswith(\\"${prefixo}\\")`), `${id}: a conferência não procura o PR ${prefixo}*`);
    assert.match(check.texto, /fsf-sessao\.mjs" erro /, `${id}: sem o ::error:: com o motivo`);
    assert.match(check.texto, /if \[ -z "\$(pr|number)" \]; then[\s\S]*?exit 1\n\s*fi/, `${id}: sem PR, o passo não falha`);
    assert.match(check.if, /always\(\)/, `${id}: a conferência precisa rodar também quando a sessão falhou`);
  }
  // Os passos seguintes ao dev só rodam com sucesso (sem always()): a conferência vermelha os pula.
  for (const nome of ["Testes de aceite (/fsf:testes)", "Esperar o CI do PR"]) {
    assert.doesNotMatch(ps.find((p) => p.name === nome).if, /always\(\)/, nome);
  }
});

test("o diário sobe sempre e a sessão inteira nunca vira artifact", () => {
  const ps = passos(WF);
  const upload = ps.find((p) => p.uses?.startsWith("actions/upload-artifact"));
  assert.match(upload.if, /always\(\)/);
  assert.match(upload.texto, /path: \.fsf\/diario\/pendentes\//);
  assert.doesNotMatch(WF, /path:.*(execution|claude-execution-output)/);
});

// ---------- o script do resumo (fsf-sessao.mjs, embutido no workflow) ----------

function scriptDoResumo() {
  const m = /cat > "\$RUNNER_TEMP\/fsf-sessao\.mjs" <<'JS'\n([\s\S]*?)\n(\s*)JS\n/.exec(WF);
  assert.ok(m, "o workflow não grava o fsf-sessao.mjs");
  const indent = /^( *)/.exec(m[1])[1].length;
  return m[1].split("\n").map((l) => l.slice(indent)).join("\n") + "\n";
}

function rodar(args, { arquivos = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fsf-sessao-"));
  try {
    const script = join(dir, "fsf-sessao.mjs");
    writeFileSync(script, scriptDoResumo());
    for (const [nome, conteudo] of Object.entries(arquivos)) writeFileSync(join(dir, nome), conteudo);
    const resumo = join(dir, "resumo.md");
    writeFileSync(resumo, "");
    const stdout = execFileSync(process.execPath, [script, ...args.map((a) => (a in arquivos ? join(dir, a) : a))], {
      encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: resumo },
    });
    return { stdout, resumo: readFileSync(resumo, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// O formato do execution_file da claude-code-action: a lista de mensagens do SDK, com o "result" no fim.
const sessao = (result) => JSON.stringify([{ type: "system", subtype: "init" }, { type: "assistant", message: {} }, { type: "result", ...result }], null, 2);
const DEV_10 = sessao({
  subtype: "success", is_error: false, duration_ms: 42755, num_turns: 21, total_cost_usd: 0.2132174,
  permission_denials: [{ tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "npm install better-auth" } }],
  result: "Parei: a Técnica pede o Better Auth e `npm install better-auth` foi negado.\nToken ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 e postgres://lida:senha123@neon.tech/db no texto.",
});
const DEV_11 = sessao({
  subtype: "success", is_error: false, duration_ms: 15458, num_turns: 7, total_cost_usd: 0.15, permission_denials: [],
  result: "Parei: a #11 depende da #10, que ainda não foi implementada. Rode /fsf:dev 10 primeiro.",
});

test("resumo: turnos, custo, comando negado e a última mensagem do modelo, sem segredos", () => {
  const { stdout, resumo } = rodar(["resumo", "dev", "sessao.json"], { arquivos: { "sessao.json": DEV_10 } });
  assert.match(resumo, /### Sessão do \/fsf:dev/);
  assert.match(resumo, /\| 21 \| 43 s \| US\$ 0\.21 \| 1 \| não \|/);
  assert.match(resumo, /- `Bash: npm install better-auth`/);
  assert.match(resumo, /> Parei: a Técnica pede o Better Auth/);
  assert.doesNotMatch(resumo, /ghp_ABCDEF|senha123/);
  assert.match(resumo, /\[removido\]/);
  assert.match(stdout, /^::warning title=\/fsf%3Adev%3A comando negado::1 comando\(s\) fora do allowedTools: Bash: npm install better-auth$/m);
});

test("erro: uma anotação de uma linha com a mensagem, o motivo e os comandos negados", () => {
  const msg = "O /fsf:dev 10 terminou sem abrir o PR feat/10-*: os testes e o review não rodam.";
  const { stdout, resumo } = rodar(["erro", "dev", "sessao.json", msg], { arquivos: { "sessao.json": DEV_10 } });
  const linhas = stdout.trim().split("\n");
  assert.equal(linhas.length, 1, "o ::error:: precisa ser uma linha só");
  assert.match(linhas[0], /^::error title=\/fsf%3Adev sem PR::O \/fsf:dev 10 terminou sem abrir o PR feat\/10-\*/);
  assert.match(linhas[0], /Motivo dado pelo modelo: Parei: a Técnica pede o Better Auth/);
  assert.match(linhas[0], /Comandos negados: Bash: npm install better-auth/);
  assert.doesNotMatch(linhas[0], /ghp_ABCDEF|senha123/);
  assert.match(resumo, /\*\*❌ O \/fsf:dev 10 terminou sem abrir o PR/);
});

test("a parada da #11 (depende da #10) aparece no erro do job", () => {
  const { stdout } = rodar(["erro", "dev", "s.json", "O /fsf:dev 11 terminou sem abrir o PR feat/11-*."], { arquivos: { "s.json": DEV_11 } });
  assert.match(stdout, /Motivo dado pelo modelo: Parei: a #11 depende da #10, que ainda não foi implementada\. Rode \/fsf:dev 10 primeiro\./);
  assert.doesNotMatch(stdout, /Comandos negados/);
});

test("aceita a saída em stream-json (uma mensagem por linha) e escapa os comandos de workflow", () => {
  const jsonl = [{ type: "system" }, { type: "result", subtype: "error_max_turns", is_error: true, num_turns: 120, errors: ["100% dos turnos\nusados"], permission_denials: [] }]
    .map((m) => JSON.stringify(m)).join("\n");
  const { stdout, resumo } = rodar(["resumo", "testes", "s.jsonl"], { arquivos: { "s.jsonl": jsonl } });
  assert.match(resumo, /\| 120 \| — \| — \| 0 \| sim \(error_max_turns\) \|/);
  assert.match(stdout, /^::warning title=\/fsf%3Atestes terminou com erro::error_max_turns 100%25 dos turnos usados$/m);
});

test("sem execution_file (o passo caiu antes do Claude terminar): diz isso, sem quebrar", () => {
  const r1 = rodar(["resumo", "dev", ""]);
  assert.match(r1.resumo, /Sem registro da sessão/);
  const r2 = rodar(["erro", "dev", "/nao/existe.json", "O /fsf:dev 10 terminou sem abrir o PR feat/10-*."]);
  assert.match(r2.stdout, /Motivo dado pelo modelo: sem registro da sessão/);
});

// ---------- as skills dizem por que pararam ----------

test("dev e testes: parada com motivo explícito, diário também no Mr. Whiz, leitura por Read/Glob/Grep", () => {
  for (const s of ["dev", "testes"]) {
    const md = read(`skills/${s}/SKILL.md`);
    assert.match(md, /começa com `Parei: <motivo em uma frase>`/, `${s}: sem a regra do Parei`);
    assert.match(md, /fora do Mr\. Whiz\*\*: no Mr\. Whiz \(`rodandoNoWhiz: true`\) registre também essa parada, com `--resultado falhou`/, `${s}: diário da parada no Mr. Whiz`);
    assert.match(md, /No Mr\. Whiz \(`rodandoNoWhiz: true`\), não há a quem perguntar: pare com o `reason`/, `${s}: blocking no Mr. Whiz`);
    assert.match(md, /use (as ferramentas )?\*\*Read\*\*, \*\*Glob\*\* e \*\*Grep\*\*/, `${s}: leitura sem ls/cat`);
  }
  const dev = read("skills/dev/SKILL.md");
  assert.match(dev, /\*\*Story que depende de outra\*\*[\s\S]*?Rode \/fsf:dev <m> primeiro/);
  assert.match(dev, /```\nnpm install --ignore-scripts --save-exact <pacote>@<versão>\n```/);
});
