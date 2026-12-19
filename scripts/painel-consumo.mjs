// Consumo da semana no painel: quanto as sessões do painel e o Mr. Whiz no Actions custaram nos últimos 7 dias,
// separado por produto e por etapa. Só o que dá para ler, sem estimar:
//
// - Sessões do painel (Agent SDK): o total_cost_usd de cada resultado. Ele é acumulado por sessão, então cada turno
//   grava a diferença para o total anterior (custoDoTurno, em painel-sessoes.mjs).
// - Mr. Whiz no Actions: o log de cada execução terminada traz o resultado de cada sessão do Claude ("total_cost_usd",
//   "num_turns", "duration_ms") logo depois do marcador do passo (id=<passo>.run). Execução terminada não muda: o
//   log é lido uma vez e o resultado fica guardado.
// - Limite semanal da assinatura: o Claude Code não tem uma leitura estável dele. O painel só mostra o que uma sessão
//   do painel recebeu num rate_limit_event, com a hora em que viu. O evento chega a cada turno com o login da
//   assinatura; a janela do aviso vem em rateLimitType, e as outras (five_hour, seven_day…) em unifiedWindows, um campo
//   que os tipos do SDK 0.3.353 não declaram: lido só quando vem, sem quebrar quando some.
//
// Os números são estimativas do próprio Claude Code (total_cost_usd), não a fatura. O registro é um só para a máquina
// (todos os produtos), na pasta de cache do usuário: <cache>/fsf/painel/consumo.json, ou FSF_PAINEL_CONSUMO.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pastaDeCache } from "./painel-motor.mjs";

export const DIAS = 7;
// Guarda um pouco mais que a semana: quem abre o painel depois de uns dias ainda vê a semana inteira.
export const RETER_DIAS = 35;
const DIA_MS = 24 * 60 * 60 * 1000;

export function arquivoDoConsumo(env = process.env, plataforma = process.platform) {
  return env.FSF_PAINEL_CONSUMO || join(pastaDeCache(env, plataforma), "painel", "consumo.json");
}

// O passo do fsf-whiz.yml (o id) → a etapa. As rodadas de achados rodam no passo do dev (ou do ajuste da spec).
export const ETAPA_DO_PASSO = { dev: "Dev", testes: "Testes", review: "Review", spec: "Spec", ajuste_spec: "Spec", ajuste_prototipo: "Protótipo" };
export const ETAPA_SEM_PASSO = "Mr. Whiz (passo desconhecido)";

// A ordem das etapas na tabela: a da fábrica.
export const ORDEM_DAS_ETAPAS = ["Discovery", "Setup", "PRD", "Backlog", "Design system", "Protótipo", "Spec", "Dev", "Testes", "Review", "Dev, testes e review", "Deploy"];

/**
 * As sessões do Claude de uma execução do Mr. Whiz, a partir do log (gh run view --log). Devolve
 * [{ passo, etapa, custo, turnos, duracaoMs }], uma por passo do Claude que chegou ao fim.
 */
export function custosDoLog(log) {
  const porPasso = new Map();
  const soltas = [];
  let passo = null;
  let turnos = null;
  let duracaoMs = null;
  for (const linha of String(log ?? "").split(/\r?\n/)) {
    const inicio = /##\[start-action [^\]]*;id=([A-Za-z0-9_-]+)\.run\]/.exec(linha);
    if (inicio) {
      passo = inicio[1];
      turnos = null;
      duracaoMs = null;
      continue;
    }
    const d = /"duration_ms":\s*(\d+)/.exec(linha);
    if (d) duracaoMs = Number(d[1]);
    const t = /"num_turns":\s*(\d+)/.exec(linha);
    if (t) turnos = Number(t[1]);
    const c = /"total_cost_usd":\s*(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/.exec(linha);
    if (!c) continue;
    const custo = Number(c[1]);
    if (!Number.isFinite(custo) || custo < 0) continue;
    const reg = { passo, etapa: passo ? ETAPA_DO_PASSO[passo] ?? passo : ETAPA_SEM_PASSO, custo, turnos, duracaoMs };
    // O mesmo passo só roda uma vez por execução: se o resultado aparecer duas vezes no log, vale o último.
    if (passo) porPasso.set(passo, reg);
    else soltas.push(reg);
  }
  return [...porPasso.values(), ...soltas];
}

const numero = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const janela = (tipo, x) => ({
  tipo,
  status: typeof x?.status === "string" ? x.status : null,
  utilizacao: numero(x?.utilization),
  renova: numero(x?.resetsAt) != null ? new Date(x.resetsAt * 1000).toISOString() : null,
});

/**
 * As janelas de limite de um rate_limit_event: as de unifiedWindows (quando vêm) e a do próprio aviso
 * (rateLimitType), que só entra quando unifiedWindows não trouxe essa janela.
 */
export function janelasDoLimite(info) {
  const lista = [];
  const unificadas = info?.unifiedWindows;
  if (unificadas && typeof unificadas === "object") {
    for (const [tipo, x] of Object.entries(unificadas)) if (/^[a-z_]{1,40}$/.test(tipo) && x && typeof x === "object") lista.push(janela(tipo, x));
  }
  const tipo = typeof info?.rateLimitType === "string" ? info.rateLimitType : null;
  if (tipo && !lista.some((j) => j.tipo === tipo)) lista.push(janela(tipo, info));
  return lista;
}

const vazio = () => ({ versao: 1, turnos: [], execucoes: {}, totais: {}, limites: {} });

/** O registro do consumo. agora: () => Date (os testes fixam o relógio). */
export class Consumo {
  constructor({ arquivo = arquivoDoConsumo(), agora = () => new Date() } = {}) {
    this.arquivo = arquivo;
    this.agora = agora;
  }

  dados() {
    try {
      const d = JSON.parse(readFileSync(this.arquivo, "utf8"));
      if (!d || typeof d !== "object") return vazio();
      return { ...vazio(), ...d };
    } catch {
      return vazio();
    }
  }

  // Lê o arquivo de novo logo antes de gravar: outro painel (de outro produto) pode ter gravado no meio.
  #mudar(fn) {
    const d = this.dados();
    fn(d);
    const limite = this.agora().getTime() - RETER_DIAS * DIA_MS;
    d.turnos = d.turnos.filter((t) => Date.parse(t.em) >= limite);
    for (const [id, x] of Object.entries(d.execucoes)) if (!(Date.parse(x.em) >= limite)) delete d.execucoes[id];
    for (const [id, x] of Object.entries(d.totais)) if (!(Date.parse(x.em) >= limite)) delete d.totais[id];
    mkdirSync(dirname(this.arquivo), { recursive: true });
    const tmp = `${this.arquivo}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(d)}\n`);
    renameSync(tmp, this.arquivo);
  }

  /** O último total acumulado visto de uma sessão (para o custo do próximo turno). */
  ultimoTotal(sessao) {
    return Number(this.dados().totais[sessao]?.total) || 0;
  }

  registrarTurno({ sessao, pasta, produto = null, etapa, story = null, custo, total }) {
    if (!(typeof custo === "number" && Number.isFinite(custo) && custo >= 0)) return;
    const em = this.agora().toISOString();
    this.#mudar((d) => {
      if (custo > 0) d.turnos.push({ em, origem: "painel", sessao, pasta, produto, etapa, story, custo });
      if (typeof total === "number") d.totais[sessao] = { total, em };
    });
  }

  /** O que um rate_limit_event trouxe: guarda o mais recente de cada janela (five_hour, seven_day, …). */
  registrarLimite(info) {
    const janelas = janelasDoLimite(info);
    if (!janelas.length) return;
    const visto = this.agora().toISOString();
    this.#mudar((d) => {
      for (const { tipo, ...j } of janelas) d.limites[tipo] = { ...j, visto };
    });
  }

  temExecucao(id) {
    return Object.hasOwn(this.dados().execucoes, String(id));
  }

  registrarExecucao(id, { em, pasta, produto = null, story = null, sessoes = [] }) {
    this.#mudar((d) => {
      d.execucoes[String(id)] = { em, pasta, produto, story, sessoes };
    });
  }
}

const somar = (lista) => Math.round(lista.reduce((a, x) => a + x.custo, 0) * 1e6) / 1e6;
const posicao = (etapa) => {
  const i = ORDEM_DAS_ETAPAS.indexOf(etapa);
  return i === -1 ? ORDEM_DAS_ETAPAS.length : i;
};

// A utilização vem de 0 a 1 ou de 0 a 100, conforme a versão: abaixo de 1 é fração.
export function porcentagem(utilizacao) {
  if (typeof utilizacao !== "number" || !Number.isFinite(utilizacao)) return null;
  return Math.round((utilizacao <= 1 ? utilizacao * 100 : utilizacao) * 10) / 10;
}

/**
 * O consumo dos últimos 7 dias para a página: por produto (o deste painel primeiro) e, dentro dele, por etapa, com a
 * parte das sessões do painel e a do Actions. produto: o nome do produto deste painel.
 */
export function consumoDaSemana(dados, { agora = new Date(), produto = null, dias = DIAS } = {}) {
  const desde = new Date(agora.getTime() - dias * DIA_MS);
  const naSemana = (em) => Date.parse(em) >= desde.getTime() && Date.parse(em) <= agora.getTime() + 60_000;
  const nomeDe = (x) => x.produto || (x.pasta ? basename(x.pasta) : "Sem produto");
  const linhas = [];
  for (const t of dados?.turnos ?? []) {
    if (naSemana(t.em)) linhas.push({ produto: nomeDe(t), etapa: t.etapa || "Outra", origem: "painel", custo: Number(t.custo) || 0 });
  }
  let execucoes = 0;
  for (const x of Object.values(dados?.execucoes ?? {})) {
    if (!naSemana(x.em)) continue;
    execucoes++;
    for (const s of x.sessoes ?? []) linhas.push({ produto: nomeDe(x), etapa: s.etapa || ETAPA_SEM_PASSO, origem: "actions", custo: Number(s.custo) || 0 });
  }
  const produtos = new Map();
  for (const l of linhas) {
    if (!produtos.has(l.produto)) produtos.set(l.produto, []);
    produtos.get(l.produto).push(l);
  }
  const lista = [...produtos.entries()].map(([nome, ls]) => {
    const etapas = new Map();
    for (const l of ls) {
      if (!etapas.has(l.etapa)) etapas.set(l.etapa, []);
      etapas.get(l.etapa).push(l);
    }
    return {
      produto: nome,
      atual: nome === produto,
      total: somar(ls),
      painel: somar(ls.filter((l) => l.origem === "painel")),
      actions: somar(ls.filter((l) => l.origem === "actions")),
      etapas: [...etapas.entries()]
        .map(([etapa, e]) => ({ etapa, total: somar(e), painel: somar(e.filter((l) => l.origem === "painel")), actions: somar(e.filter((l) => l.origem === "actions")) }))
        .sort((a, b) => posicao(a.etapa) - posicao(b.etapa) || a.etapa.localeCompare(b.etapa)),
    };
  });
  lista.sort((a, b) => Number(b.atual) - Number(a.atual) || b.total - a.total);
  // Uma janela que já renovou não diz mais nada sobre esta semana.
  const limites = Object.entries(dados?.limites ?? {})
    .filter(([, l]) => !(l.renova && Date.parse(l.renova) < agora.getTime()))
    .map(([tipo, l]) => ({ tipo, status: l.status ?? null, porcentagem: porcentagem(l.utilizacao), renova: l.renova ?? null, visto: l.visto ?? null }));
  return {
    desde: desde.toISOString(),
    ate: agora.toISOString(),
    dias,
    total: somar(linhas),
    painel: somar(linhas.filter((l) => l.origem === "painel")),
    actions: somar(linhas.filter((l) => l.origem === "actions")),
    execucoes,
    produtos: lista,
    limites,
  };
}
