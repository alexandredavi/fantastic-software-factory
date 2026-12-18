#!/usr/bin/env node
// Painel da fábrica (docs/painel.md): uma página local sobre o estado que o status.mjs já calcula. Responde "onde
// está cada coisa" (a linha de produção: fundação, épicos, stories e etapas) e "o que precisa de mim" (aguardando
// você). P1: só leitura. P2: as sessões do Claude Code das etapas com uma pessoa, abertas e continuadas pelo card
// (painel-sessoes.mjs, pelo Agent SDK do painel-motor.mjs). O gate continua sendo o merge do PR, no GitHub.
//
// node painel.mjs [servir] [diretorio] [--porta N] [--abrir]
//   Sobe o servidor só em 127.0.0.1 (porta 4317, ou a próxima livre) e grava .fsf/painel/servidor.json. Com um
//   servidor já rodando para o mesmo produto, só devolve o endereço dele. --abrir abre o navegador.
// node painel.mjs endereco [diretorio]  → espera o servidor responder (até 20 s) e imprime { ok, url, motorInstalado }
// node painel.mjs parar [diretorio]     → encerra o servidor do produto
// node painel.mjs json [diretorio]      → o modelo do painel uma vez, sem servidor
// node painel.mjs motor [instalar]      → o estado do motor das sessões; instalar baixa o Agent SDK (fora do plugin)
//
// Testes: FSF_GH_FIXTURE (o do status.mjs) e FSF_RUNS_FIXTURE=<arquivo.json> (a saída do gh run list).

import { execFile, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "./lib.mjs";
import { carregarSdk, estadoDoMotor, instalarMotor } from "./painel-motor.mjs";
import { Sessoes, acaoDaFundacao, acoesDaStory, planoDaSessao } from "./painel-sessoes.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const STATUS = join(AQUI, "status.mjs");
export const PASTA_ESTATICA = join(AQUI, "painel");
export const ARQUIVO = join(".fsf", "painel", "servidor.json");
export const PORTA_PADRAO = 4317;
const VALIDADE_MS = 25_000;

// Os únicos arquivos servidos: nada de caminho vindo da URL chega ao disco.
export const ESTATICOS = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/markdown.js": ["markdown.js", "text/javascript; charset=utf-8"],
  "/painel.css": ["painel.css", "text/css; charset=utf-8"],
};

export const ETAPAS = ["Protótipo", "Spec", "Dev", "Testes", "Review", "Merge"];
const FUNDACAO = [
  ["discovery", "Discovery", "/fsf:discovery"],
  ["app", "Setup", "/fsf:setup"],
  ["prd", "PRD", "/fsf:prd"],
  ["backlog", "Backlog", "/fsf:backlog"],
  ["designSystem", "Design system", "/fsf:design-system"],
  ["deploy", "Deploy", "/fsf:deploy"],
];
const RODANDO = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);

// Estados de uma célula: ok (aprovado), voce (aguardando você), whiz (com o Mr. Whiz), bloq (bloqueado), fazer.
const cel = (estado, nota = "", extra = {}) => ({ estado, nota, ...extra });
const prNota = (pr) => (pr?.number ? `PR #${pr.number}` : "");
const prUrl = (pr) => (pr?.url ? { url: pr.url } : {});

// O comando do próximo passo só é para rodar quando a ação é "run". Num "merge", o status.mjs diz qual etapa abriu o
// PR (por exemplo /fsf:deploy), e rodar de novo não é o que falta: falta o merge.
export function comandoDoProximo(prox) {
  return prox?.action === "run" ? prox.command ?? null : null;
}

function contexto(status) {
  return {
    whiz: Boolean(status.whiz),
    whizSpec: Boolean(status.whizSpec),
    automerge: Boolean(status.automerge),
    local: status.whizLocal ?? null,
    proximo: status.next ?? null,
  };
}

/** As seis etapas da story (Protótipo, Spec, Dev, Testes, Review, Merge), a partir do estágio do status.mjs. */
export function celulasDaStory(s, ctx = {}) {
  const { whiz = false, whizSpec = false, automerge = false, local = null, proximo = null } = ctx;
  const ehProximo = proximo?.story === s.number && proximo.action === "run";
  const aqui = local?.story === s.number ? local.etapa : null;
  const F = cel("fazer");
  const OK = cel("ok");
  const comWhiz = (etapa, ligado) =>
    aqui === etapa ? cel("whiz", "nesta máquina") : ligado ? cel("whiz", "Actions") : ehProximo ? cel("voce", "próximo passo") : F;

  switch (s.stage) {
    case "done":
      return [OK, OK, OK, OK, OK, OK];
    case "backlog":
      return [ehProximo ? cel("voce", "próximo passo") : F, F, F, F, F, F];
    case "design-review":
      return [cel("voce", prNota(s.pr), prUrl(s.pr)), F, F, F, F, F];
    case "design-approved":
      return [OK, comWhiz("spec", whizSpec), F, F, F, F];
    case "spec-review":
      return [OK, cel("voce", prNota(s.pr), prUrl(s.pr)), F, F, F, F];
    case "ready-for-dev":
      return [OK, OK, comWhiz("dev", whiz), F, F, F];
    case "in-review": {
      const doWhiz = aqui === "dev" ? cel("whiz", "nesta máquina") : whiz && s.fromWhiz ? cel("whiz", "Actions") : null;
      const dev = cel("ok", prNota(s.pr), prUrl(s.pr));
      const testes = s.acceptanceTests === true ? OK
        : s.acceptanceTests === false ? doWhiz ?? cel("voce", `/fsf:testes ${s.number}`)
        : s.review ? OK : cel("fazer", "não verificado");
      const review = s.review?.bloqueia ? cel("bloq", s.pr?.number ? `PR #${s.pr.number}` : "", prUrl(s.pr))
        : s.review ? OK
        : doWhiz ?? (whiz ? cel("voce", `/fsf:whiz ${s.number} review`) : cel("voce", `/fsf:review ${s.pr?.number ?? ""}`.trim()));
      const merge = s.review && !s.review.bloqueia
        ? automerge ? cel("whiz", "merge automático", prUrl(s.pr)) : cel("voce", prNota(s.pr), prUrl(s.pr))
        : F;
      return [OK, OK, dev, testes, review, merge];
    }
    default:
      return [F, F, F, F, F, F];
  }
}

/** O que fazer nesta story: texto, comando para copiar, link do PR e o comando do Mr. Whiz nesta máquina (aqui). */
export function acaoDaStory(s, ctx = {}) {
  const { whiz = false, whizSpec = false, automerge = false, local = null, proximo = null, rodandoNoActions = false } = ctx;
  const n = s.number;
  const pr = s.pr?.number ? `PR #${s.pr.number}` : "PR";
  const url = s.pr?.url ?? null;
  const rodandoAqui = local?.story === n;
  // "Rodar aqui" (§5.1 do docs/painel.md): só quando não duplica trabalho. Com o modo local ocupado, o whiz-local.mjs
  // recusa outra story; com a story rodando no Actions, a mesma etapa rodaria duas vezes; review já liberado não se refaz.
  const aqui = local || rodandoNoActions ? null
    : s.stage === "ready-for-dev" || s.stage === "design-approved" ? `/fsf:whiz local ${n}`
    : s.stage === "in-review" && (!s.review || s.review.bloqueia) ? `/fsf:whiz local ${n} review`
    : null;
  const r = (texto, comando = null, link = null) => ({ texto, comando, url: link, aqui });

  if (rodandoAqui) return r(`O Mr. Whiz está rodando nesta máquina (etapa ${local.etapa}). Nada para você agora.`);
  if (proximo?.story === n) return r(proximo.reason, comandoDoProximo(proximo), proximo.pr?.url ?? url);
  switch (s.stage) {
    case "done":
      return { texto: "Concluída.", comando: null, url: null, aqui: null };
    case "backlog":
      return r("Ainda sem protótipo.", `/fsf:prototipo ${n}`);
    case "design-review":
      return r(`Revisar o protótipo e mergear o ${pr}.`, null, url);
    case "design-approved":
      return whizSpec
        ? r("O Mr. Whiz escreve a spec no Actions depois do merge do protótipo: acompanhe a aba Actions.")
        : r("Protótipo aprovado; falta a spec técnica.", `/fsf:spec ${n}`);
    case "spec-review":
      return r(`Revisar a spec (e o parecer do Mr. Whiz, se houver) e mergear o ${pr}.`, null, url);
    case "ready-for-dev":
      return whiz
        ? r("O Mr. Whiz roda dev, testes e review no Actions: acompanhe a aba Actions.")
        : r("Pronta para o dev.", `/fsf:dev ${n}`);
    case "in-review":
      if (s.review?.bloqueia) {
        return r(`O review apontou bloqueio no ${pr}: corrija no mesmo PR${whiz ? " ou peça a mudança comentando /whiz <o que mudar> no PR" : ""}.`, `/fsf:dev ${n}`, url);
      }
      if (s.review) {
        return automerge
          ? r(`O review liberou o ${pr} e o merge automático está ligado: o Mr. Whiz mergeia com o CI verde.`, null, url)
          : r(`O review liberou: revise o preview e mergeie o ${pr}.`, null, url);
      }
      if (s.acceptanceTests === false && !(whiz && s.fromWhiz)) return r(`O ${pr} ainda não tem testes de aceite.`, `/fsf:testes ${n}`, url);
      if (whiz && s.fromWhiz) return r(`O Mr. Whiz revisa o ${pr} no fim do job: acompanhe a aba Actions.`, null, url);
      return whiz ? r(`O ${pr} aguarda review.`, `/fsf:whiz ${n} review`, url) : r(`O ${pr} aguarda review.`, `/fsf:review ${s.pr?.number ?? ""}`.trim(), url);
    default:
      return r("Estado desconhecido.");
  }
}

/** Discovery, setup, PRD, backlog, design system e deploy: o que já entrou no branch padrão. */
export function fundacaoDoProduto(status) {
  const a = status.artifacts ?? {};
  const prox = status.next ?? {};
  return FUNDACAO.map(([chave, nome, comando]) => {
    const x = a[chave];
    const base = { chave, nome, comando };
    if (x?.merged) return { ...base, ...cel("ok") };
    if (x?.pendingPr) return { ...base, ...cel("voce", `PR #${x.pendingPr.number}`, prUrl(x.pendingPr)) };
    if (x?.pendingBranch) return { ...base, ...cel("voce", `branch ${x.pendingBranch}`) };
    if (prox.command === comando) return { ...base, ...cel("voce", "próximo passo") };
    return { ...base, ...cel("fazer") };
  });
}

export function normalizarExecucao(r) {
  const fim = { success: "sucesso", failure: "falha", timed_out: "falha", startup_failure: "falha", cancelled: "cancelada" };
  const estado = RODANDO.has(r.status) ? "rodando" : r.status === "completed" ? fim[r.conclusion] ?? "outro" : "outro";
  return { id: r.databaseId ?? null, estado, evento: r.event ?? null, titulo: r.displayTitle ?? "", url: r.url ?? null, criado: r.createdAt ?? null };
}

// A story da execução: só quando dá para saber. O evento issues (label ready-for-dev) leva o título da story; as
// execuções por workflow_dispatch e por comentário não dizem a story no título (fica para a P3, com um run-name).
function storyDaExecucao(r, stories) {
  if (r.evento !== "issues") return null;
  return stories.find((s) => s.title === r.titulo)?.number ?? null;
}

function separarEpico(titulo) {
  const m = /^\[([^\]]+)\]\s*(.*)$/.exec(titulo ?? "");
  return m ? { cap: m[1], titulo: m[2] } : { cap: null, titulo: titulo ?? "" };
}

/** O modelo que a página desenha. Puro: recebe a saída do status.mjs e as execuções do Mr. Whiz. */
export function montarPainel(status, execucoes = { disponivel: false, lista: [] }, agora = new Date()) {
  const ctx = contexto(status);
  const storiesBrutas = status.stories ?? [];
  const runs = (execucoes.lista ?? []).map((r) => {
    const e = r.estado ? r : normalizarExecucao(r);
    return { ...e, story: storyDaExecucao(e, storiesBrutas) };
  });
  const stories = storiesBrutas.map((s) => ({
    numero: s.number,
    titulo: s.title,
    epico: s.epic ?? null,
    stage: s.stage,
    pr: s.pr ? { number: s.pr.number, url: s.pr.url ?? null } : null,
    celulas: celulasDaStory(s, ctx).map((c, i) => ({ ...c, etapa: ETAPAS[i] })),
    acao: acaoDaStory(s, { ...ctx, rodandoNoActions: runs.some((r) => r.story === s.number && r.estado === "rodando") }),
    local: ctx.local?.story === s.number ? { etapa: ctx.local.etapa, inicio: ctx.local.inicio ?? null } : null,
    execucoes: runs.filter((r) => r.story === s.number).slice(0, 5),
  }));
  for (const s of stories) s.sessoes = acoesDaStory(s);

  const conhecidos = new Set((status.epics ?? []).map((e) => e.number));
  const grupo = (lista) => ({ total: lista.length, concluidas: lista.filter((s) => s.stage === "done").length });
  const epicos = (status.epics ?? []).map((e) => {
    const lista = stories.filter((s) => s.epico === e.number);
    return { numero: e.number, ...separarEpico(e.title), aberto: e.state !== "CLOSED", stories: lista, ...grupo(lista) };
  });
  const soltas = stories.filter((s) => s.epico == null || !conhecidos.has(s.epico));
  if (soltas.length) epicos.push({ numero: null, cap: null, titulo: "Sem épico", aberto: true, stories: soltas, ...grupo(soltas) });

  const fundacao = fundacaoDoProduto(status).map((f) => ({ ...f, sessao: acaoDaFundacao(f) }));
  const prox = ctx.proximo;
  const aguardando = [];
  if (prox && prox.action !== "wait") {
    const st = stories.find((s) => s.numero === prox.story);
    aguardando.push({ tipo: "Próximo passo", onde: st ? `#${st.numero} ${st.titulo}` : "Fundação", texto: prox.reason, comando: comandoDoProximo(prox), url: prox.pr?.url ?? null, story: prox.story ?? null });
  }
  for (const f of fundacao) {
    if (f.estado !== "voce" || f.comando === prox?.command) continue;
    aguardando.push({ tipo: "Gate", onde: `Fundação · ${f.nome}`, texto: `Revisar e mergear: ${f.nota}.`, comando: null, url: f.url ?? null, story: null });
  }
  for (const e of epicos) {
    for (const s of e.stories) {
      if (s.numero === prox?.story) continue;
      const bloq = s.celulas.find((c) => c.estado === "bloq");
      const voce = s.celulas.find((c) => c.estado === "voce");
      const c = bloq ?? voce;
      if (!c) continue;
      aguardando.push({ tipo: bloq ? "Bloqueado" : c.url ? "Gate" : "Comando", onde: `#${s.numero} ${s.titulo} · ${c.etapa}`, texto: s.acao.texto, comando: s.acao.comando, url: s.acao.url, story: s.numero });
    }
  }
  for (const a of status.avisos ?? []) aguardando.push({ tipo: "Aviso", onde: "Fábrica", texto: a, comando: null, url: null, story: null });

  return {
    versao: 2,
    atualizado: agora.toISOString(),
    produto: { nome: status.nome ?? null, pasta: basename(status.cwd ?? ""), branch: status.defaultBranch ?? null, github: status.github ?? null },
    whiz: {
      instalado: ctx.whiz, automerge: ctx.automerge, spec: ctx.whizSpec,
      local: ctx.local ? { story: ctx.local.story, etapa: ctx.local.etapa, inicio: ctx.local.inicio ?? null } : null,
      execucoesDisponiveis: Boolean(execucoes.disponivel),
      motivoSemExecucoes: execucoes.disponivel ? null : execucoes.motivo ?? null,
      rodandoNoActions: runs.filter((r) => r.estado === "rodando").length,
    },
    proximo: prox,
    etapas: ETAPAS,
    fundacao,
    epicos,
    aguardando,
    execucoes: runs.slice(0, 10),
  };
}

// --- Coleta (assíncrona: o servidor continua respondendo enquanto o git e o gh trabalham) ---

function executar(cmd, args, { cwd, env = process.env } = {}) {
  return new Promise((ok, falha) => {
    execFile(cmd, args, { cwd, env, maxBuffer: 32 * 1024 * 1024, encoding: "utf8" }, (erro, stdout, stderr) => {
      if (erro) {
        erro.stderr = stderr;
        falha(erro);
      } else ok(stdout);
    });
  });
}

export async function lerExecucoes(cwd, status, env = process.env) {
  if (env.FSF_RUNS_FIXTURE) return { disponivel: true, lista: JSON.parse(readFileSync(env.FSF_RUNS_FIXTURE, "utf8")) };
  if (status.github !== "ok") return { disponivel: false, lista: [], motivo: "sem GitHub" };
  if (!status.whiz) return { disponivel: false, lista: [], motivo: "Mr. Whiz não instalado no Actions" };
  try {
    const out = await executar("gh", ["run", "list", "--workflow", "fsf-whiz.yml", "--limit", "20", "--json", "databaseId,status,conclusion,event,displayTitle,createdAt,url"], { cwd, env });
    return { disponivel: true, lista: JSON.parse(out || "[]") };
  } catch (e) {
    return { disponivel: false, lista: [], motivo: `gh run list falhou: ${String(e.stderr || e.message).trim().slice(0, 300)}` };
  }
}

export async function carregarPainel(cwd, env = process.env) {
  let status;
  try {
    status = JSON.parse(await executar(process.execPath, [STATUS, cwd], { cwd, env }));
  } catch (e) {
    throw new Error(`status.mjs falhou: ${String(e.stderr || e.message).trim().slice(0, 1000)}`);
  }
  return montarPainel(status, await lerExecucoes(cwd, status, env));
}

// --- Servidor ---

const CABECALHOS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
};

function responder(res, codigo, corpo, tipo = "application/json; charset=utf-8") {
  res.writeHead(codigo, { ...CABECALHOS, "Content-Type": tipo });
  res.end(typeof corpo === "string" || Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo));
}

/**
 * O servidor do painel. carregar() devolve o modelo (montarPainel); o resultado fica em cache por validadeMs, e
 * ?atualizar força uma coleta nova. Só aceita Host (e Origin, quando vem) do próprio 127.0.0.1:porta: outro site
 * aberto no navegador não lê o painel, nem por DNS rebinding.
 *
 * Com sessoes (P2), aceita também POST nas rotas de sessão. Um POST só passa com Origin exatamente do painel, o
 * cabeçalho X-FSF-Token (um segredo aleatório por servidor, que só a própria página consegue ler em /api/sessoes) e
 * corpo JSON de até 64 KB: um site de fora não abre sessão nem roda comando, nem por formulário, nem por fetch.
 */
export function criarServidor({ carregar, pasta = PASTA_ESTATICA, validadeMs = VALIDADE_MS, sessoes = null, motor = () => estadoDoMotor(), token = randomBytes(24).toString("hex") } = {}) {
  let cache = null;
  let quando = 0;
  let emCurso = null;
  const obter = (forcar) => {
    if (!forcar && cache && Date.now() - quando < validadeMs) return Promise.resolve(cache);
    if (emCurso) return emCurso;
    emCurso = Promise.resolve()
      .then(() => carregar())
      .then(
        (painel) => {
          cache = { ok: true, painel };
          quando = Date.now();
          return cache;
        },
        (e) => ({ ok: false, erro: String(e?.message ?? e).slice(0, 2000) }),
      )
      .finally(() => {
        emCurso = null;
      });
    return emCurso;
  };

  const fluxos = new Set();
  const pararDeOuvir = sessoes?.assinarTudo((id, ev) => {
    const linha = `event: sessao\ndata: ${JSON.stringify({ id, ev })}\n\n`;
    for (const res of fluxos) res.write(linha);
  });

  const tokenOk = (recebido) => {
    const a = Buffer.from(String(recebido ?? ""));
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const LIMITE_CORPO = 64 * 1024;
  const grandeDemais = () => Object.assign(new Error("Corpo grande demais"), { codigo: 413 });
  const lerJson = (req) =>
    new Promise((ok, falha) => {
      if (Number(req.headers["content-length"] ?? 0) > LIMITE_CORPO) {
        req.resume();
        return falha(grandeDemais());
      }
      let tamanho = 0;
      let estourou = false;
      const partes = [];
      // Passou do limite: para de guardar e deixa o resto escoar, para a resposta 413 chegar a quem pediu.
      req.on("data", (d) => {
        tamanho += d.length;
        if (tamanho > LIMITE_CORPO) estourou = true;
        else partes.push(d);
      });
      req.on("end", () => {
        if (estourou) return falha(grandeDemais());
        try {
          ok(partes.length ? JSON.parse(Buffer.concat(partes).toString("utf8")) : {});
        } catch {
          falha(Object.assign(new Error("JSON inválido"), { codigo: 400 }));
        }
      });
      req.on("error", falha);
    });

  async function postDeSessao(req, res, caminho) {
    const corpo = await lerJson(req);
    if (caminho === "/api/sessoes") {
      const r = await obter(false);
      if (!r.ok) return responder(res, 502, r);
      const plano = planoDaSessao(corpo.alvo, r.painel, corpo.texto);
      if (!plano.ok) return responder(res, 400, plano);
      try {
        return responder(res, 200, await sessoes.abrir(plano));
      } catch (e) {
        return responder(res, 409, { ok: false, erro: String(e?.message ?? e).slice(0, 1000) });
      }
    }
    const m = /^\/api\/sessoes\/([0-9a-f-]{36})\/(mensagens|respostas|interromper|encerrar)$/.exec(caminho);
    if (!m) return responder(res, 404, { ok: false, erro: "Não encontrado" });
    const [, id, acao] = m;
    try {
      const r =
        acao === "mensagens" ? await sessoes.enviar(id, corpo.texto)
        : acao === "respostas" ? sessoes.responder(id, String(corpo.pedido ?? ""), corpo.decisao ?? {})
        : acao === "interromper" ? await sessoes.interromper(id)
        : sessoes.encerrar(id);
      return responder(res, r.ok ? 200 : 409, r);
    } catch (e) {
      return responder(res, 409, { ok: false, erro: String(e?.message ?? e).slice(0, 1000) });
    }
  }

  const server = createServer(async (req, res) => {
    const porta = server.address()?.port;
    const hosts = new Set([`127.0.0.1:${porta}`, `localhost:${porta}`]);
    if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) return responder(res, 403, { ok: false, erro: "Host não permitido" });
    const origem = req.headers.origin;
    const origemDoPainel = typeof origem === "string" && origem.startsWith("http://") && hosts.has(origem.slice(7).toLowerCase());
    if (origem && !origemDoPainel) return responder(res, 403, { ok: false, erro: "Origem não permitida" });
    if (req.headers["sec-fetch-site"] === "cross-site") return responder(res, 403, { ok: false, erro: "Pedido de outro site" });
    const url = new URL(req.url ?? "/", "http://painel.local");

    if (req.method === "POST" && sessoes && url.pathname.startsWith("/api/sessoes")) {
      if (!origemDoPainel) return responder(res, 403, { ok: false, erro: "Origem obrigatória" });
      if (!tokenOk(req.headers["x-fsf-token"])) return responder(res, 403, { ok: false, erro: "Token inválido" });
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return responder(res, 415, { ok: false, erro: "Só JSON" });
      try {
        return await postDeSessao(req, res, url.pathname);
      } catch (e) {
        return responder(res, e.codigo ?? 500, { ok: false, erro: String(e?.message ?? e).slice(0, 500) });
      }
    }
    if (req.method !== "GET" && req.method !== "HEAD") return responder(res, 405, { ok: false, erro: "Método não permitido" });

    if (url.pathname === "/api/saude") return responder(res, 200, { ok: true });
    if (url.pathname === "/api/painel") {
      const r = await obter(url.searchParams.has("atualizar"));
      return responder(res, r.ok ? 200 : 502, r);
    }
    if (url.pathname === "/api/sessoes") {
      if (!sessoes) return responder(res, 200, { ok: true, disponivel: false, sessoes: [] });
      return responder(res, 200, { ok: true, disponivel: true, motor: motor(), token, sessoes: sessoes.lista() });
    }
    const unica = /^\/api\/sessoes\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (unica && sessoes) {
      const sessao = sessoes.lista().find((x) => x.id === unica[1]);
      if (!sessao) return responder(res, 404, { ok: false, erro: "Sessão desconhecida" });
      return responder(res, 200, { ok: true, sessao, eventos: await sessoes.eventos(unica[1]) });
    }
    if (url.pathname === "/api/eventos" && sessoes) {
      res.writeHead(200, { ...CABECALHOS, "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" });
      res.write(": painel\n\n");
      fluxos.add(res);
      const batida = setInterval(() => res.write(": batida\n\n"), 25_000);
      req.on("close", () => {
        clearInterval(batida);
        fluxos.delete(res);
      });
      return undefined;
    }
    const estatico = ESTATICOS[url.pathname];
    if (!estatico) return responder(res, 404, { ok: false, erro: "Não encontrado" });
    try {
      return responder(res, 200, readFileSync(join(pasta, estatico[0])), estatico[1]);
    } catch {
      return responder(res, 500, { ok: false, erro: `Falta ${estatico[0]} no plugin` });
    }
  });
  server.on("close", () => {
    pararDeOuvir?.();
    for (const res of fluxos) res.end();
    fluxos.clear();
  });
  return server;
}

function escutar(server, porta) {
  return new Promise((ok, falha) => {
    const tentar = (p, resta) => {
      const erro = (e) => {
        server.off("listening", pronto);
        if (e.code === "EADDRINUSE" && resta > 0) tentar(resta === 1 ? 0 : p + 1, resta - 1);
        else falha(e);
      };
      const pronto = () => {
        server.off("error", erro);
        ok(server.address().port);
      };
      server.once("error", erro);
      server.once("listening", pronto);
      server.listen(p, "127.0.0.1");
    };
    tentar(porta, 10);
  });
}

const caminhoServidor = (cwd) => join(resolve(cwd), ARQUIVO);

function lerServidor(cwd) {
  try {
    return JSON.parse(readFileSync(caminhoServidor(cwd), "utf8"));
  } catch {
    return null;
  }
}

function vivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/** O servidor deste produto, se está de pé e responde; senão null. */
export async function servidorVivo(cwd) {
  const s = lerServidor(cwd);
  if (!s?.url || !Number.isInteger(s.pid) || !vivo(s.pid)) return null;
  try {
    const r = await fetch(new URL("api/saude", s.url), { signal: AbortSignal.timeout(1500) });
    return r.ok ? s : null;
  } catch {
    return null;
  }
}

function abrirNavegador(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  try {
    const p = spawn(cmd, args, { detached: true, stdio: "ignore" });
    p.on("error", () => {});
    p.unref();
  } catch {
    // Sem navegador para abrir (servidor, container): o endereço já foi impresso.
  }
}

const saida = (obj, codigo = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = codigo;
};

async function servir(cwd, { porta = PORTA_PADRAO, abrir = false } = {}) {
  const existente = await servidorVivo(cwd);
  if (existente) {
    if (abrir) abrirNavegador(existente.url);
    return saida({ ok: true, url: existente.url, pid: existente.pid, jaRodando: true });
  }
  // As sessões (P2) existem sempre; o motor (o Agent SDK) só é carregado quando a pessoa abre a primeira.
  const sessoes = new Sessoes({ cwd: resolve(cwd), carregarSdk: () => carregarSdk(), pluginRoot: dirname(AQUI) });
  const server = criarServidor({ carregar: () => carregarPainel(cwd), sessoes });
  const p = await escutar(server, porta);
  const url = `http://127.0.0.1:${p}/`;
  const arquivo = caminhoServidor(cwd);
  mkdirSync(dirname(arquivo), { recursive: true });
  writeFileSync(arquivo, `${JSON.stringify({ url, pid: process.pid, porta: p, inicio: new Date().toISOString() }, null, 2)}\n`);
  const limpar = () => {
    if (lerServidor(cwd)?.pid === process.pid) rmSync(arquivo, { force: true });
  };
  process.on("exit", () => {
    sessoes.fecharTudo();
    limpar();
  });
  for (const sinal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sinal, () => process.exit(0));
  saida({ ok: true, url, pid: process.pid, jaRodando: false });
  if (abrir) abrirNavegador(url);
}

async function endereco(cwd, { esperarMs = 20_000 } = {}) {
  const ate = Date.now() + esperarMs;
  for (;;) {
    const s = await servidorVivo(cwd);
    if (s) return saida({ ok: true, url: s.url, pid: s.pid, motorInstalado: estadoDoMotor().instalado });
    if (Date.now() >= ate) return saida({ ok: false, error: `O painel não respondeu em ${esperarMs / 1000} s. Veja a saída do node painel.mjs servir.` }, 1);
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function parar(cwd) {
  // Só encerra o processo que responde como o painel: o pid do arquivo pode ter sido reaproveitado por outro programa.
  const s = await servidorVivo(cwd);
  if (!s) {
    if (existsSync(caminhoServidor(cwd))) rmSync(caminhoServidor(cwd), { force: true });
    return saida({ ok: true, parado: false, motivo: "O painel não estava rodando." });
  }
  process.kill(s.pid, "SIGTERM");
  return saida({ ok: true, parado: true, pid: s.pid });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  const COMANDOS = ["servir", "json", "endereco", "parar", "motor"];
  const [primeiro, segundo] = args._;
  const comando = COMANDOS.includes(primeiro) ? primeiro : "servir";
  const cwd = resolve((comando === "motor" ? "." : COMANDOS.includes(primeiro) ? segundo : primeiro) ?? ".");
  const porta = args.porta === undefined ? PORTA_PADRAO : Number(args.porta);
  const executarComando = {
    servir: () => servir(cwd, { porta, abrir: Boolean(args.abrir) }),
    json: async () => saida(await carregarPainel(cwd)),
    endereco: () => endereco(cwd),
    parar: () => parar(cwd),
    // motor não tem diretório: o segundo argumento é a ação ("instalar"); sem ele, só o estado.
    motor: async () => {
      if (segundo === undefined) return saida({ ok: true, ...estadoDoMotor() });
      if (segundo !== "instalar") return saida({ ok: false, error: `Use: painel.mjs motor [instalar] (recebi ${segundo})` }, 1);
      const r = instalarMotor();
      return saida(r, r.ok ? 0 : 1);
    },
  }[comando];
  if (!Number.isInteger(porta) || porta < 0 || porta > 65535) saida({ ok: false, error: `--porta inválida: ${args.porta}` }, 1);
  else executarComando().catch((e) => saida({ ok: false, error: String(e?.message ?? e) }, 1));
}
