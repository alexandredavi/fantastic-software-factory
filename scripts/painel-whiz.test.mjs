// Testes da P3 do painel (docs/painel.md, §5.1): o Mr. Whiz nesta máquina como sessão do painel, os subagentes
// legíveis e as execuções do Actions ligadas à story e resumidas. Nenhum teste chama o modelo nem o GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sessoes, acoesDaStory, eventosDaMensagem, planoDaSessao } from "./painel-sessoes.mjs";
import { criarServidor, descreverExecucao, lerDetalheDaExecucao, montarPainel, normalizarDetalhe } from "./painel.mjs";

const WF = readFileSync(join(import.meta.dirname, "..", "templates", "app", "workflows", "fsf-whiz.yml"), "utf8");
const PR = (number) => ({ number, url: `https://github.com/acme/ponto/pull/${number}` });
const story = (number, stage, extra = {}) => ({ number, title: `Story ${number}`, stage, epic: 1, pr: null, ...extra });
const status = (stories, extra = {}) => ({ github: "ok", whiz: true, defaultBranch: "main", epics: [{ number: 1, title: "[C1] Épico", state: "OPEN" }], artifacts: {}, stories, ...extra });
const run = (id, displayTitle, extra = {}) => ({ databaseId: id, status: "completed", conclusion: "success", event: "workflow_dispatch", displayTitle, createdAt: "2026-12-18T10:00:00Z", url: `https://github.com/acme/ponto/actions/runs/${id}`, ...extra });
const storiesDe = (painel) => painel.epicos.flatMap((e) => e.stories);
const esperar = async (cond, rotulo) => {
  for (let i = 0; i < 400; i++) {
    const v = cond();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`Esperei demais por: ${rotulo}`);
};

// --- Rodar o Mr. Whiz pelo painel ---

test("Mr. Whiz aqui: o painel oferece a sessão só quando o 'Rodar aqui' não duplica trabalho", () => {
  const p = montarPainel(status([story(1, "ready-for-dev"), story(2, "design-approved"), story(3, "in-review", { pr: PR(30) }), story(4, "in-review", { pr: PR(40), review: { bloqueia: false } }), story(5, "ready-for-dev")]), {
    disponivel: true,
    lista: [run(9, "Story #5 · dev", { status: "in_progress", conclusion: "" })],
  });
  const acoes = Object.fromEntries(storiesDe(p).map((s) => [s.numero, s.sessoes.filter((a) => a.acao === "whiz").map((a) => a.comando)]));
  assert.deepEqual(acoes, {
    1: ["/fsf:whiz local 1"],
    2: ["/fsf:whiz local 2"],
    3: ["/fsf:whiz local 3 review"],
    4: [],
    5: [],
  }, "review já liberado não se refaz; com a story rodando no Actions, nada");

  const ocupado = montarPainel(status([story(1, "ready-for-dev")], { whizLocal: { story: 7, etapa: "dev", ativo: true } }));
  assert.deepEqual(storiesDe(ocupado)[0].sessoes, [], "com o modo local ocupado por outra story, o whiz-local.mjs recusaria");
  assert.deepEqual(acoesDaStory({ numero: 8, stage: "ready-for-dev", acao: { aqui: "/fsf:whiz local 9" } }), [], "só o comando da própria story");
});

test("Mr. Whiz aqui: uma sessão por story e estágio, com o comando calculado pelo painel", () => {
  const p = montarPainel(status([story(1, "design-approved"), story(3, "in-review", { pr: PR(30) })]));
  const spec = planoDaSessao({ tipo: "story", story: 1, acao: "whiz" }, p);
  assert.deepEqual([spec.ok, spec.chave, spec.comando, spec.titulo], [true, "story:1:whiz:design-approved", "/fsf:whiz local 1", "#1 Story 1: Mr. Whiz nesta máquina"]);
  assert.equal(planoDaSessao({ tipo: "story", story: 3, acao: "whiz" }, p).comando, "/fsf:whiz local 3 review");
  const depois = montarPainel(status([story(1, "ready-for-dev")]));
  assert.equal(planoDaSessao({ tipo: "story", story: 1, acao: "whiz" }, depois).chave, "story:1:whiz:ready-for-dev", "o dev é outra execução que a spec");
  const nada = planoDaSessao({ tipo: "story", story: 1, acao: "whiz" }, montarPainel(status([story(1, "spec-review", { pr: PR(11) })])));
  assert.match(nada.erro, /não aceita "whiz"/, "PR da spec esperando o merge: o Mr. Whiz não roda");
});

test("subagentes: as mensagens com parent_tool_use_id viram eventos com o pai, sem o prompt repetido", () => {
  const ferramenta = eventosDaMensagem("assistant", { content: [{ type: "text", text: "Rodando os testes" }, { type: "tool_use", id: "s1", name: "Bash", input: { command: "npm test" } }] }, { pai: "a1" });
  assert.deepEqual(ferramenta.map((e) => [e.tipo, e.pai, e.id ?? null]), [["claude", "a1", null], ["ferramenta", "a1", "s1"]]);
  const usuario = eventosDaMensagem("user", { content: [{ type: "text", text: "Você é o Mr. Whiz local…" }, { type: "tool_result", tool_use_id: "s1", content: "ok" }] }, { pai: "a1" });
  assert.deepEqual(usuario.map((e) => [e.tipo, e.pai]), [["resultado", "a1"]]);
});

test("subagentes: ao vivo, a sessão do Mr. Whiz mostra cada subagente e o pedido de permissão diz que veio de um", async () => {
  const decisoes = [];
  const sdk = {
    query({ prompt, options }) {
      const sessao = options.sessionId;
      const g = (async function* () {
        yield { type: "system", subtype: "init", session_id: sessao };
        for await (const m of prompt) {
          const doClaude = (content, pai = null) => ({ type: "assistant", parent_tool_use_id: pai, session_id: sessao, message: { content } });
          const doUsuario = (content, pai = null) => ({ type: "user", parent_tool_use_id: pai, session_id: sessao, message: { content } });
          yield doClaude([{ type: "tool_use", id: "a1", name: "Agent", input: { description: "fsf:dev 12", prompt: "Você é o Mr. Whiz local…", subagent_type: "general-purpose" } }]);
          yield doUsuario([{ type: "text", text: "Você é o Mr. Whiz local…" }], "a1");
          yield doClaude([{ type: "tool_use", id: "s1", name: "Bash", input: { command: "npm test" } }], "a1");
          decisoes.push(await options.canUseTool("Bash", { command: "npm test" }, { signal: new AbortController().signal, agentID: "agente-1", toolUseID: "s1" }));
          yield doUsuario([{ type: "tool_result", tool_use_id: "s1", content: "12 passed" }], "a1");
          yield doClaude([{ type: "text", text: "RESULTADO: ok https://github.com/acme/ponto/pull/40" }], "a1");
          yield doUsuario([{ type: "tool_result", tool_use_id: "a1", content: [{ type: "text", text: "RESULTADO: ok" }] }]);
          yield doClaude([{ type: "text", text: `Feito: ${m.message.content}` }]);
          yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.5, session_id: sessao };
        }
      })();
      g.interrupt = async () => {};
      g.close = () => {};
      return g;
    },
  };
  const sessoes = new Sessoes({ cwd: mkdtempSync(join(tmpdir(), "fsf-whiz-")), carregarSdk: async () => sdk });
  const { id } = await sessoes.abrir({ ok: true, chave: "story:12:whiz:ready-for-dev", titulo: "#12 X: Mr. Whiz nesta máquina", comando: "/fsf:whiz local 12", alvo: { tipo: "story", story: 12, acao: "whiz" } });
  const pendente = await esperar(() => sessoes.lista()[0]?.pendente, "permissão");
  assert.deepEqual([pendente.ferramenta, pendente.subagente], ["Bash", true]);
  sessoes.responder(id, pendente.id, { permitir: true });
  await esperar(() => sessoes.lista()[0].estado === "sua-vez", "sua vez");
  const eventos = (await sessoes.eventos(id)).filter((e) => e.tipo !== "estado");
  assert.deepEqual(
    eventos.map((e) => [e.tipo, e.pai ?? null, e.id ?? null]),
    [["voce", null, null], ["ferramenta", null, "a1"], ["ferramenta", "a1", "s1"], ["permissao", null, null], ["decisao", null, null], ["resultado", "a1", "s1"], ["claude", "a1", null], ["resultado", null, "a1"], ["claude", null, null], ["fim", null, null]],
  );
  assert.equal(eventos[1].resumo, "fsf:dev 12");
  assert.equal(decisoes[0].behavior, "allow");
  sessoes.fecharTudo();
});

test("subagentes: na sessão retomada, cada subagente volta logo depois da chamada que o abriu", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "fsf-whiz-"));
  const id = "11111111-2222-3333-4444-555555555555";
  mkdirSync(join(cwd, ".fsf", "painel"), { recursive: true });
  writeFileSync(join(cwd, ".fsf", "painel", "sessoes.json"), JSON.stringify({ sessoes: { [id]: { chave: "story:5:whiz:ready-for-dev", titulo: "#5: Mr. Whiz nesta máquina", comando: "/fsf:whiz local 5", alvo: { tipo: "story", story: 5, acao: "whiz" }, ultimoEstado: "pausada" } } }));
  const pedidos = [];
  const sdk = {
    async getSessionMessages() {
      return [
        { type: "user", parent_tool_use_id: null, message: { content: "/fsf:whiz local 5" } },
        { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "a1", name: "Agent", input: { description: "fsf:dev 5" } }] } },
        { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "a1", content: "RESULTADO: ok" }] } },
        { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Próximo: testes" }] } },
      ];
    },
    async listSubagents(sessao, opcoes) {
      pedidos.push(["lista", sessao, opcoes.dir]);
      return ["agente-1", "agente-sem-pai"];
    },
    async getSubagentMessages(sessao, agente) {
      pedidos.push(["mensagens", agente]);
      if (agente === "agente-sem-pai") return [{ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "órfão" }] } }];
      return [
        { type: "user", parent_tool_use_id: "a1", message: { content: "Você é o Mr. Whiz local…" } },
        { type: "assistant", parent_tool_use_id: "a1", message: { content: [{ type: "tool_use", id: "s1", name: "Bash", input: { command: "npm test" } }] } },
        { type: "user", parent_tool_use_id: "a1", message: { content: [{ type: "tool_result", tool_use_id: "s1", content: "14 passed" }] } },
      ];
    },
  };
  const eventos = await new Sessoes({ cwd, carregarSdk: async () => sdk }).eventos(id);
  assert.deepEqual(
    eventos.map((e) => [e.seq, e.tipo, e.pai ?? null, e.id ?? null]),
    [[1, "voce", null, null], [2, "ferramenta", null, "a1"], [3, "ferramenta", "a1", "s1"], [4, "resultado", "a1", "s1"], [5, "resultado", null, "a1"], [6, "claude", null, null]],
  );
  assert.deepEqual(pedidos, [["lista", id, cwd], ["mensagens", "agente-1"], ["mensagens", "agente-sem-pai"]]);

  const semSubagentes = { getSessionMessages: sdk.getSessionMessages, listSubagents: async () => { throw new Error("formato novo"); }, getSubagentMessages: sdk.getSubagentMessages };
  assert.equal((await new Sessoes({ cwd, carregarSdk: async () => semSubagentes }).eventos(id)).length, 4, "sem os subagentes, a conversa principal vem igual");
});

// --- As execuções do Actions ---

test("workflow v13: cada execução tem o nome da story (ou do PR), sem título nem texto de comentário de fora", () => {
  assert.match(WF, /^# Mr\. Whiz da fábrica \(v13\)/m);
  const linha = /^run-name: >-\n {2}(\$\{\{.*\}\})\n/m.exec(WF);
  assert.ok(linha, "run-name no topo do workflow");
  const expr = linha[1];
  assert.match(expr, /format\('Story #\{0\} · \{1\}\{2\}', inputs\.story, inputs\.etapa/);
  assert.match(expr, /format\('Story #\{0\} · dev', github\.event\.issue\.number\)/);
  assert.match(expr, /format\('PR #\{0\} · comentário', github\.event\.issue\.number \|\| github\.event\.pull_request\.number\)/);
  assert.doesNotMatch(expr, /title|body|comment\.|head_ref|head\.ref/, "nada que uma pessoa de fora escreve entra no nome");
});

test("execuções: a story vem do nome da v13, do PR de um pedido ou, até a v12, do título da issue", () => {
  const stories = [story(4, "in-review", { pr: PR(27) }), story(5, "ready-for-dev"), { ...story(6, "done"), title: "Relatório" }];
  const d = (titulo, evento = "workflow_dispatch") => descreverExecucao({ titulo, evento }, stories);
  assert.deepEqual(d("Story #5 · dev"), { story: 5, etapa: "dev" });
  assert.deepEqual(d("Story #4 · dev · achados 2"), { story: 4, etapa: "dev · achados 2" });
  assert.deepEqual(d("Story #9 · spec · review"), { story: 9, etapa: "spec · review" });
  assert.deepEqual(d("PR #27 · comentário", "issue_comment"), { story: 4, etapa: "pedido /whiz no PR #27" });
  assert.deepEqual(d("PR #99 · comentário", "issue_comment"), { story: null, etapa: "pedido /whiz no PR #99" });
  assert.deepEqual(d("Relatório", "issues"), { story: 6, etapa: "dev" });
  assert.deepEqual(d("fsf-whiz"), { story: null, etapa: null });

  const p = montarPainel(status(stories), {
    disponivel: true,
    lista: [
      run(3, "PR #27 · comentário", { event: "issue_comment", conclusion: "skipped" }),
      run(2, "PR #27 · comentário", { event: "issue_comment" }),
      run(1, "Story #5 · dev", { event: "issues" }),
    ],
  });
  assert.deepEqual(p.execucoes.map((r) => [r.id, r.story, r.nome]), [[2, 4, "#4 Story 4 · pedido /whiz no PR #27"], [1, 5, "#5 Story 5 · dev"]], "a ignorada pelo filtro do job some");
  assert.deepEqual(storiesDe(p).find((s) => s.numero === 4).execucoes.map((r) => r.id), [2]);
});

const RUN_VIEW = {
  databaseId: 42,
  status: "completed",
  conclusion: "failure",
  displayTitle: "Story #5 · dev",
  url: "https://github.com/acme/ponto/actions/runs/42",
  jobs: [
    {
      databaseId: 777,
      name: "whiz",
      status: "completed",
      conclusion: "failure",
      startedAt: "2026-12-18T10:00:00Z",
      completedAt: "2026-12-18T10:20:00Z",
      url: "https://github.com/acme/ponto/actions/runs/42/job/777",
      steps: [
        { name: "Pré-checagem", status: "completed", conclusion: "success", number: 1 },
        { name: "Pedido de mudança", status: "completed", conclusion: "skipped", number: 2 },
        { name: "Dev (/fsf:dev)", status: "completed", conclusion: "failure", number: 3 },
      ],
    },
  ],
  anotacoes: [{ annotation_level: "failure", title: "dev", message: "O dev terminou sem o PR feat/5-*: falta o /fsf:deploy" }],
};

test("resumo de uma execução: jobs, só os passos que rodaram e as anotações; id só de dígitos", async () => {
  const x = normalizarDetalhe(RUN_VIEW, RUN_VIEW.anotacoes);
  assert.deepEqual([x.id, x.estado, x.titulo], [42, "falha", "Story #5 · dev"]);
  assert.deepEqual(x.jobs[0].passos, [{ nome: "Pré-checagem", estado: "sucesso" }, { nome: "Dev (/fsf:dev)", estado: "falha" }]);
  assert.deepEqual(x.anotacoes, [{ nivel: "failure", titulo: "dev", mensagem: "O dev terminou sem o PR feat/5-*: falta o /fsf:deploy" }]);
  assert.equal(normalizarDetalhe({ ...RUN_VIEW, jobs: [] }, [{ message: "x".repeat(5000) }]).anotacoes[0].mensagem.length, 4001);

  const dir = mkdtempSync(join(tmpdir(), "fsf-run-"));
  const fixture = join(dir, "view.json");
  writeFileSync(fixture, JSON.stringify({ 42: RUN_VIEW }));
  const env = { FSF_RUN_VIEW_FIXTURE: fixture };
  assert.equal((await lerDetalheDaExecucao(dir, "42", env)).execucao.jobs[0].nome, "whiz");
  assert.deepEqual(await lerDetalheDaExecucao(dir, "43", env), { ok: false, erro: "Execução desconhecida." });
  for (const id of ["42; rm -rf /", "--repo=x", "-1", "", "1".repeat(21)]) assert.deepEqual(await lerDetalheDaExecucao(dir, id, env), { ok: false, erro: "Execução inválida." }, id);
});

function pedir(porta, caminho) {
  return new Promise((ok, falha) => {
    request({ host: "127.0.0.1", port: porta, path: caminho, headers: { host: `127.0.0.1:${porta}` } }, (res) => {
      let corpo = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (corpo += d));
      res.on("end", () => ok({ codigo: res.statusCode, corpo: corpo ? JSON.parse(corpo) : null }));
    })
      .on("error", falha)
      .end();
  });
}

test("rota do resumo: só execuções que o painel listou; a que terminou fica guardada, a que roda é lida de novo", async () => {
  const p = montarPainel(status([story(5, "ready-for-dev")]), { disponivel: true, lista: [run(42, "Story #5 · dev"), run(43, "Story #5 · dev", { status: "in_progress", conclusion: "" })] });
  const lidas = [];
  const server = criarServidor({
    carregar: () => p,
    lerExecucao: async (id) => {
      lidas.push(id);
      return { ok: true, execucao: { ...normalizarDetalhe(RUN_VIEW), estado: id === "43" ? "rodando" : "falha" } };
    },
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const porta = server.address().port;
  try {
    const r = await pedir(porta, "/api/execucoes/42");
    assert.deepEqual([r.codigo, r.corpo.execucao.jobs[0].passos.length], [200, 2]);
    await pedir(porta, "/api/execucoes/42");
    await pedir(porta, "/api/execucoes/43");
    assert.deepEqual(lidas, ["42", "43"], "terminada: lida uma vez; rodando: guardada por 10 s");
    assert.equal((await pedir(porta, "/api/execucoes/44")).codigo, 404, "id que o painel não listou não chega ao gh");
    assert.equal((await pedir(porta, "/api/execucoes/abc")).codigo, 404);
    assert.deepEqual(lidas, ["42", "43"]);
  } finally {
    await new Promise((ok) => server.close(ok));
  }

  const semGh = criarServidor({ carregar: () => p });
  await new Promise((ok) => semGh.listen(0, "127.0.0.1", ok));
  try {
    assert.equal((await pedir(semGh.address().port, "/api/execucoes/42")).codigo, 404, "sem leitor, sem rota");
  } finally {
    await new Promise((ok) => semGh.close(ok));
  }
});

test("a interface mostra o resumo só como texto e aninha os subagentes", () => {
  const js = readFileSync(join(import.meta.dirname, "painel", "app.js"), "utf8");
  assert.match(js, /fetch\(`\/api\/execucoes\/\$\{id\}`/);
  assert.match(js, /querySelector\(":scope > ol\.sub"\)/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML/);
});
