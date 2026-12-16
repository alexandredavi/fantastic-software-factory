// Mr. Whiz v11: pedido de mudança por comentário ("/whiz <o que mudar>") num PR da fábrica. Lida, 2026-12-07: os PRs
// do Mr. Whiz (lida#53) não tinham ninguém ouvindo comentários; só o Auto-fix do app desktop, com uma sessão aberta
// no computador. Provas aqui:
// 1. o filtro (o if do job e o script da pré-checagem): autor, bot, fork, PR fechado, prefixo do branch → etapa;
// 2. o texto do comentário nunca passa pelo shell (nenhum run: interpola o corpo; o script lê o arquivo do evento);
// 3. concorrência por PR, 👀 ao começar, resposta no fim (que nunca começa com /whiz), push no mesmo branch;
// 4. voltar a uma etapa aprovada ("Alterações depois da aprovação") segura o merge automático.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replace(/\r\n/g, "\n");
const WF = read("templates/app/workflows/fsf-whiz.yml");

function scriptDoJob() {
  const m = /cat > "\$RUNNER_TEMP\/fsf-sessao\.mjs" <<'JS'\n([\s\S]*?)\n(\s*)JS\n/.exec(WF);
  assert.ok(m, "o workflow não grava o fsf-sessao.mjs");
  const indent = /^( *)/.exec(m[1])[1].length;
  return m[1].split("\n").map((l) => l.slice(indent)).join("\n") + "\n";
}

// Roda o script do job com arquivos temporários. args: nomes de arquivo (chaves de `arquivos`) ou texto.
function rodar(args, arquivos = {}, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fsf-pedido-"));
  try {
    const script = join(dir, "fsf-sessao.mjs");
    writeFileSync(script, scriptDoJob());
    for (const [nome, conteudo] of Object.entries(arquivos)) writeFileSync(join(dir, nome), typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo));
    return execFileSync(process.execPath, [script, ...args.map((a) => (a in arquivos ? join(dir, a) : a))], {
      encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- eventos no formato do GitHub ----------

const comentario = (over = {}) => ({
  id: 9001, body: "/whiz o botão Salvar deveria dizer Guardar", author_association: "OWNER",
  html_url: "https://github.com/alexandredavi/lida/pull/53#issuecomment-9001", user: { login: "alexandredavi", type: "User" }, ...over,
});
const noPr = (c = {}, numero = 53) => ({ action: "created", issue: { number: numero, pull_request: { url: "…" } }, comment: comentario(c) });
const naLinha = (c = {}, numero = 53) => ({
  action: "created", pull_request: { number: numero },
  comment: comentario({ path: "src/app/(app)/time/page.tsx", line: 42, diff_hunk: "@@ -40,3 +40,4 @@\n+  <Button>Salvar</Button>", ...c }),
});
const pr = (over = {}) => ({ number: 53, state: "OPEN", headRefName: "feat/12-aceitar-convite", headRefOid: "a".repeat(40), isCrossRepository: false, ...over });
const decidir = (ev, p = pr()) => JSON.parse(rodar(["decidir", "ev.json", "pr.json"], { "ev.json": ev, "pr.json": p === null ? "null" : p }));

// ---------- 1. o filtro ----------

test("filtro: OWNER, MEMBER e COLLABORATOR são atendidos; os outros, ignorados sem resposta", () => {
  for (const a of ["OWNER", "MEMBER", "COLLABORATOR"]) assert.equal(decidir(noPr({ author_association: a })).acao, "atender", a);
  for (const a of ["CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "NONE", "MANNEQUIN", undefined]) {
    const d = decidir(noPr({ author_association: a }));
    assert.equal(d.acao, "ignorar", String(a));
    assert.match(d.motivo, /sem escrita/);
  }
});

test("filtro: bot nunca é atendido, nem com OWNER (a Vercel, o próprio Mr. Whiz pelo GITHUB_TOKEN)", () => {
  assert.equal(decidir(noPr({ user: { login: "vercel[bot]", type: "Bot" } })).acao, "ignorar");
  assert.equal(decidir(noPr({ user: { login: "github-actions[bot]", type: "User" } })).acao, "ignorar", "login [bot] mesmo sem type");
});

test("filtro: só comentário que começa com /whiz (seguido de espaço ou quebra de linha)", () => {
  assert.equal(decidir(noPr({ body: "/whiz troca o texto" })).acao, "atender");
  assert.equal(decidir(noPr({ body: "/Whiz\ntroca o texto" })).acao, "atender");
  for (const body of ["obrigado! /whiz troca o texto", " /whiz troca", "/whizz troca", "/whiz-review", "@claude troca", ""]) {
    assert.equal(decidir(noPr({ body })).acao, "ignorar", JSON.stringify(body));
  }
});

test("filtro: /whiz sem pedido recebe uma resposta dizendo o formato", () => {
  const d = decidir(noPr({ body: "/whiz   " }));
  assert.equal(d.acao, "responder");
  assert.match(d.motivo, /\/whiz <o que mudar>/);
});

test("filtro: comentário numa issue (não PR) é ignorado", () => {
  const ev = noPr();
  delete ev.issue.pull_request;
  assert.equal(decidir(ev).acao, "ignorar");
});

test("filtro: PR de fork, PR fechado e PR ilegível recebem resposta e não rodam", () => {
  const fork = decidir(noPr(), pr({ isCrossRepository: true }));
  assert.equal(fork.acao, "responder");
  assert.match(fork.motivo, /fork/);
  for (const state of ["CLOSED", "MERGED"]) {
    const d = decidir(noPr(), pr({ state }));
    assert.equal(d.acao, "responder", state);
    assert.match(d.motivo, /não está aberto/);
  }
  assert.equal(decidir(noPr(), null).acao, "responder");
  assert.equal(decidir(noPr(), pr({ number: 54 })).acao, "responder", "o PR lido tem de ser o do comentário");
});

test("filtro: o branch decide a etapa (design → protótipo, docs/spec → spec, feat → dev) e a story", () => {
  const casos = [
    ["design/12-aceitar-convite", "prototipo", 12],
    ["docs/spec-13-time", "spec", 13],
    ["feat/10-entrar", "dev", 10],
  ];
  for (const [branch, etapa, story] of casos) {
    const d = decidir(noPr(), pr({ headRefName: branch }));
    assert.equal(d.acao, "atender", branch);
    assert.equal(d.etapa, etapa, branch);
    assert.equal(d.story, story, branch);
    assert.equal(d.branch, branch);
    assert.equal(d.pr, 53);
    assert.equal(d.comentario, 9001);
    assert.equal(d.autor, "alexandredavi");
  }
  for (const branch of ["chore/whiz", "release-please--branches--main", "feat/sem-numero", "fix/12-x", "docs/12-spec", "design-12-x", "xfeat/12-a"]) {
    const d = decidir(noPr(), pr({ headRefName: branch }));
    assert.equal(d.acao, "responder", branch);
    assert.match(d.motivo, /só atendo PRs da fábrica/);
  }
});

test("filtro: comentário numa linha do diff (pull_request_review_comment) também vale, e é do tipo review", () => {
  const d = decidir(naLinha());
  assert.equal(d.acao, "atender");
  assert.equal(d.tipo, "review");
  assert.equal(decidir(noPr()).tipo, "issue");
  assert.equal(decidir(naLinha({ author_association: "CONTRIBUTOR" })).acao, "ignorar");
});

test("o if do job filtra antes de gastar um runner, com as mesmas regras", () => {
  const cond = /^  whiz:\n[\s\S]*?^    if: >-\n([\s\S]*?)\n    [a-z]/m.exec(WF)?.[1] ?? "";
  assert.match(cond, /github\.event_name == 'issue_comment' && github\.event\.issue\.pull_request/);
  assert.match(cond, /github\.event_name == 'pull_request_review_comment'/);
  assert.match(cond, /startsWith\(github\.event\.comment\.body, '\/whiz'\)/);
  assert.match(cond, /contains\(fromJSON\('\["OWNER","MEMBER","COLLABORATOR"\]'\), github\.event\.comment\.author_association\)/);
  assert.match(cond, /github\.event\.comment\.user\.type != 'Bot'/);
  // os disparos de antes continuam
  assert.match(cond, /github\.event_name == 'workflow_dispatch'/);
  assert.match(cond, /github\.event\.label\.name == 'ready-for-dev'/);
  assert.match(WF, /^  issue_comment:\n    types: \[created\]$/m);
  assert.match(WF, /^  pull_request_review_comment:\n    types: \[created\]$/m);
});

// ---------- 2. o texto do comentário fora do shell ----------

test("nenhum run: e nenhum env interpola o corpo do comentário; o script lê o arquivo do evento", () => {
  assert.doesNotMatch(WF.replace(/^\s*#.*$/gm, ""), /\$\{\{[^}]*comment\.body[^}]*\}\}/, "comment.body numa expressão vira texto no shell");
  // a única menção a comment.body fora de comentário é a do if do job (expressão, sem shell)
  const usos = WF.replace(/^\s*#.*$/gm, "").match(/comment\.body/g) ?? [];
  assert.equal(usos.length, 1);
  assert.match(WF, /node "\$RUNNER_TEMP\/fsf-sessao\.mjs" decidir "\$GITHUB_EVENT_PATH"/);
  assert.match(WF, /node "\$RUNNER_TEMP\/fsf-sessao\.mjs" pedido "\$GITHUB_EVENT_PATH" > \.fsf\/pedido\.md/);
  // o prompt do Claude não leva o pedido: a skill lê .fsf/pedido.md
  for (const [, prompt] of WF.matchAll(/prompt: "([^"]*)"/g)) assert.doesNotMatch(prompt, /comment|event\./, prompt);
});

test("pedido.md: o texto da pessoa vai citado, sem o /whiz, com o link do comentário e, numa linha do diff, o arquivo", () => {
  const md = rodar(["pedido", "ev.json"], { "ev.json": naLinha({ body: "/whiz troca para Guardar\n```\n$(rm -rf /)\n```" }) });
  assert.match(md, /^# Pedido de mudança no PR #53$/m);
  assert.match(md, /Pedido de @alexandredavi num comentário do PR: https:\/\/github\.com\/alexandredavi\/lida\/pull\/53#issuecomment-9001/);
  assert.match(md, /`src\/app\/\(app\)\/time\/page\.tsx`, linha 42/);
  assert.match(md, /^    \+  <Button>Salvar<\/Button>$/m, "o trecho do diff entra indentado, sem cerca");
  assert.match(md, /^> troca para Guardar$/m);
  assert.match(md, /^> ```$/m, "a cerca do pedido fica dentro da citação: não fecha nada");
  assert.doesNotMatch(md, /\/whiz/);
});

test("o pedido longo é cortado (o modelo não recebe um romance)", () => {
  const md = rodar(["pedido", "ev.json"], { "ev.json": noPr({ body: `/whiz ${"x".repeat(9000)}` }) });
  assert.ok(md.length < 7000, `${md.length}`);
  assert.match(md, /^> …$/m);
});

// ---------- 3. fila, 👀, resposta ----------

test("concorrência por PR no job (comentários que o if descarta não entram na fila)", () => {
  assert.doesNotMatch(WF.split("\njobs:")[0], /^concurrency:/m, "concorrência no workflow: todo comentário (Vercel) entraria na fila");
  const grupo = /^    concurrency:\n      group: (.*)\n      cancel-in-progress: false$/m.exec(WF)?.[1];
  assert.ok(grupo, "sem concorrência no job");
  assert.match(grupo, /format\('fsf-whiz-pr-\{0\}', github\.event\.issue\.number \|\| github\.event\.pull_request\.number\)/);
});

test("pré-checagem: 👀 só no pedido atendido; recusa responde no PR; STORY/ETAPA/MODO vão para o GITHUB_ENV", () => {
  const pre = /      - name: Pré-checagem\n([\s\S]*?)\n      - uses: actions\/checkout/.exec(WF)?.[1] ?? "";
  assert.match(pre, /gh api -X POST "\$reacao" -f content=eyes/);
  assert.ok(pre.indexOf("content=eyes") > pre.indexOf("atender) ;;"), "a reação vem depois da decisão");
  assert.match(pre, /recusa "\$RUNNER_TEMP\/decisao\.json"/);
  assert.match(pre, /issues\/comments\/\$comentario\/reactions/);
  assert.match(pre, /pulls\/comments\/\$comentario\/reactions/);
  assert.match(pre, /echo "MODO=pedido"; \} >> "\$GITHUB_ENV"/);
  assert.match(pre, /prototipo\) prefixo="design\/\$\{STORY\}-" ;;/);
  // o job não define STORY nem ETAPA no env (a pré-checagem define, e o GITHUB_ENV não sobrepõe o env do job)
  const envJob = /^    env:\n((?:      .*\n)+)/m.exec(WF)?.[1] ?? "";
  assert.doesNotMatch(envJob, /STORY|ETAPA|MODO/);
});

test("o checkout do pedido é o branch do PR, e o push volta para ele (sem PR novo)", () => {
  assert.match(WF, /uses: actions\/checkout@v5\n[\s\S]*?ref: \$\{\{ steps\.pre\.outputs\.branch \}\}/);
  assert.match(WF, /prompt: "\/fsf:dev \$\{\{ env\.STORY \}\}\$\{\{ env\.MODO == 'pedido' && ' --pedido' \|\| env\.MODO == 'achados' && ' --achados' \|\| '' \}\}"/);
  assert.match(WF, /prompt: "\/fsf:spec \$\{\{ env\.STORY \}\} --\$\{\{ env\.MODO \}\}"/);
  assert.match(WF, /prompt: "\/fsf:prototipo \$\{\{ env\.STORY \}\} --pedido"/);
  // feat/*: dev → testes → CI → review; sem commit novo, nada disso roda de novo
  assert.match(WF, /name: Testes de aceite[\s\S]*?if: [^\n]*\(env\.MODO == 'etapa' \|\| steps\.dev_pr\.outputs\.mudou == 'true'\)/);
  assert.match(WF, /name: Esperar o CI do PR[\s\S]*?if: [^\n]*\(env\.MODO == 'etapa' \|\| steps\.mudou\.outputs\.mudou == 'true'\)/);
  assert.match(WF, /name: PR da spec[\s\S]*?if: [^\n]*\(env\.MODO == 'etapa' \|\| steps\.mudou\.outputs\.mudou == 'true'\)/);
});

const decisao = { acao: "atender", tipo: "issue", comentario: 9001, autor: "alexandredavi", url: "https://github.com/x/y/pull/53#issuecomment-9001", pr: 53, etapa: "dev", story: 12, branch: "feat/12-a", sha: "a".repeat(40) };
const ENV_OK = { R_AJUSTE: "success", R_TESTES: "success", R_REVIEW: "success", R_MUDOU: "true", R_RECUO: "nao", R_MERGE: "", R_JOB: "success", R_RUN: "https://github.com/x/y/actions/runs/1" };

test("resposta: o que a skill escreveu, a tabela dos passos e o link da execução; nunca começa com /whiz", () => {
  const md = rodar(["resposta", "d.json", "r.md", ""], { "d.json": decisao, "r.md": "/whiz isso aqui não pode disparar de novo\n- Troquei o texto do botão para Guardar (`src/app/x.tsx`).\n- Fale com @fulano." }, ENV_OK);
  assert.match(md, /^\*\*Mr\. Whiz\*\* · pedido de @alexandredavi \(\[comentário\]\(https:\/\/github\.com\/x\/y\/pull\/53#issuecomment-9001\)\)/);
  assert.doesNotMatch(md, /^\/whiz/);
  assert.match(md, /Troquei o texto do botão para Guardar/);
  assert.match(md, /@​fulano/, "menção escrita pelo modelo não notifica ninguém");
  assert.match(md, /\| Ajuste \(`\/fsf:dev 12 --pedido`\) \| ✅ \|/);
  assert.match(md, /\| Testes de aceite \(`\/fsf:testes 12`\) \| ✅ \|/);
  assert.match(md, /\| Review \(`\/fsf:review`\) \| ✅ publicado neste PR \|/);
  assert.match(md, /\| Merge \| é seu \(o gate\) \|/);
  assert.match(md, /\[Execução no Actions\]\(https:\/\/github\.com\/x\/y\/actions\/runs\/1\)/);
  assert.doesNotMatch(md, /Este PR agora muda/);
});

test("resposta: sem o arquivo da skill, diz que não atendeu, com o motivo do modelo e os comandos negados, sem segredos", () => {
  const sessao = JSON.stringify([{ type: "result", is_error: false, result: "Parei: o pedido pede uma tabela nova e ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 vazou.", permission_denials: [{ tool_name: "Bash", tool_input: { command: "gh issue edit 12" } }] }]);
  const md = rodar(["resposta", "d.json", "nao-existe.md", "s.json"], { "d.json": decisao, "s.json": sessao }, { ...ENV_OK, R_MUDOU: "false", R_TESTES: "skipped", R_REVIEW: "skipped", R_JOB: "failure" });
  assert.match(md, /❌ \*\*Não consegui atender o pedido\.\*\* Motivo: Parei: o pedido pede uma tabela nova/);
  assert.doesNotMatch(md, /ghp_ABCDEF/);
  assert.match(md, /Comandos negados no Actions: `Bash: gh issue edit 12`/);
  assert.match(md, /\| Review \(`\/fsf:review`\) \| — \(o PR não mudou\) \|/);
  assert.match(md, /❌ Um passo desta execução terminou com erro/);
});

test("resposta: voltar a uma etapa aprovada é dito com todas as letras; spec e protótipo têm a tabela da etapa", () => {
  const recuo = rodar(["resposta", "d.json", "r.md", ""], { "d.json": decisao, "r.md": "Etapa revisitada: Técnica." }, { ...ENV_OK, R_RECUO: "sim", R_MERGE: "Não mergeado: o PR #53 muda o que já tinha sido aprovado" });
  assert.match(recuo, /⚠️ \*\*Este PR agora muda o que já tinha sido aprovado\*\*[\s\S]*O merge aprova também essa mudança\. O Mr\. Whiz não mergeia este PR: o merge é seu\./);
  assert.match(recuo, /\| Merge \| Não mergeado: o PR #53 muda/);
  const spec = rodar(["resposta", "d.json", "r.md", ""], { "d.json": { ...decisao, etapa: "spec" }, "r.md": "ok" }, ENV_OK);
  assert.match(spec, /\| Parecer \(`\/fsf:review`\) \|/);
  assert.doesNotMatch(spec, /Testes de aceite/);
  const prot = rodar(["resposta", "d.json", "r.md", ""], { "d.json": { ...decisao, etapa: "prototipo" }, "r.md": "ok" }, ENV_OK);
  assert.doesNotMatch(prot, /Testes de aceite|Review|Parecer/);
  assert.match(prot, /\| Ajuste \(`\/fsf:prototipo 12 --pedido`\) \| ✅ \|/);
});

test("recusa: começa com **Mr. Whiz** e diz o motivo", () => {
  const md = rodar(["recusa", "d.json"], { "d.json": { ...decisao, acao: "responder", motivo: "o PR #53 não está aberto." } });
  assert.match(md, /^\*\*Mr\. Whiz\*\* · pedido de @alexandredavi[^\n]*\n\nNão atendi este pedido: o PR #53 não está aberto\.\n$/);
});

test("a resposta sai sempre que o pedido foi aceito (mesmo com erro), pelo GITHUB_TOKEN, e na conversa da linha quando é o caso", () => {
  const passo = /      - name: Responder o pedido\n([\s\S]*?)\n      # Diário/.exec(WF)?.[1] ?? "";
  assert.match(passo, /if: always\(\) && steps\.pre\.outcome == 'success' && steps\.pre\.outputs\.skip != 'true' && env\.MODO == 'pedido'/);
  assert.match(passo, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(passo, /FSF_WHIZ_TOKEN/, "com o token da pessoa a resposta dispararia o workflow de novo");
  assert.match(passo, /pulls\/\$PR\/comments\/\$comentario\/replies/);
  assert.match(passo, /gh pr comment "\$PR" --repo "\$REPO" --body-file/);
  assert.ok(WF.indexOf("- name: Responder o pedido") > WF.indexOf("- name: Merge automático"), "a resposta conta o merge");
});

// ---------- 4. voltar a uma etapa aprovada ----------

const SPEC = (alteracoes = "") => `---\nissue: 12\nstatus: dev\n---\n\n# #12 — Aceitar convite\n\n## Produto\n\n#### AC-12.1 — Aceita\n\n## Técnica\n\n### Decisões e riscos\n\n- x\n${alteracoes}`;
const ALT1 = "\n### Alterações depois da aprovação\n\n- 2026-12-07, pedido de @alexandredavi no PR #53: campo apelido (Técnica, Design).\n";
const ALT2 = `${ALT1}- 2026-12-08, pedido de @alexandredavi no PR #60: AC-12.2 alterado (Produto).\n`;

test("recuo: sim quando o PR acrescenta a seção ou uma entrada nova nela; não quando ela já vinha aprovada", () => {
  const r = (antes, depois) => rodar(["recuo", "a.md", "b.md"], { "a.md": antes, "b.md": depois }).trim();
  assert.equal(r(SPEC(), SPEC()), "nao");
  assert.equal(r(SPEC(), SPEC(ALT1)), "sim");
  assert.equal(r(SPEC(ALT1), SPEC(ALT1)), "nao", "a seção que já estava na main foi aprovada antes");
  assert.equal(r(SPEC(ALT1), SPEC(ALT2)), "sim", "entrada nova numa seção que já existia");
  assert.equal(r("", SPEC(ALT1)), "sim", "spec que não existia na main");
  assert.equal(r(SPEC(), SPEC("\n## Alterações depois da aprovação\n\n- y\n")), "sim", "aceita o título de nível 2");
  assert.equal(r(SPEC(), SPEC("\n### Alterações depois da aprovação\n\n")), "nao", "seção vazia não é mudança");
});

test("merge automático: não roda num PR com alteração depois da aprovação, nem quando a conferência falhou", () => {
  const merge = /      - name: Merge automático[^\n]*\n([\s\S]*?)\n      - name: Responder o pedido/.exec(WF)?.[1] ?? "";
  assert.match(merge, /RECUO: \$\{\{ steps\.recuo\.outputs\.recuo \}\}/);
  assert.match(merge, /if \[ "\$RECUO" != "nao" \]; then resumo "Não mergeado: [^"]*"; exit 0; fi/);
  assert.ok(merge.indexOf('"$RECUO" != "nao"') < merge.indexOf("gh pr merge"));
  const recuo = /      - name: A spec mudou depois da aprovação\?\n([\s\S]*?)\n      - name:/.exec(WF)?.[1] ?? "";
  assert.match(recuo, /id: recuo/);
  assert.match(recuo, /env\.ETAPA == 'dev' \|\| env\.MODO == 'pedido'/, "roda também no dev de sempre: o merge automático depende dele");
  assert.match(recuo, /fsf-sessao\.mjs" recuo /);
  assert.doesNotMatch(recuo, /claude-code-action/);
  assert.ok(WF.indexOf("- name: A spec mudou depois da aprovação?") < WF.indexOf("- name: Merge automático"));
});

// ---------- as skills ----------

test("prototipo, spec e dev: --pedido manda ler instrucoes/pedido-no-pr.md", () => {
  for (const s of ["prototipo", "spec", "dev"]) {
    const md = read(`skills/${s}/SKILL.md`);
    assert.match(md, /`--pedido` em `\$ARGUMENTS`[\s\S]{0,300}\$\{CLAUDE_PLUGIN_ROOT\}\/instrucoes\/pedido-no-pr\.md/, s);
    assert.match(/^argument-hint: (.*)$/m.exec(md)?.[1] ?? "", /--pedido/, `${s}: argument-hint`);
  }
});

test("instrucoes/pedido-no-pr.md: as regras de voltar a uma etapa, dos ACs e da resposta", () => {
  const md = read("instrucoes/pedido-no-pr.md");
  assert.match(md, /\.fsf\/pedido\.md/);
  assert.match(md, /\.fsf\/resposta-pedido\.md/);
  assert.match(md, /### Alterações depois da aprovação/);
  assert.match(md, /nunca (renumere|reaproveite)/i);
  assert.match(md, /fsf-gates/, "a issue fica coerente no merge");
  assert.match(md, /Nunca mergeie/);
  assert.match(md, /não comece a resposta com `\/whiz`/i);
});

test("review: PR com alteração depois da aprovação é dito no topo, e mudança fora da lista é Bloqueia", () => {
  const md = read("skills/review/SKILL.md");
  assert.match(md, /Alterações depois da aprovação/);
  assert.match(md, /o merge deste PR aprova também/i);
  assert.match(md, /fora da lista[\s\S]{0,200}Bloqueia/);
});

// ---------- fsf-gates v2: a issue fica coerente com os ACs no merge ----------

const GATES = read("templates/app/workflows/fsf-gates.yml");

function criterios(antes, depois, issue, pr = "53") {
  const m = /cat > "\$RUNNER_TEMP\/fsf-criterios\.mjs" <<'JS'\n([\s\S]*?)\n(\s*)JS\n/.exec(GATES);
  assert.ok(m, "o fsf-gates não grava o fsf-criterios.mjs");
  const indent = /^( *)/.exec(m[1])[1].length;
  const dir = mkdtempSync(join(tmpdir(), "fsf-criterios-"));
  try {
    const script = join(dir, "c.mjs");
    writeFileSync(script, m[1].split("\n").map((l) => l.slice(indent)).join("\n") + "\n");
    for (const [n, t] of [["a.md", antes], ["d.md", depois], ["i.md", issue]]) writeFileSync(join(dir, n), t);
    return JSON.parse(execFileSync(process.execPath, [script, join(dir, "a.md"), join(dir, "d.md"), join(dir, "i.md"), pr], { encoding: "utf8" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const specCom = (acs, alteracoes = "") => `---\nissue: 12\nstatus: dev\n---\n\n## Produto\n\n### Critérios de aceite\n\n${acs.map(([id, t, g = "Dado x"]) => `#### ${id} — ${t}\n\n\`\`\`gherkin\n${g}\n\`\`\``).join("\n\n")}\n\n### Fora de escopo\n\n- nada\n\n## Técnica\n\n_x_\n${alteracoes}`;
// O corpo da story como o backlog.mjs escreve (renderStoryBody).
const ISSUE = "**Como** dona, **quero** convidar, **para** dividir.\n\n**Épico:** #3\n\n### Critérios de aceite\n\n- **AC-12.1** — Aceita o convite\n- **AC-12.2** — Convite expirado\n- **AC-12.3** — Convite usado\n\n📄 Spec com os cenários Gherkin: `docs/specs/12-aceitar-convite.md`\n";
const ACS = [["AC-12.1", "Aceita o convite"], ["AC-12.2", "Convite expirado"], ["AC-12.3", "Convite usado"]];
const ALT = "\n### Alterações depois da aprovação\n\n- 2026-12-07, pedido de @alexandredavi no PR #53: AC-12.2 alterado, AC-12.4 novo, AC-12.3 removido (Produto).\n";

test("fsf-gates: ACs mudados depois da aprovação viram a lista nova da issue e um comentário com o que mudou", () => {
  const depois = specCom([["AC-12.1", "Aceita o convite"], ["AC-12.2", "Convite expirado há 7 dias"], ["AC-12.4", "Convite de outro time"]], ALT);
  const r = criterios(specCom(ACS), depois, ISSUE);
  assert.equal(r.corpo, ISSUE.replace("- **AC-12.2** — Convite expirado\n- **AC-12.3** — Convite usado\n", "- **AC-12.2** — Convite expirado há 7 dias\n- **AC-12.4** — Convite de outro time\n"));
  assert.match(r.comentario, /mudaram com o merge do PR #53, depois da aprovação/);
  assert.match(r.comentario, /^- \*\*AC-12\.2\*\* — Convite expirado há 7 dias \(alterado\)$/m);
  assert.match(r.comentario, /^- \*\*AC-12\.4\*\* — Convite de outro time \(novo\)$/m);
  assert.match(r.comentario, /^- ~~AC-12\.3~~ — Convite usado \(removido\)$/m);
  assert.doesNotMatch(r.comentario, /AC-12\.1/);
  assert.match(r.comentario, /A lista de critérios desta issue foi atualizada/);
});

test("fsf-gates: só o cenário mudou (mesmo título): a lista não muda, mas a issue ganha o comentário", () => {
  const r = criterios(specCom(ACS), specCom([ACS[0], ["AC-12.2", "Convite expirado", "Dado um convite de 8 dias"], ACS[2]], ALT), ISSUE);
  assert.equal(r.corpo, ISSUE);
  assert.match(r.comentario, /^- \*\*AC-12\.2\*\* — Convite expirado \(alterado\)$/m);
});

test("fsf-gates: sem alteração depois da aprovação neste PR, ou só na Técnica, a issue fica como está", () => {
  assert.deepEqual(criterios(specCom(ACS), specCom([...ACS, ["AC-12.4", "Novo"]]), ISSUE), { corpo: null, comentario: null }, "AC novo sem registro: não é deste fluxo");
  assert.deepEqual(criterios(specCom(ACS, ALT), specCom(ACS, ALT), ISSUE), { corpo: null, comentario: null }, "seção já aprovada antes");
  assert.deepEqual(criterios(specCom(ACS), specCom(ACS, ALT), ISSUE), { corpo: null, comentario: null }, "mudou só Design/Técnica");
});

test("fsf-gates: issue sem a lista no formato do backlog → só o comentário, pedindo a atualização à mão", () => {
  const r = criterios(specCom(ACS), specCom([...ACS, ["AC-12.4", "Novo"]], ALT), "Issue escrita à mão, sem lista.\n");
  assert.equal(r.corpo, null);
  assert.match(r.comentario, /Não achei a lista "### Critérios de aceite"/);
});

test("fsf-gates: o passo roda no merge de qualquer PR da story, sem depender das labels, e só lê o repo", () => {
  assert.match(GATES, /^permissions:\n  contents: read\n/m);
  const passo = /      - name: Critérios de aceite da issue[^\n]*\n([\s\S]*)$/.exec(GATES)?.[1] ?? "";
  assert.match(passo, /if: always\(\)/);
  assert.match(passo, /\^\(design\/\|docs\/spec-\|feat\/\)\(\[0-9\]\+\)-/);
  assert.match(passo, /ref=\$SHA/, "a spec mergeada, não a do branch");
  assert.match(passo, /\.parents\[0\]\.sha/, "a spec de antes do merge");
  assert.doesNotMatch(passo, /\$\{\{[^}]*(body|title)[^}]*\}\}/, "nada de texto do PR no shell");
});
