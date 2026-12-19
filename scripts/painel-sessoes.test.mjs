// Testes das sessões do painel (P2): o gerenciador, as rotas e o markdown, com um SDK falso. Nenhum teste chama o
// modelo: o falso imita o query() do Claude Agent SDK (mensagens init/assistant/user/result e o canUseTool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { carregarSdk, estadoDoMotor, pastaDoMotor, SDK_VERSAO } from "./painel-motor.mjs";
import { Consumo } from "./painel-consumo.mjs";
import {
  ARQUIVO_PREFERENCIAS,
  ARQUIVO_SESSOES,
  MODOS,
  Sessoes,
  custoDoTurno,
  encurtarCaminhos,
  etapaDaSessao,
  textoDoComando,
  relatorioDoSubagente,
  acaoDaFundacao,
  acoesDaStory,
  entradaDaFerramenta,
  eventosDaMensagem,
  pedidoEmMarkdown,
  planoDaSessao,
  resumoDaFerramenta,
} from "./painel-sessoes.mjs";
import { criarServidor } from "./painel.mjs";
import "./painel/markdown.js";
import "./painel/sessao.js";

const PR = (number) => ({ number, url: `https://github.com/acme/ponto/pull/${number}` });
const storyDoPainel = (numero, stage, extra = {}) => ({ numero, titulo: `Story ${numero}`, stage, pr: null, ...extra });
const painelCom = (stories, fundacao = []) => ({ versao: 2, epicos: [{ numero: 1, stories }], fundacao });
const produto = () => mkdtempSync(join(tmpdir(), "fsf-sessoes-"));

const PERGUNTA = "Qual tela primeiro?";
const SUGESTAO = [{ type: "addRules", rules: [{ toolName: "Bash" }], behavior: "allow", destination: "session" }];

// O roteiro padrão do falso: no /fsf:prototipo pede permissão para um Bash e depois faz uma pergunta; fora dele, ecoa.
async function* roteiroPadrao(texto, options, sessao, decisoes) {
  const doClaude = (content) => ({ type: "assistant", parent_tool_use_id: null, session_id: sessao, message: { role: "assistant", content } });
  if (!texto.startsWith("/fsf:prototipo")) {
    yield doClaude([{ type: "text", text: `eco: ${texto}` }]);
    return;
  }
  yield doClaude([
    { type: "text", text: "Vou ler o **status**." },
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "node scripts/status.mjs" } },
  ]);
  const sinal = new AbortController().signal;
  const r = await options.canUseTool("Bash", { command: "node scripts/status.mjs" }, { signal: sinal, suggestions: SUGESTAO, decisionReason: "Bash pede aprovação" });
  decisoes.push(r);
  const negado = r.behavior !== "allow";
  yield { type: "user", parent_tool_use_id: null, session_id: sessao, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", is_error: negado, content: negado ? r.message : [{ type: "text", text: "3 stories" }] }] } };
  if (negado) return;
  const perguntas = { questions: [{ question: PERGUNTA, header: "Tela", multiSelect: false, options: [{ label: "Login", description: "Entrada" }, { label: "Home" }] }] };
  const r2 = await options.canUseTool("AskUserQuestion", perguntas, { signal: sinal });
  decisoes.push(r2);
  yield doClaude([{ type: "text", text: `Começo por: ${r2.updatedInput?.answers?.[PERGUNTA]}` }]);
}

// custos: o total_cost_usd acumulado de cada resultado, em ordem (o último se repete). antesDoResultado: mensagens
// extras do SDK no fim de cada turno (um rate_limit_event, por exemplo).
function sdkFalso({ roteiro = roteiroPadrao, historico = {}, custos = [0.01], antesDoResultado = () => [] } = {}) {
  const consultas = [];
  const decisoes = [];
  const lidos = [];
  return {
    consultas,
    decisoes,
    lidos,
    query({ prompt, options }) {
      // Retomar devolve outro id, como o Claude Code faz ao continuar uma sessão.
      const sessao = options.sessionId ?? `${options.resume.slice(0, 30)}-retomada`;
      const consulta = { options, interrupcoes: 0, fechada: false, modos: [] };
      consultas.push(consulta);
      let turno = 0;
      const gen = (async function* () {
        yield { type: "system", subtype: "init", session_id: sessao };
        for await (const msg of prompt) {
          yield* roteiro(String(msg.message.content), options, sessao, decisoes);
          for (const extra of antesDoResultado(String(msg.message.content))) yield { session_id: sessao, ...extra };
          const custo = custos[Math.min(turno++, custos.length - 1)];
          yield { type: "result", subtype: "success", is_error: false, total_cost_usd: custo, session_id: sessao };
        }
      })();
      gen.interrupt = async () => {
        consulta.interrupcoes++;
      };
      gen.close = () => {
        consulta.fechada = true;
      };
      gen.setPermissionMode = async (modo) => {
        consulta.modos.push(modo);
      };
      return gen;
    },
    async getSessionMessages(id, opcoes) {
      lidos.push({ id, opcoes });
      return historico[id] ?? [];
    },
  };
}

async function esperar(condicao, rotulo = "condição") {
  for (let i = 0; i < 400; i++) {
    const v = condicao();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`Esperei demais por: ${rotulo}`);
}

const PLANO_PROTOTIPO = { ok: true, chave: "story:7:prototipo", titulo: "#7 Login: protótipo", comando: "/fsf:prototipo 7", alvo: { tipo: "story", story: 7, acao: "prototipo" } };
const sessaoNa = (sessoes, id) => sessoes.lista().find((x) => x.id === id);

// --- O que abre sessão ---

test("acoesDaStory: protótipo no backlog e no design-review; pedir mudança só com PR aberto no estágio de review", () => {
  assert.deepEqual(acoesDaStory(storyDoPainel(1, "backlog")).map((a) => a.comando), ["/fsf:prototipo 1"]);
  assert.deepEqual(acoesDaStory(storyDoPainel(2, "design-review", { pr: PR(20) })).map((a) => a.comando), ["/fsf:prototipo 2", "/fsf:prototipo 2 --pedido"]);
  assert.deepEqual(acoesDaStory(storyDoPainel(3, "spec-review", { pr: PR(30) })).map((a) => a.comando), ["/fsf:spec 3 --pedido"]);
  assert.deepEqual(acoesDaStory(storyDoPainel(4, "in-review", { pr: PR(40) })).map((a) => [a.comando, a.pr, a.precisaTexto]), [["/fsf:dev 4 --pedido", 40, true]]);
  assert.deepEqual(acoesDaStory(storyDoPainel(5, "in-review")), [], "sem PR não há o que pedir");
  for (const stage of ["ready-for-spec", "ready-for-dev", "in-progress", "testing", "done"]) assert.deepEqual(acoesDaStory(storyDoPainel(6, stage)), [], stage);
});

test("acaoDaFundacao: só as etapas de conversa que ainda não entraram no branch padrão", () => {
  assert.equal(acaoDaFundacao({ chave: "prd", nome: "PRD", estado: "falta" }).comando, "/fsf:prd");
  assert.equal(acaoDaFundacao({ chave: "app", nome: "App", estado: "pr" }).comando, "/fsf:setup");
  assert.equal(acaoDaFundacao({ chave: "prd", nome: "PRD", estado: "ok" }), null);
  assert.equal(acaoDaFundacao({ chave: "outra", nome: "Outra", estado: "falta" }), null);
});

test("planoDaSessao: o comando sai da lista fixa, conferido contra o painel atual", () => {
  const painel = painelCom([storyDoPainel(7, "backlog"), storyDoPainel(8, "in-review", { pr: PR(80) })], [{ chave: "discovery", nome: "Discovery", estado: "falta" }, { chave: "prd", nome: "PRD", estado: "ok" }]);
  const p = planoDaSessao({ tipo: "story", story: 7, acao: "prototipo" }, painel);
  assert.deepEqual([p.ok, p.chave, p.comando], [true, "story:7:prototipo", "/fsf:prototipo 7"]);

  const d = planoDaSessao({ tipo: "fundacao", chave: "discovery" }, painel, "app de ponto\npara obras");
  assert.deepEqual([d.ok, d.chave, d.comando], [true, "fundacao:discovery", "/fsf:discovery app de ponto para obras"]);

  const pedido = planoDaSessao({ tipo: "story", story: 8, acao: "pedido" }, painel, "  Troque o botão\u0007 de lugar  ");
  assert.equal(pedido.comando, "/fsf:dev 8 --pedido");
  assert.deepEqual(pedido.pedido, { pr: 80, texto: "Troque o botão de lugar" }, "sem caracteres de controle");
  assert.match(pedido.chave, /^story:8:pedido:\d+$/, "cada pedido é uma sessão nova");

  const recusas = [
    [{ tipo: "story", story: 99, acao: "prototipo" }, "", /não está no painel/],
    [{ tipo: "story", story: 8, acao: "prototipo" }, "", /não aceita "prototipo" no estágio in-review/],
    [{ tipo: "story", story: 7, acao: "pedido" }, "x", /não aceita "pedido"/],
    [{ tipo: "story", story: 8, acao: "pedido" }, "   ", /Escreva o que mudar/],
    [{ tipo: "story", story: "7", acao: "prototipo" }, "", /Alvo de sessão desconhecido/],
    [{ tipo: "fundacao", chave: "prd" }, "", /não abre sessão agora/],
    [{ tipo: "comando", comando: "rm -rf /" }, "", /Alvo de sessão desconhecido/],
    [null, "", /Alvo de sessão desconhecido/],
    [{ tipo: "story", story: 8, acao: "pedido" }, "x".repeat(6001), /longo demais/],
  ];
  for (const [alvo, texto, erro] of recusas) {
    const r = planoDaSessao(alvo, painel, texto);
    assert.equal(r.ok, false, JSON.stringify(alvo));
    assert.match(r.erro, erro);
  }
});

test("pedidoEmMarkdown: o texto da pessoa vai citado, no formato do pedido do Mr. Whiz", () => {
  assert.equal(pedidoEmMarkdown({ pr: 80, texto: "Troque o botão\n\n# não é título" }), "# Pedido de mudança no PR #80\n\nPedido feito pela pessoa no painel da fábrica, nesta máquina.\n\n> Troque o botão\n>\n> # não é título\n");
});

test("eventos: resumo e entrada da ferramenta cortados; resultado de ferramenta ligado à chamada", () => {
  assert.equal(resumoDaFerramenta("Bash", { command: "npm   test\n  -- --x" }), "npm test -- --x");
  assert.equal(resumoDaFerramenta("Edit", { file_path: "/a/b.mjs", old_string: "segredo" }), "/a/b.mjs");
  assert.equal(resumoDaFerramenta("Bash", { command: "x".repeat(400) }).length, 160);
  assert.equal(entradaDaFerramenta("Bash", { command: "ls -la" }), "ls -la");
  assert.match(entradaDaFerramenta("Write", { file_path: "a", content: "y".repeat(9000) }), /caracteres cortados\)$/);

  const assistente = eventosDaMensagem("assistant", { content: [{ type: "text", text: "oi" }, { type: "tool_use", id: "t9", name: "Read", input: { file_path: "PRD.md" } }, { type: "thinking", thinking: "x" }] });
  assert.deepEqual(assistente.map((e) => [e.tipo, e.id ?? null, e.resumo ?? e.texto]), [["claude", null, "oi"], ["ferramenta", "t9", "PRD.md"]]);
  const resultado = { content: [{ type: "tool_result", tool_use_id: "t9", is_error: true, content: [{ type: "text", text: "não existe" }, { type: "image" }] }, { type: "text", text: "texto da pessoa" }] };
  assert.deepEqual(eventosDaMensagem("user", resultado), [{ tipo: "resultado", id: "t9", erro: true, texto: "não existe\n[imagem]" }, { tipo: "voce", texto: "texto da pessoa" }]);
  assert.deepEqual(eventosDaMensagem("user", resultado, { textoDaPessoa: false }).map((e) => e.tipo), ["resultado"], "ao vivo, o texto da pessoa já virou evento ao enviar");
});

// --- O gerenciador ---

test("sessão: abre com o comando fixo, pede permissão e pergunta no painel e chega em 'sua vez'", async () => {
  const cwd = produto();
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk, pluginRoot: "/plugins/fsf" });
  const vistos = [];
  sessoes.assinarTudo((id, ev) => vistos.push([id, ev.tipo]));

  const aberta = await sessoes.abrir(PLANO_PROTOTIPO);
  assert.equal(aberta.nova, true);
  const { id } = aberta;

  const o = sdk.consultas[0].options;
  assert.deepEqual([o.cwd, o.sessionId, o.permissionMode, o.title], [cwd, id, "default", "#7 Login: protótipo"]);
  assert.deepEqual(o.plugins, [{ type: "local", path: "/plugins/fsf" }], "os /fsf:* rodam na versão do painel");
  assert.deepEqual(o.settingSources, ["user", "project", "local"]);
  assert.match(o.systemPrompt.append, /aberta pelo painel da fábrica/);
  assert.equal(o.forwardSubagentText, true, "o texto dos subagentes também chega");

  const vinculo = JSON.parse(readFileSync(join(cwd, ARQUIVO_SESSOES), "utf8")).sessoes[id];
  assert.deepEqual([vinculo.chave, vinculo.comando, vinculo.alvo.story], ["story:7:prototipo", "/fsf:prototipo 7", 7]);

  // Mesma story e etapa: devolve a sessão que já existe.
  assert.deepEqual(await sessoes.abrir(PLANO_PROTOTIPO), { ok: true, id, nova: false });
  assert.equal(sdk.consultas.length, 1);

  const permissao = await esperar(() => sessaoNa(sessoes, id)?.estado === "permissao" && sessaoNa(sessoes, id), "permissão");
  assert.deepEqual(
    { ...permissao.pendente, id: "?" },
    { id: "?", tipo: "permissao", ferramenta: "Bash", resumo: "node scripts/status.mjs", motivo: "Bash pede aprovação", podeSempre: true, perguntas: undefined, subagente: false },
  );
  assert.equal(sessoes.responder(id, "outro-pedido", { permitir: true }).ok, false, "pedido errado não resolve o atual");
  assert.equal(sessoes.responder(id, permissao.pendente.id, { permitir: true, sempre: true }).ok, true);
  assert.equal(sessoes.responder(id, permissao.pendente.id, { permitir: true }).ok, false, "o mesmo pedido não é respondido duas vezes");
  await esperar(() => sdk.decisoes[0], "decisão");
  assert.deepEqual(sdk.decisoes[0], { behavior: "allow", updatedInput: { command: "node scripts/status.mjs" }, updatedPermissions: SUGESTAO });

  const pergunta = await esperar(() => sessaoNa(sessoes, id)?.estado === "pergunta" && sessaoNa(sessoes, id), "pergunta");
  assert.deepEqual(pergunta.pendente.perguntas, [{ pergunta: PERGUNTA, titulo: "Tela", multipla: false, opcoes: [{ rotulo: "Login", descricao: "Entrada" }, { rotulo: "Home", descricao: "" }] }]);
  assert.match(sessoes.responder(id, pergunta.pendente.id, { respostas: { [PERGUNTA]: "x".repeat(2001) } }).erro, /longa demais/);
  assert.equal(sessoes.responder(id, pergunta.pendente.id, { respostas: { [PERGUNTA]: "Login" } }).ok, true);
  await esperar(() => sdk.decisoes[1], "resposta");
  assert.deepEqual(sdk.decisoes[1].updatedInput.answers, { [PERGUNTA]: "Login" });

  await esperar(() => sessaoNa(sessoes, id)?.estado === "sua-vez", "sua vez");
  const eventos = await sessoes.eventos(id);
  const tipos = eventos.map((e) => e.tipo).filter((t) => t !== "estado");
  assert.deepEqual(tipos, ["voce", "claude", "ferramenta", "permissao", "decisao", "resultado", "pergunta", "voce", "claude", "fim"]);
  assert.equal(eventos[0].seq, 1);
  assert.ok(eventos.every((e, i) => i === 0 || e.seq > eventos[i - 1].seq), "seq cresce");
  const ferramenta = eventos.find((e) => e.tipo === "ferramenta");
  assert.deepEqual([ferramenta.id, ferramenta.entrada], ["t1", "node scripts/status.mjs"]);
  assert.deepEqual(eventos.find((e) => e.tipo === "resultado"), { ...eventos.find((e) => e.tipo === "resultado"), id: "t1", erro: false, texto: "3 stories" });
  assert.match(eventos.find((e) => e.tipo === "decisao").texto, /Permitido: Bash \(sempre, nesta sessão\)/);
  assert.equal(eventos.findLast((e) => e.tipo === "claude").texto, "Começo por: Login");
  assert.ok(vistos.some(([i, t]) => i === id && t === "pergunta"), "quem assina tudo recebe os eventos");

  // Continuar na mesma sessão viva.
  assert.equal((await sessoes.enviar(id, "agora a home")).ok, true);
  await esperar(async () => false || (await sessoes.eventos(id)).some((e) => e.texto === "eco: agora a home"), "eco");
  assert.equal(sdk.consultas.length, 1);
  assert.equal((await sessoes.enviar(id, "   ")).ok, false);
  sessoes.fecharTudo();
});

test("sessão: negar vai com o motivo para o Claude; pergunta sem resposta vira sem preferência", async () => {
  const cwd = produto();
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk });
  const { id } = await sessoes.abrir(PLANO_PROTOTIPO);
  assert.equal(sdk.consultas[0].options.plugins, undefined, "sem pluginRoot, sem plugin extra");
  const p = await esperar(() => sessaoNa(sessoes, id)?.pendente, "permissão");
  sessoes.responder(id, p.id, { permitir: false, motivo: "não rode\u0000 scripts" });
  await esperar(() => sdk.decisoes[0], "decisão");
  assert.deepEqual(sdk.decisoes[0], { behavior: "deny", message: "A pessoa negou pelo painel: não rode scripts" });
  await esperar(() => sessaoNa(sessoes, id)?.estado === "sua-vez", "sua vez");
  const resultado = (await sessoes.eventos(id)).find((e) => e.tipo === "resultado");
  assert.equal(resultado.erro, true);
  sessoes.fecharTudo();

  // Pergunta respondida em branco.
  const sdk2 = sdkFalso();
  const s2 = new Sessoes({ cwd: produto(), carregarSdk: async () => sdk2 });
  const { id: id2 } = await s2.abrir(PLANO_PROTOTIPO);
  const p1 = await esperar(() => sessaoNa(s2, id2)?.pendente, "permissão");
  s2.responder(id2, p1.id, { permitir: true });
  await esperar(() => sdk2.decisoes[0], "decisão");
  assert.equal(sdk2.decisoes[0].updatedPermissions, undefined, "sem 'sempre', sem regra nova");
  const p2 = await esperar(() => sessaoNa(s2, id2)?.pendente?.tipo === "pergunta" && sessaoNa(s2, id2).pendente, "pergunta");
  s2.responder(id2, p2.id, {});
  await esperar(() => sdk2.decisoes[1], "resposta");
  assert.deepEqual(sdk2.decisoes[1].updatedInput.answers, { [PERGUNTA]: "[Sem preferência]" });
  s2.fecharTudo();
});

test("sessão: interromper nega o pedido pendente com interrupt e volta a vez para a pessoa", async () => {
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd: produto(), carregarSdk: async () => sdk });
  const { id } = await sessoes.abrir(PLANO_PROTOTIPO);
  await esperar(() => sessaoNa(sessoes, id)?.pendente, "permissão");
  assert.equal((await sessoes.interromper(id)).ok, true);
  assert.deepEqual(sdk.decisoes[0], { behavior: "deny", message: "A pessoa interrompeu pelo painel.", interrupt: true });
  assert.equal(sdk.consultas[0].interrupcoes, 1);
  assert.equal(sessaoNa(sessoes, id).estado, "sua-vez");
  sessoes.fecharTudo();
});

test("sessão: parada é retomada com resume, guarda o id novo do Claude Code e mostra o histórico", async () => {
  const cwd = produto();
  const roteiro = async function* (texto, options, sessao) {
    yield { type: "assistant", parent_tool_use_id: null, session_id: sessao, message: { content: [{ type: "text", text: `eco: ${texto}` }] } };
  };
  const historico = {};
  const sdk = sdkFalso({ roteiro, historico });
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk });
  const { id } = await sessoes.abrir({ ...PLANO_PROTOTIPO, chave: "fundacao:prd", comando: "/fsf:prd", alvo: { tipo: "fundacao", chave: "prd" } });
  await esperar(() => sessaoNa(sessoes, id)?.estado === "sua-vez", "sua vez");
  sessoes.encerrar(id);
  await esperar(() => sessaoNa(sessoes, id)?.estado === "pausada", "pausada");
  assert.equal(sdk.consultas[0].fechada, true);

  // O painel reiniciou: outro gerenciador lê o mesmo sessoes.json.
  const depois = new Sessoes({ cwd, carregarSdk: async () => sdk });
  assert.deepEqual(depois.lista().map((x) => [x.id, x.estado, x.viva]), [[id, "pausada", false]]);
  historico[id] = [
    { type: "user", parent_tool_use_id: null, message: { role: "user", content: "/fsf:prd" } },
    { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "PRD pronto" }] } },
    { type: "assistant", parent_tool_use_id: "sub", message: { content: [{ type: "text", text: "de um subagente" }] } },
  ];
  const lidos = await depois.eventos(id);
  assert.deepEqual(lidos.map((e) => [e.seq, e.tipo, e.texto, e.historico]), [[1, "voce", "/fsf:prd", true], [2, "claude", "PRD pronto", true]]);
  assert.deepEqual(sdk.lidos.at(-1), { id, opcoes: { dir: cwd } });

  assert.equal((await depois.enviar(id, "e o backlog?")).ok, true);
  assert.equal(sdk.consultas[1].options.resume, id);
  const retomada = await depois.eventos(id);
  assert.deepEqual(retomada.slice(0, 3).map((e) => [e.seq, e.tipo, e.texto]), [[1, "voce", "/fsf:prd"], [2, "claude", "PRD pronto"], [3, "voce", "e o backlog?"]], "a conversa anterior fica na frente e a numeração continua");
  assert.equal(sdk.consultas[1].options.sessionId, undefined);
  const novo = `${id.slice(0, 30)}-retomada`;
  await esperar(() => JSON.parse(readFileSync(join(cwd, ARQUIVO_SESSOES), "utf8")).sessoes[id].idDoSdk === novo, "id novo gravado");
  await esperar(() => depois.lista()[0].estado === "sua-vez", "sua vez");

  depois.encerrar(id);
  await esperar(() => depois.lista()[0].estado === "pausada", "pausada de novo");
  assert.ok((await depois.eventos(id)).some((e) => e.texto === "eco: e o backlog?"), "a que terminou guarda os eventos enquanto o painel roda");
  await new Sessoes({ cwd, carregarSdk: async () => sdk }).eventos(id);
  assert.equal(sdk.lidos.at(-1).id, novo, "depois de reiniciar, o histórico vem do id mais novo");
  await depois.enviar(id, "de novo");
  assert.equal(sdk.consultas[2].options.resume, novo, "o próximo resume usa o id mais novo");
  depois.fecharTudo();
  assert.equal((await depois.enviar("00000000-0000-0000-0000-000000000000", "oi")).ok, false);
});

test("sessão: pedido de mudança grava .fsf/pedido.md antes de rodar a etapa com --pedido", async () => {
  const cwd = produto();
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk });
  const plano = planoDaSessao({ tipo: "story", story: 8, acao: "pedido" }, painelCom([storyDoPainel(8, "in-review", { pr: PR(80) })]), "Troque o botão");
  await sessoes.abrir(plano);
  assert.equal(readFileSync(join(cwd, ".fsf", "pedido.md"), "utf8"), pedidoEmMarkdown({ pr: 80, texto: "Troque o botão" }));
  const primeiro = await esperar(() => sdk.consultas[0] && sessoes.lista()[0], "sessão");
  assert.equal(primeiro.comando, "/fsf:dev 8 --pedido");
  sessoes.fecharTudo();
});

test("sessão: SDK que falha vira estado de erro com a mensagem, sem derrubar o painel", async () => {
  const sdk = {
    query: () =>
      (async function* () {
        yield { type: "system", subtype: "init", session_id: "x" };
        throw new Error("Claude Code process exited with code 1");
      })(),
  };
  const sessoes = new Sessoes({ cwd: produto(), carregarSdk: async () => sdk });
  const { id } = await sessoes.abrir(PLANO_PROTOTIPO);
  await esperar(() => sessaoNa(sessoes, id)?.estado === "erro", "erro");
  const eventos = await sessoes.eventos(id);
  assert.match(eventos.find((e) => e.tipo === "erro")?.texto ?? "", /exited with code 1/, "o erro fica para a página depois que a sessão sai da memória");
  assert.equal(sessaoNa(sessoes, id).viva, false);

  const semMotor = new Sessoes({ cwd: produto(), carregarSdk: async () => {
    throw new Error("O motor das sessões não está instalado. Rode /fsf:painel motor.");
  } });
  await assert.rejects(semMotor.abrir(PLANO_PROTOTIPO), /Rode \/fsf:painel motor/);
  assert.deepEqual(semMotor.lista(), [], "sem motor, nada é gravado");
});

// --- O motor ---

test("motor: pasta no cache de cada sistema, versão fixada e instrução quando falta", async () => {
  assert.equal(pastaDoMotor({ HOME: "/h" }, "linux"), join("/h", ".cache", "fsf", "painel-motor", SDK_VERSAO));
  assert.equal(pastaDoMotor({ HOME: "/h", XDG_CACHE_HOME: "/c" }, "linux"), join("/c", "fsf", "painel-motor", SDK_VERSAO));
  assert.equal(pastaDoMotor({ HOME: "/h" }, "darwin"), join("/h", "Library", "Caches", "fsf", "painel-motor", SDK_VERSAO));
  assert.equal(pastaDoMotor({ USERPROFILE: "C:\\u", LOCALAPPDATA: "C:\\u\\AppData\\Local" }, "win32"), join("C:\\u\\AppData\\Local", "fsf", "painel-motor", SDK_VERSAO));
  assert.equal(pastaDoMotor({ FSF_PAINEL_MOTOR: "/m", HOME: "/h" }, "linux"), "/m");

  const pasta = produto();
  const env = { FSF_PAINEL_MOTOR: pasta };
  assert.deepEqual(estadoDoMotor(env), { instalado: false, versao: null, esperada: SDK_VERSAO, pasta });
  await assert.rejects(carregarSdk(env), /não está instalado\. Rode \/fsf:painel motor\./);

  const raiz = join(pasta, "node_modules", "@anthropic-ai", "claude-agent-sdk");
  mkdirSync(raiz, { recursive: true });
  writeFileSync(join(raiz, "package.json"), JSON.stringify({ version: "0.0.1" }));
  assert.equal(estadoDoMotor(env).instalado, false, "outra versão não conta");
  await assert.rejects(carregarSdk(env), /na versão 0\.0\.1, e o painel usa a/);

  writeFileSync(join(raiz, "package.json"), JSON.stringify({ version: SDK_VERSAO, type: "module", exports: { ".": { default: "./sdk.mjs" } } }));
  writeFileSync(join(raiz, "sdk.mjs"), "export const query = () => 'falso';\n");
  assert.equal(estadoDoMotor(env).instalado, true);
  assert.equal((await carregarSdk(env)).query(), "falso");
});

// --- As rotas ---

function http(porta, { caminho, metodo = "GET", cabecalhos = {}, corpo = null }) {
  return new Promise((ok, falha) => {
    const dados = corpo == null ? null : Buffer.from(typeof corpo === "string" ? corpo : JSON.stringify(corpo));
    const req = request({ host: "127.0.0.1", port: porta, path: caminho, method: metodo, headers: { host: `127.0.0.1:${porta}`, ...(dados ? { "content-length": dados.length } : {}), ...cabecalhos } }, (res) => {
      let texto = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (texto += d));
      res.on("end", () => ok({ codigo: res.statusCode, corpo: texto }));
    });
    req.on("error", falha);
    req.end(dados);
  });
}

async function comPainel(sessoes, fn) {
  const painel = painelCom([storyDoPainel(7, "backlog")], [{ chave: "prd", nome: "PRD", estado: "falta" }]);
  const server = criarServidor({ carregar: () => painel, sessoes, motor: () => ({ instalado: true }), token: "t".repeat(48) });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    await fn(server.address().port);
  } finally {
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
  }
}

test("rotas: escrever exige origem do painel, token e JSON; o comando nunca vem do navegador", async () => {
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd: produto(), carregarSdk: async () => sdk });
  await comPainel(sessoes, async (porta) => {
    const origem = `http://127.0.0.1:${porta}`;
    const certo = { origin: origem, "x-fsf-token": "t".repeat(48), "content-type": "application/json" };
    const abrir = (cabecalhos, corpo = { alvo: { tipo: "story", story: 7, acao: "prototipo" } }) => http(porta, { caminho: "/api/sessoes", metodo: "POST", cabecalhos, corpo });

    const lista = JSON.parse((await http(porta, { caminho: "/api/sessoes" })).corpo);
    assert.deepEqual([lista.disponivel, lista.token, lista.motor, lista.sessoes], [true, "t".repeat(48), { instalado: true }, []]);

    const { origin, ...semOrigem } = certo;
    assert.equal((await abrir(semOrigem)).codigo, 403, "sem Origin");
    assert.equal((await abrir({ ...certo, origin: "http://evil.example" })).codigo, 403, "outra origem");
    assert.equal((await abrir({ ...certo, origin: `http://127.0.0.1:${porta + 1}` })).codigo, 403, "outra porta");
    assert.equal((await abrir({ ...certo, "x-fsf-token": "t".repeat(47) })).codigo, 403, "token curto");
    assert.equal((await abrir({ ...certo, "x-fsf-token": "u".repeat(48) })).codigo, 403, "token errado");
    const { "x-fsf-token": _, ...semToken } = certo;
    assert.equal((await abrir(semToken)).codigo, 403, "sem token");
    assert.equal((await abrir({ ...certo, "content-type": "text/plain" })).codigo, 415, "form ou texto não passam");
    assert.equal((await http(porta, { caminho: "/api/sessoes", metodo: "POST", cabecalhos: certo, corpo: "{ruim" })).codigo, 400);
    assert.equal((await http(porta, { caminho: "/api/sessoes", metodo: "POST", cabecalhos: certo, corpo: { alvo: {}, texto: "x".repeat(70 * 1024) } })).codigo, 413);
    const comando = await abrir(certo, { alvo: { tipo: "comando" }, comando: "/fsf:dev 7" });
    assert.deepEqual([comando.codigo, JSON.parse(comando.corpo).erro], [400, "Alvo de sessão desconhecido."]);
    assert.equal(sdk.consultas.length, 0, "nada abriu até aqui");

    const r = await abrir(certo);
    assert.equal(r.codigo, 200);
    const { id, nova } = JSON.parse(r.corpo);
    assert.equal(nova, true);
    assert.equal(sdk.consultas.length, 1);

    const pendente = await esperar(() => sessaoNa(sessoes, id)?.pendente, "permissão");
    const uma = JSON.parse((await http(porta, { caminho: `/api/sessoes/${id}` })).corpo);
    assert.deepEqual([uma.sessao.estado, uma.eventos[0].tipo], ["permissao", "voce"]);
    const responder = (decisao, cabecalhos = certo) => http(porta, { caminho: `/api/sessoes/${id}/respostas`, metodo: "POST", cabecalhos, corpo: { pedido: pendente.id, decisao } });
    assert.equal((await responder({ permitir: true }, semToken)).codigo, 403);
    assert.equal((await responder({ permitir: true })).codigo, 200);
    assert.equal((await responder({ permitir: true })).codigo, 409, "já respondido");
    assert.equal((await http(porta, { caminho: `/api/sessoes/${id}/apagar`, metodo: "POST", cabecalhos: certo, corpo: {} })).codigo, 404);
    assert.equal((await http(porta, { caminho: "/api/sessoes/00000000-0000-0000-0000-000000000000" })).codigo, 404);
    assert.equal((await http(porta, { caminho: `/api/sessoes/${id}/encerrar`, metodo: "POST", cabecalhos: certo, corpo: {} })).codigo, 200);
    assert.equal((await http(porta, { caminho: `/api/sessoes/${id}`, metodo: "DELETE", cabecalhos: certo })).codigo, 405);
  });
  sessoes.fecharTudo();
});

test("rotas: o fluxo de eventos entrega os eventos das sessões; sem motor, nada de escrita", async () => {
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd: produto(), carregarSdk: async () => sdk });
  await comPainel(sessoes, async (porta) => {
    let recebido = "";
    const fluxo = request({ host: "127.0.0.1", port: porta, path: "/api/eventos", headers: { host: `127.0.0.1:${porta}` } }, (res) => {
      assert.match(res.headers["content-type"], /text\/event-stream/);
      res.setEncoding("utf8");
      res.on("data", (d) => (recebido += d));
      res.on("error", () => {});
    });
    fluxo.on("error", () => {});
    fluxo.end();
    await esperar(() => recebido.includes(": painel"), "o fluxo abrir");
    const { id } = await sessoes.abrir(PLANO_PROTOTIPO);
    await esperar(() => recebido.includes('"tipo":"permissao"'), "permissão no fluxo");
    const linha = recebido.split("\n\n").find((b) => b.includes('"tipo":"permissao"'));
    assert.match(linha, /^event: sessao\ndata: /);
    assert.equal(JSON.parse(linha.split("data: ")[1]).id, id);
    fluxo.destroy();
  });
  sessoes.fecharTudo();

  const server = criarServidor({ carregar: () => ({}) });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const porta = server.address().port;
  try {
    assert.deepEqual(JSON.parse((await http(porta, { caminho: "/api/sessoes" })).corpo), { ok: true, disponivel: false, sessoes: [] });
    const cabecalhos = { origin: `http://127.0.0.1:${porta}`, "content-type": "application/json" };
    assert.equal((await http(porta, { caminho: "/api/sessoes", metodo: "POST", cabecalhos, corpo: {} })).codigo, 405);
    assert.equal((await http(porta, { caminho: "/api/eventos" })).codigo, 404);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
});

// --- O markdown da página ---

test("markdown: vira árvore de dados com tags fixas; link só https e texto nunca vira marcação", () => {
  const { arvore } = globalThis.FsfMarkdown;
  const tags = (nos) => nos.flatMap((n) => (typeof n === "string" ? [] : [n.t, ...tags(n.c ?? [])]));
  const texto = (nos) => nos.map((n) => (typeof n === "string" ? n : texto(n.c ?? []))).join("");

  const md = arvore("## Plano\nVou criar o **PRD** com `status.mjs`.\nVeja https://github.com/a/b/pull/3.\n\n- um\n- dois\n\n3. três\n\n| A | B |\n|---|:-:|\n| 1 | x \\| y |\n\n> nota *forte*\n\n```js\n<script>alert(1)</script>\n```\n---\nfim");
  assert.deepEqual(md.map((n) => n.t), ["h4", "p", "ul", "ol", "div", "blockquote", "pre", "hr", "p"]);
  assert.deepEqual(md[1].c.filter((n) => typeof n !== "string").map((n) => n.t), ["strong", "code", "br", "a"]);
  assert.deepEqual(md[1].c.find((n) => n.t === "a").a, { href: "https://github.com/a/b/pull/3", target: "_blank", rel: "noopener noreferrer" });
  assert.equal(md[1].c.at(-1), ".", "a pontuação final fica fora do link");
  assert.deepEqual(md[3].a, { start: "3" });
  assert.equal(texto(md[4].c[0].c[1].c[0].c[1].c), "x | y");
  assert.equal(texto(md[6].c), "<script>alert(1)</script>", "código é texto");

  const perigoso = arvore("[clique](javascript:alert(1)) [ok](http://x.dev) <img src=x onerror=alert(1)> [dado](data:text/html,x)");
  assert.deepEqual(tags(perigoso), ["p"], "nenhum link que não seja https");
  assert.match(texto(perigoso), /<img src=x onerror=alert\(1\)>/);

  const permitidas = new Set(["p", "h4", "h5", "ul", "ol", "li", "blockquote", "pre", "code", "strong", "em", "a", "br", "hr", "div", "table", "thead", "tbody", "tr", "th", "td"]);
  const tudo = arvore("# a\n##### b\n* c\n1) d\n\n`e` **f** *g* [h](https://h.dev)\n\n|i|\n|-|\n|j|");
  assert.ok(tags(tudo).every((t) => permitidas.has(t)), tags(tudo).join(","));
  assert.deepEqual(arvore("caminho_com_sublinhado e 2*3*4").map((n) => texto([n])), ["caminho_com_sublinhado e 2*3*4"]);
  assert.deepEqual(arvore(""), []);
  assert.deepEqual(arvore(null), []);
});

test("a interface das sessões só escreve texto e só carrega scripts do próprio painel", () => {
  const pasta = join(import.meta.dirname, "painel");
  for (const arquivo of ["app.js", "markdown.js", "sessao.js"]) {
    const js = readFileSync(join(pasta, arquivo), "utf8");
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\("on/, arquivo);
  }
  const app = readFileSync(join(pasta, "app.js"), "utf8");
  assert.match(app, /"X-FSF-Token"/, "toda escrita leva o token");
  const html = readFileSync(join(pasta, "index.html"), "utf8");
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]), ["/markdown.js", "/sessao.js", "/app.js"]);
});

// --- Modo de permissão, relatório do subagente e consumo ---

test("modo: o padrão continua 'default'; a escolha fica no produto, vale para as novas e muda já nas que rodam", async () => {
  const cwd = produto();
  const sdk = sdkFalso();
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk });
  assert.equal(sessoes.modo(), "default");
  assert.deepEqual(Object.keys(MODOS), ["default", "acceptEdits", "auto"]);

  const { id } = await sessoes.abrir(PLANO_PROTOTIPO);
  assert.equal(sdk.consultas[0].options.permissionMode, "default");
  await esperar(() => sessaoNa(sessoes, id)?.estado === "permissao", "permissão");

  assert.match((await sessoes.definirModo("bypassPermissions")).erro, /desconhecido/, "só os modos da lista");
  assert.match((await sessoes.definirModo(undefined)).erro, /desconhecido/);
  assert.equal(sessoes.modo(), "default");

  assert.deepEqual(await sessoes.definirModo("auto"), { ok: true, modo: "auto" });
  assert.equal(JSON.parse(readFileSync(join(cwd, ARQUIVO_PREFERENCIAS), "utf8")).modo, "auto");
  assert.deepEqual(sdk.consultas[0].modos, ["auto"], "a sessão em andamento troca de modo sem reabrir");
  assert.ok((await sessoes.eventos(id)).some((e) => e.tipo === "decisao" && e.texto === "Modo de permissão: Auto."));
  // O pedido de permissão que já estava aberto continua esperando a pessoa no painel.
  assert.equal(sessaoNa(sessoes, id).estado, "permissao");

  // Outra instância (o painel reiniciou) lê a escolha do produto; a sessão nova abre no modo escolhido.
  const depois = new Sessoes({ cwd, carregarSdk: async () => sdk });
  assert.equal(depois.modo(), "auto");
  await depois.abrir({ ...PLANO_PROTOTIPO, chave: "story:8:prototipo", comando: "/fsf:prototipo 8" });
  assert.equal(sdk.consultas[1].options.permissionMode, "auto");
  // Os pedidos de permissão continuam chegando no modo auto (o classificador em dúvida pergunta pelo canUseTool).
  await esperar(() => depois.lista().some((x) => x.estado === "permissao"), "permissão no auto");

  // Arquivo de preferência estragado volta para o padrão.
  writeFileSync(join(cwd, ARQUIVO_PREFERENCIAS), "{ruim");
  assert.equal(new Sessoes({ cwd, carregarSdk: async () => sdk }).modo(), "default");
  sessoes.fecharTudo();
  depois.fecharTudo();
});

test("rotas: trocar o modo exige o token do painel; a lista diz o modo e as opções", async () => {
  const sessoes = new Sessoes({ cwd: produto(), carregarSdk: async () => sdkFalso() });
  await comPainel(sessoes, async (porta) => {
    const certo = { origin: `http://127.0.0.1:${porta}`, "x-fsf-token": "t".repeat(48), "content-type": "application/json" };
    const trocar = (corpo, cabecalhos = certo) => http(porta, { caminho: "/api/sessoes/modo", metodo: "POST", cabecalhos, corpo });
    const lista = JSON.parse((await http(porta, { caminho: "/api/sessoes" })).corpo);
    assert.equal(lista.modo, "default");
    assert.deepEqual(lista.modos.map((m) => m.id), ["default", "acceptEdits", "auto"]);
    assert.ok(lista.modos.every((m) => m.rotulo && m.descricao));
    const { "x-fsf-token": _, ...semToken } = certo;
    assert.equal((await trocar({ modo: "auto" }, semToken)).codigo, 403);
    assert.equal((await trocar({ modo: "bypassPermissions" })).codigo, 400);
    assert.equal((await trocar({ modo: "acceptEdits" })).codigo, 200);
    assert.equal(JSON.parse((await http(porta, { caminho: "/api/sessoes" })).corpo).modo, "acceptEdits");
  });
});

const HAND_BACK = [
  "  <tools-used-before-summary>Bash, Read</tools-used-before-summary>",
  "  ",
  "[Subagent hand-back] The text below is the final report of a subagent. The report follows:",
  "  Publiquei o review no PR #68 com **bloqueia=sim**.",
  "  ",
  "  | Checagem | Resultado |",
  "  |---|---|",
  "  | CI | ✅ |",
  "agentId: a02e (use SendMessage with to: 'a02e' to continue this agent)",
  "<usage>subagent_tokens: 123698",
  "tool_uses: 32",
  "duration_ms: 361759</usage>",
].join("\n");

test("relatorioDoSubagente: tira a moldura do Claude Code, desfaz o recuo e lê o que o subagente gastou", () => {
  assert.deepEqual(relatorioDoSubagente(HAND_BACK), {
    texto: "Publiquei o review no PR #68 com **bloqueia=sim**.\n\n| Checagem | Resultado |\n|---|---|\n| CI | ✅ |",
    ferramentas: 32,
    duracaoMs: 361759,
    tokens: 123698,
  });
  assert.equal(relatorioDoSubagente("3 stories"), null, "resultado comum não é relatório");
  assert.equal(relatorioDoSubagente(undefined), null);
  // Sem o bloco de uso (outra versão do Claude Code): o texto sai do mesmo jeito.
  assert.deepEqual(relatorioDoSubagente("[Subagent hand-back] x. The report follows:\n  só isto\n"), { texto: "só isto", ferramentas: null, duracaoMs: null, tokens: null });

  // No evento: o resultado da chamada do Agent vem com o relatório limpo, e o texto do subagente vem com o pai.
  const [resultado] = eventosDaMensagem("user", { content: [{ type: "tool_result", tool_use_id: "ag1", content: [{ type: "text", text: HAND_BACK }] }] });
  assert.equal(resultado.relatorio.ferramentas, 32);
  assert.equal(resultado.texto, resultado.relatorio.texto);
  assert.doesNotMatch(resultado.texto, /hand-back|agentId|usage/);
  const doSub = eventosDaMensagem("assistant", { content: [{ type: "text", text: "Agora as checagens." }, { type: "tool_use", id: "t9", name: "Bash", input: { command: "gh pr checks 68" } }] }, { pai: "ag1" });
  assert.deepEqual(doSub.map((e) => [e.tipo, e.pai]), [["claude", "ag1"], ["ferramenta", "ag1"]]);
  const comum = eventosDaMensagem("user", { content: [{ type: "tool_result", tool_use_id: "t1", content: "3 stories" }] });
  assert.equal(comum[0].relatorio, undefined);
});

test("custo: o turno grava a diferença do total acumulado, com a etapa da sessão; o aviso de limite fica guardado", async () => {
  const cwd = produto();
  const consumo = new Consumo({ arquivo: join(produto(), "consumo.json") });
  const limite = { type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.82, resetsAt: 1_900_000_000 } };
  const sdk = sdkFalso({ custos: [0.4, 0.4, 1.0], antesDoResultado: (t) => (t === "e o limite?" ? [limite] : []) });
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk, consumo, produto: () => "Lida" });
  const plano = { ok: true, chave: "fundacao:discovery", titulo: "Discovery (fundação)", comando: "/fsf:discovery", alvo: { tipo: "fundacao", chave: "discovery" } };
  const { id } = await sessoes.abrir(plano);
  await esperar(() => sessaoNa(sessoes, id)?.estado === "sua-vez", "primeiro turno");
  assert.equal((await sessoes.enviar(id, "segue")).ok, true);
  // esperar() é síncrono: conta os fins nos eventos da sessão viva.
  const fins = () => (sessoes.vivas.get(id)?.eventos ?? []).filter((e) => e.tipo === "fim");
  await esperar(() => fins().length === 2, "segundo turno");
  assert.equal((await sessoes.enviar(id, "e o limite?")).ok, true);
  await esperar(() => fins().length === 3, "terceiro turno");

  assert.deepEqual(fins().map((e) => [Math.round(e.custo * 100) / 100, e.total]), [[0.4, 0.4], [0, 0.4], [0.6, 1.0]]);
  const d = consumo.dados();
  assert.deepEqual(d.turnos.map((t) => [t.produto, t.etapa, Math.round(t.custo * 100) / 100, t.sessao]), [["Lida", "Discovery", 0.4, id], ["Lida", "Discovery", 0.6, id]], "turno sem custo não vira linha");
  assert.equal(consumo.ultimoTotal(id), 1.0);
  assert.deepEqual({ ...d.limites.seven_day, visto: "?" }, { status: "allowed_warning", utilizacao: 0.82, renova: new Date(1_900_000_000 * 1000).toISOString(), visto: "?" });

  // Retomada (o painel reiniciou): o total salvo da sessão continua, então o primeiro turno não conta de novo.
  sessoes.fecharTudo();
  const sdk2 = sdkFalso({ custos: [1.25] });
  const depois = new Sessoes({ cwd, carregarSdk: async () => sdk2, consumo, produto: () => "Lida" });
  assert.equal((await depois.enviar(id, "volta")).ok, true);
  await esperar(() => consumo.dados().turnos.length === 3, "turno da retomada");
  assert.equal(Math.round(consumo.dados().turnos[2].custo * 100) / 100, 0.25);
  depois.fecharTudo();
});

test("custoDoTurno e etapaDaSessao", () => {
  assert.equal(custoDoTurno(0, 0.3), 0.3);
  assert.equal(Math.round(custoDoTurno(0.3, 0.5) * 100) / 100, 0.2);
  assert.equal(custoDoTurno(0.5, 0.2), 0.2, "a contagem recomeçou (/clear ou retomada sem o total): o turno é o total");
  const casos = [
    [{ comando: "/fsf:discovery", alvo: { tipo: "fundacao", chave: "discovery" } }, "Discovery"],
    [{ comando: "/fsf:design-system", alvo: { tipo: "fundacao", chave: "designSystem" } }, "Design system"],
    [{ comando: "/fsf:prototipo 7", chave: "story:7:prototipo", alvo: { tipo: "story", story: 7, acao: "prototipo" } }, "Protótipo"],
    [{ comando: "/fsf:dev 19 --pedido", chave: "story:19:pedido:1", alvo: { tipo: "story", story: 19, acao: "pedido" } }, "Dev"],
    [{ comando: "/fsf:spec 19 --pedido", chave: "story:19:pedido:2" }, "Spec"],
    [{ comando: "/fsf:whiz local 19 review", chave: "story:19:whiz:in-review" }, "Review"],
    [{ comando: "/fsf:whiz local 19", chave: "story:19:whiz:ready-for-dev" }, "Dev, testes e review"],
    [{ comando: "/fsf:whiz local 19", chave: "story:19:whiz:design-approved" }, "Spec"],
    [{ comando: "qualquer coisa" }, "Outra"],
    [{}, "Outra"],
  ];
  for (const [v, etapa] of casos) assert.equal(etapaDaSessao(v), etapa, JSON.stringify(v));
});

// --- Acompanhar uma sessão no navegador (o que quebrava ao vivo) ---

test("diálogo: o histórico e o que chega pelo fluxo durante a leitura entram juntos, em ordem e sem repetir", () => {
  const { eventosNovos } = globalThis.FsfSessao;
  const historico = [1, 2, 3, 4].map((seq) => ({ seq, tipo: "claude", texto: `h${seq}` }));
  // Chegou o 5 pelo fluxo antes do histórico (o caso que apagava a conversa: o 5 subia a numeração e 1–4 eram descartados).
  const fila = [{ seq: 5, tipo: "pergunta" }, { seq: 4, tipo: "claude", texto: "h4 repetido" }];
  assert.deepEqual(eventosNovos(0, historico, fila).map((e) => e.seq), [1, 2, 3, 4, 5]);
  assert.equal(eventosNovos(0, historico, fila)[3].texto, "h4", "o do histórico vale; a cópia do fluxo não repete");
  assert.deepEqual(eventosNovos(3, historico, fila).map((e) => e.seq), [4, 5]);
  assert.deepEqual(eventosNovos(5, historico, fila), []);
  assert.deepEqual(eventosNovos(0, null, undefined, [{ tipo: "sem seq" }]), []);
});

test("diálogo: a caixa do pedido só muda quando o pedido muda (marcar respostas não é apagado pela atualização)", () => {
  const { chaveDoPendente } = globalThis.FsfSessao;
  const p = { id: "a1", tipo: "pergunta" };
  assert.equal(chaveDoPendente("s1", p), chaveDoPendente("s1", { ...p, perguntas: [] }), "mesmo pedido, mesma chave");
  assert.notEqual(chaveDoPendente("s1", p), chaveDoPendente("s1", { id: "a2", tipo: "pergunta" }));
  assert.notEqual(chaveDoPendente("s1", p), chaveDoPendente("s2", p), "outra sessão no diálogo redesenha");
  assert.equal(chaveDoPendente("s1", null), "");
  const app = readFileSync(join(import.meta.dirname, "painel", "app.js"), "utf8");
  assert.match(app, /if \(caixa\.dataset\.pedido === chave\) return;/);
  assert.match(app, /if \(estado\.carregando === id\) estado\.fila\.push\(ev\)/);
  // Element.append(null) escreve o texto "null" (a caixa de permissão sem motivo mostrava "null"): só os nós que existem.
  assert.match(app, /p\.motivo \? el\("span"[^\n]*\n[^\n]*\n\s*\]\.filter\(Boolean\),/);
});

test("encurtarCaminhos: a pasta do produto some e a raiz do plugin vira <plugin>/, com / ou \\ e sem caixa", () => {
  const raizes = { cwd: "C:\\Users\\ana\\oficina", plugin: "C:/Users/ana/.claude/plugins/cache/fsf/fsf/0.18.0" };
  assert.equal(encurtarCaminhos("node C:/Users/ana/.claude/plugins/cache/fsf/fsf/0.18.0/scripts/status.mjs .", raizes), "node <plugin>/scripts/status.mjs .");
  assert.equal(encurtarCaminhos("c:\\users\\ANA\\oficina\\docs\\product\\discovery.md", raizes), "docs\\product\\discovery.md");
  assert.equal(encurtarCaminhos("C:/Users/ana/oficina2/x.md e C:/Users/ana/oficina", raizes), "C:/Users/ana/oficina2/x.md e C:/Users/ana/oficina", "só com separador depois, e só a pasta exata");
  assert.equal(encurtarCaminhos("/home/ana/oficina/app/page.tsx", { cwd: "/home/ana/oficina/" }), "app/page.tsx");
  assert.equal(encurtarCaminhos("cat /srv/home/ana/oficina/x", { cwd: "/home/ana/oficina" }), "cat /srv/home/ana/oficina/x", "não corta no meio de outro caminho");
  assert.equal(encurtarCaminhos("C:/a/b.txt", { cwd: "C:" }), "C:/a/b.txt", "raiz curta demais não troca nada");
  assert.equal(encurtarCaminhos("x", {}), "x");
  assert.equal(resumoDaFerramenta("Read", { file_path: "C:/Users/ana/oficina/.fsf/capturas/rodada-2/nao-faturavel.celular.png" }, raizes), ".fsf/capturas/rodada-2/nao-faturavel.celular.png");
  assert.equal(resumoDaFerramenta("Read", { file_path: "C:/Users/ana/oficina/a.md" }), "C:/Users/ana/oficina/a.md", "sem raízes, nada muda");
  assert.equal(resumoDaFerramenta("AskUserQuestion", { questions: [{ header: "Persona", question: "Quem sente a dor?" }, { question: "Quando?" }] }), "2 perguntas: Persona");
  assert.equal(resumoDaFerramenta("AskUserQuestion", { questions: [{ question: "Qual nome?" }] }), "1 pergunta: Qual nome?");
  assert.equal(resumoDaFerramenta("ToolSearch", { query: "select:WebSearch" }), "select:WebSearch");
});

test("sessão: os resumos ao vivo, os do pedido de permissão e os do histórico saem com os caminhos encurtados", async () => {
  const cwd = produto();
  const plugin = join(tmpdir(), "fsf-plugin-raiz");
  const arquivo = join(cwd, "docs", "product", "discovery.md");
  async function* roteiro(_texto, options, sessao, decisoes) {
    yield { type: "assistant", parent_tool_use_id: null, session_id: sessao, message: { role: "assistant", content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: `node ${join(plugin, "scripts", "status.mjs")} .` } }] } };
    decisoes.push(await options.canUseTool("Write", { file_path: arquivo, content: "x" }, { signal: new AbortController().signal }));
  }
  const historico = { h1: [{ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: arquivo } }] } }] };
  const sdk = sdkFalso({ roteiro, historico });
  const sessoes = new Sessoes({ cwd, carregarSdk: async () => sdk, pluginRoot: plugin });
  const { id } = await sessoes.abrir(PLANO_PROTOTIPO);
  await esperar(() => sessaoNa(sessoes, id)?.estado === "permissao", "permissão");
  const sep = join("a", "b").slice(1, 2);
  assert.equal(sessoes.vivas.get(id).eventos.find((e) => e.tipo === "ferramenta").resumo, `node <plugin>/${join("scripts", "status.mjs")} .`);
  assert.equal(sessaoNa(sessoes, id).pendente.resumo, ["docs", "product", "discovery.md"].join(sep));
  sessoes.fecharTudo();

  // O histórico de uma sessão parada (lido do .jsonl) também.
  writeFileSync(join(cwd, ARQUIVO_SESSOES), JSON.stringify({ versao: 1, sessoes: { h1: { chave: "x", titulo: "t", comando: "/fsf:prd", criada: "2026-12-19T00:00:00Z", atualizada: "2026-12-19T00:00:00Z" } } }));
  const parada = new Sessoes({ cwd, carregarSdk: async () => sdk, pluginRoot: plugin });
  const eventos = await parada.eventos("h1");
  assert.equal(eventos.find((e) => e.tipo === "ferramenta")?.resumo, ["docs", "product", "discovery.md"].join(sep));
});

test("histórico: o comando que abriu a sessão aparece como a pessoa escreveu, sem as marcas do .jsonl", () => {
  const bruto = "<command-message>fsf:discovery</command-message>\n<command-name>/fsf:discovery</command-name>\n<command-args>Um app para oficinas.</command-args>";
  assert.equal(textoDoComando(bruto), "/fsf:discovery Um app para oficinas.");
  assert.equal(textoDoComando("<command-name>/fsf:status</command-name>\n<command-args></command-args>"), "/fsf:status");
  assert.equal(textoDoComando("texto comum com <b>tag</b>"), "texto comum com <b>tag</b>");
  assert.deepEqual(eventosDaMensagem("user", { role: "user", content: bruto }), [{ tipo: "voce", texto: "/fsf:discovery Um app para oficinas." }]);
});
