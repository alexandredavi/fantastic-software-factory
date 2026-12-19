// Testes do consumo da semana no painel: o custo de cada sessão do Mr. Whiz lido do log do Actions, o registro da
// máquina (turnos das sessões do painel, execuções do Actions, aviso de limite) e a soma por produto e etapa.
// Rodar: node --test scripts/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Consumo, arquivoDoConsumo, consumoDaSemana, custosDoLog, janelasDoLimite, porcentagem, ETAPA_SEM_PASSO } from "./painel-consumo.mjs";
import { coletarCustosDoActions, criarServidor } from "./painel.mjs";

const pasta = () => mkdtempSync(join(tmpdir(), "fsf-consumo-"));
const AGORA = new Date("2026-12-19T12:00:00Z");
const dias = (n) => new Date(AGORA.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

// Um pedaço do log de uma execução real do fsf-whiz (gh run view --log): o script do resumo cita total_cost_usd sem
// ser um resultado, cada passo do Claude abre com o marcador id=<passo>.run e o resultado sai como JSON indentado.
const LOG = [
  "whiz\tUNKNOWN STEP\t2026-12-18T23:37:49Z \u001b[36;1m    const custo = typeof r.total_cost_usd === \"number\" ? `US$ ${r.total_cost_usd.toFixed(2)}` : \"—\";\u001b[0m",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:38:37Z ##[start-action display=Setup Custom Bun Path;id=dev.__run]",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:38:39Z ##[start-action display=Run Claude Code Action;id=dev.run]",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:40:56Z   \"duration_ms\": 129177,",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:40:56Z   \"num_turns\": 28,",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:40:56Z   \"total_cost_usd\": 0.28804509999999994,",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:40:57Z ##[start-action display=Cleanup SSH signing key;id=dev.__run_7]",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:40:58Z ##[start-action display=Run Claude Code Action;id=testes.run]",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:43:29Z   \"num_turns\": 19,",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:43:29Z   \"total_cost_usd\": 0.2141653,",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:43:30Z   \"total_cost_usd\": 0.2141653,",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:44:36Z ##[start-action display=Run Claude Code Action;id=ajuste_spec.run]",
  "whiz\tUNKNOWN STEP\t2026-12-18T23:46:48Z   \"total_cost_usd\": 4.4e-1,",
].join("\r\n");

test("custosDoLog: uma sessão por passo do Claude, com a etapa, os turnos e a duração", () => {
  assert.deepEqual(custosDoLog(LOG), [
    { passo: "dev", etapa: "Dev", custo: 0.28804509999999994, turnos: 28, duracaoMs: 129177 },
    { passo: "testes", etapa: "Testes", custo: 0.2141653, turnos: 19, duracaoMs: null },
    { passo: "ajuste_spec", etapa: "Spec", custo: 0.44, turnos: null, duracaoMs: null },
  ]);
  assert.deepEqual(custosDoLog(""), [], "execução que parou antes do Claude: nada");
  assert.deepEqual(custosDoLog(undefined), []);
  // Log sem o marcador do passo (outra versão da action): o custo entra, sem etapa conhecida.
  assert.deepEqual(custosDoLog('  "total_cost_usd": 1.5,'), [{ passo: null, etapa: ETAPA_SEM_PASSO, custo: 1.5, turnos: null, duracaoMs: null }]);
});

test("arquivoDoConsumo: um registro para a máquina, na pasta de cache, ou FSF_PAINEL_CONSUMO", () => {
  assert.equal(arquivoDoConsumo({ HOME: "/h" }, "linux"), join("/h", ".cache", "fsf", "painel", "consumo.json"));
  assert.equal(arquivoDoConsumo({ LOCALAPPDATA: "C:\\u\\AppData\\Local" }, "win32"), join("C:\\u\\AppData\\Local", "fsf", "painel", "consumo.json"));
  assert.equal(arquivoDoConsumo({ FSF_PAINEL_CONSUMO: "/x/c.json", HOME: "/h" }, "linux"), "/x/c.json");
});

test("consumoDaSemana: só os últimos 7 dias, por produto (o deste painel primeiro) e por etapa, painel e Actions separados", () => {
  let agora = new Date(dias(40));
  const c = new Consumo({ arquivo: join(pasta(), "sub", "consumo.json"), agora: () => agora });
  c.registrarTurno({ sessao: "s0", pasta: "/p/lida", produto: "Lida", etapa: "Dev", custo: 9, total: 9 });
  agora = new Date(dias(10));
  c.registrarTurno({ sessao: "s1", pasta: "/p/lida", produto: "Lida", etapa: "Protótipo", custo: 5, total: 5 });
  agora = new Date(dias(2));
  c.registrarTurno({ sessao: "s2", pasta: "/p/lida", produto: "Lida", etapa: "Protótipo", custo: 0.5, total: 0.5 });
  c.registrarTurno({ sessao: "s3", pasta: "/p/lida-wt", produto: "Lida", etapa: "Review", custo: 0.25, total: 0.25 });
  c.registrarTurno({ sessao: "s4", pasta: "/p/pauta", produto: null, etapa: "Discovery", custo: 2, total: 2 });
  c.registrarTurno({ sessao: "s5", pasta: "/p/pauta", produto: null, etapa: "Discovery", custo: Number.NaN, total: 2 });
  c.registrarExecucao(101, { em: dias(1), pasta: "/p/lida", produto: "Lida", story: 19, sessoes: [{ etapa: "Dev", custo: 0.3 }, { etapa: "Review", custo: 0.45 }] });
  c.registrarExecucao(102, { em: dias(9), pasta: "/p/lida", produto: "Lida", story: 18, sessoes: [{ etapa: "Dev", custo: 3 }] });
  agora = AGORA;
  // O que passou de 35 dias sai do registro na próxima gravação.
  c.registrarLimite({ status: "allowed", rateLimitType: "five_hour", utilization: 12, resetsAt: Date.parse(dias(1)) / 1000 });
  c.registrarLimite({ status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.825, resetsAt: Date.parse("2026-12-22T00:00:00Z") / 1000 });
  c.registrarLimite({ status: "allowed" });
  const d = c.dados();
  assert.equal(d.turnos.some((t) => t.sessao === "s0"), false, "turno de 40 dias atrás foi podado");
  assert.equal(c.temExecucao(101), true);
  assert.equal(c.temExecucao("999"), false);
  assert.equal(c.ultimoTotal("s2"), 0.5);
  assert.equal(c.ultimoTotal("nenhuma"), 0);

  const s = consumoDaSemana(d, { agora: AGORA, produto: "pauta" });
  assert.equal(s.desde, dias(7));
  assert.deepEqual([s.total, s.painel, s.actions, s.execucoes], [3.5, 2.75, 0.75, 1]);
  assert.deepEqual(s.produtos.map((p) => [p.produto, p.atual, p.total]), [["pauta", true, 2], ["Lida", false, 1.5]], "o deste painel primeiro; sem nome, a pasta");
  assert.deepEqual(s.produtos[1].etapas, [
    { etapa: "Protótipo", total: 0.5, painel: 0.5, actions: 0 },
    { etapa: "Dev", total: 0.3, painel: 0, actions: 0.3 },
    { etapa: "Review", total: 0.7, painel: 0.25, actions: 0.45 },
  ], "duas pastas do mesmo produto (worktrees) somam juntas, na ordem da fábrica");
  assert.deepEqual(s.limites.map((l) => [l.tipo, l.porcentagem, l.status]), [["seven_day", 82.5, "allowed_warning"]], "janela que já renovou some");

  assert.deepEqual(consumoDaSemana({}, { agora: AGORA }).produtos, [], "registro vazio");
  assert.deepEqual(new Consumo({ arquivo: join(pasta(), "nao-existe.json") }).dados().turnos, []);
});

// O rate_limit_event como uma sessão real do painel recebeu (dez/2026, SDK 0.3.353): o aviso é da janela de 5 horas,
// sem utilização; a semanal vem em unifiedWindows.
const EVENTO_REAL = {
  status: "allowed",
  resetsAt: 1797703200,
  rateLimitType: "five_hour",
  overageStatus: "rejected",
  isUsingOverage: false,
  unifiedWindows: { five_hour: { utilization: 0.11, resetsAt: 1797703200, status: "allowed" }, seven_day: { utilization: 0.69, resetsAt: 1797958800, status: "allowed" } },
};

test("janelasDoLimite: lê unifiedWindows quando vem; sem ele, a janela do aviso", () => {
  assert.deepEqual(janelasDoLimite(EVENTO_REAL), [
    { tipo: "five_hour", status: "allowed", utilizacao: 0.11, renova: new Date(1797703200 * 1000).toISOString() },
    { tipo: "seven_day", status: "allowed", utilizacao: 0.69, renova: new Date(1797958800 * 1000).toISOString() },
  ]);
  assert.deepEqual(janelasDoLimite({ status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.9 }), [{ tipo: "seven_day", status: "allowed_warning", utilizacao: 0.9, renova: null }]);
  assert.deepEqual(janelasDoLimite({ status: "allowed" }), [], "sem janela, nada");
  assert.deepEqual(janelasDoLimite(null), []);
  assert.deepEqual(janelasDoLimite({ unifiedWindows: { "../x": {}, ok: "texto" } }), [], "chave estranha ou valor que não é objeto fica de fora");

  const c = new Consumo({ arquivo: join(pasta(), "consumo.json"), agora: () => new Date(1797690000 * 1000) });
  c.registrarLimite(EVENTO_REAL);
  const s = consumoDaSemana(c.dados(), { agora: new Date(1797690000 * 1000) });
  assert.deepEqual(s.limites.map((l) => [l.tipo, l.porcentagem]), [["five_hour", 11], ["seven_day", 69]]);
});

test("porcentagem: fração ou 0 a 100", () => {
  assert.equal(porcentagem(0.825), 82.5);
  assert.equal(porcentagem(82.5), 82.5);
  assert.equal(porcentagem(null), null);
  assert.equal(porcentagem(Number.NaN), null);
});

test("coletarCustosDoActions: lê o log só das execuções terminadas da semana que ainda não estão no registro", async () => {
  const c = new Consumo({ arquivo: join(pasta(), "consumo.json"), agora: () => AGORA });
  c.registrarExecucao(4, { em: dias(1), pasta: "/p", sessoes: [] });
  const lista = [
    { databaseId: 1, status: "completed", conclusion: "success", event: "workflow_dispatch", displayTitle: "Story #19 · dev", createdAt: dias(1) },
    { databaseId: 2, status: "in_progress", conclusion: null, displayTitle: "Story #19 · dev", createdAt: dias(0) },
    { databaseId: 3, status: "completed", conclusion: "failure", displayTitle: "Story #20 · spec", createdAt: dias(20) },
    { databaseId: 4, status: "completed", conclusion: "success", displayTitle: "Story #19 · dev", createdAt: dias(1) },
    { databaseId: 5, status: "completed", conclusion: "skipped", displayTitle: "PR #71 · comentário", createdAt: dias(1) },
    { databaseId: 6, status: "completed", conclusion: "failure", displayTitle: "Story #21 · dev", createdAt: dias(2) },
    { databaseId: 7, status: "completed", conclusion: "cancelled", displayTitle: "Story #22 · dev", createdAt: dias(3) },
  ];
  const lidos = [];
  const lerLog = async (id) => {
    lidos.push(id);
    if (id === 6) throw new Error("gh fora do ar");
    return id === 1 ? LOG : "";
  };
  const tentadas = new Set();
  const n = await coletarCustosDoActions({ lista, stories: [{ number: 19, title: "x" }], consumo: c, lerLog, produto: "Lida", pasta: "/p/lida", agora: AGORA, tentadas });
  assert.deepEqual(lidos, [1, 6, 7], "rodando, antiga, já registrada e ignorada ficam de fora");
  assert.equal(n, 2);
  const d = c.dados();
  assert.deepEqual([d.execucoes[1].story, d.execucoes[1].produto, d.execucoes[1].sessoes.length], [19, "Lida", 3]);
  assert.deepEqual(d.execucoes[7].sessoes, [], "cancelada antes do Claude: registrada sem custo, não é lida de novo");
  assert.equal(c.temExecucao(6), false, "a que falhou ao ler não entra");
  // Na mesma vida do servidor, a que falhou não é tentada de novo a cada atualização.
  lidos.length = 0;
  await coletarCustosDoActions({ lista, consumo: c, lerLog, agora: AGORA, tentadas });
  assert.deepEqual(lidos, []);
  // O limite por chamada.
  const muitas = Array.from({ length: 10 }, (_, i) => ({ databaseId: 100 + i, status: "completed", conclusion: "success", createdAt: dias(1) }));
  lidos.length = 0;
  await coletarCustosDoActions({ lista: muitas, consumo: c, lerLog, agora: AGORA, limite: 3 });
  assert.deepEqual(lidos, [100, 101, 102]);
});

function get(porta, caminho) {
  return new Promise((ok, falha) => {
    const req = request({ host: "127.0.0.1", port: porta, path: caminho, headers: { host: `127.0.0.1:${porta}` } }, (res) => {
      let t = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (t += d));
      res.on("end", () => ok({ codigo: res.statusCode, corpo: JSON.parse(t) }));
    });
    req.on("error", falha);
    req.end();
  });
}

test("rota /api/consumo: a semana com o produto deste painel marcado; sem registro, indisponível", async () => {
  const arquivo = join(pasta(), "consumo.json");
  writeFileSync(arquivo, JSON.stringify({ versao: 1, turnos: [{ em: new Date().toISOString(), origem: "painel", sessao: "s", pasta: "/p", produto: "Lida", etapa: "Spec", custo: 1.2 }], execucoes: {}, totais: {}, limites: {} }));
  const painel = { versao: 2, produto: { nome: "Lida", pasta: "lida" }, epicos: [], fundacao: [] };
  for (const [consumo, esperado] of [[new Consumo({ arquivo }), true], [null, false]]) {
    const server = criarServidor({ carregar: () => painel, consumo });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    try {
      const r = await get(server.address().port, "/api/consumo");
      assert.equal(r.codigo, 200);
      assert.equal(r.corpo.disponivel, esperado);
      if (esperado) assert.deepEqual(r.corpo.consumo.produtos.map((p) => [p.produto, p.atual, p.total]), [["Lida", true, 1.2]]);
    } finally {
      await new Promise((ok) => server.close(ok));
    }
  }
});
