// Sessões do painel (P2 do docs/painel.md, §5): a sessão do Claude Code de uma etapa com uma pessoa no loop, aberta
// e continuada a partir do card, pelo Claude Agent SDK (o motor, D2). Uma sessão por story e etapa (small batch).
//
// - Só as etapas de conversa abrem sessão: as da fundação (discovery, setup, PRD, backlog, design system, deploy) e o
//   protótipo da story. Spec, dev, testes e review são do Mr. Whiz (§5.1).
// - "Pedir mudança" num PR aberto da story roda a etapa com --pedido, como o comentário /whiz no Actions: o texto da
//   pessoa vai para .fsf/pedido.md, citado, e a skill segue instrucoes/pedido-no-pr.md.
// - O comando de cada sessão sai de uma lista fixa (planoDaSessao), nunca do navegador.
// - As permissões e as perguntas (AskUserQuestion) da sessão esperam a resposta da pessoa no painel (canUseTool).
// - O vínculo sessão → card fica em .fsf/painel/sessoes.json, fora do git. A conversa fica nos .jsonl do Claude Code.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const ARQUIVO_SESSOES = join(".fsf", "painel", "sessoes.json");
// A preferência do produto (o modo de permissão das sessões): também fora do git, junto do vínculo das sessões.
export const ARQUIVO_PREFERENCIAS = join(".fsf", "painel", "preferencias.json");

// Os modos de permissão que a pessoa escolhe no painel (o permissionMode do SDK). O padrão continua "default": cada
// comando fora do que já está liberado pede permissão no painel. Nos outros modos, o que ainda pedir permissão
// (o classificador do auto em dúvida, um comando no acceptEdits) aparece no painel do mesmo jeito.
export const MODO_PADRAO = "default";
export const MODOS = {
  default: { rotulo: "Perguntar", descricao: "Cada comando que não está liberado pede a sua permissão aqui." },
  acceptEdits: { rotulo: "Aceitar edições", descricao: "Cria e edita arquivos sem perguntar; os outros comandos ainda pedem permissão." },
  auto: { rotulo: "Auto", descricao: "Um classificador aprova ou nega cada comando e só pergunta quando não sabe decidir." },
};
export const ehModo = (m) => typeof m === "string" && Object.hasOwn(MODOS, m);
// O Mr. Whiz local (P3) roda quatro subagentes numa sessão, cada um com dezenas de ferramentas: cabe uma execução.
export const LIMITE_EVENTOS = 1500;
export const LIMITE_TEXTO = 6000;

// As etapas da fundação que são conversa, com o comando da skill. A chave é a do status.mjs (artifacts).
export const FUNDACAO_COM_PESSOA = {
  discovery: "/fsf:discovery",
  app: "/fsf:setup",
  prd: "/fsf:prd",
  backlog: "/fsf:backlog",
  designSystem: "/fsf:design-system",
  deploy: "/fsf:deploy",
};

// O PR aberto de cada estágio e a etapa que atende um pedido de mudança nele (a mesma tabela do /fsf:whiz).
export const PEDIDO_POR_ESTAGIO = { "design-review": "prototipo", "spec-review": "spec", "in-review": "dev" };

// Estados de uma sessão. "sua-vez", "permissao" e "pergunta" entram em "Aguardando você".
export const ESPERANDO_VOCE = new Set(["sua-vez", "permissao", "pergunta"]);

/**
 * O que dá para fazer com sessão numa story: abrir o protótipo, pedir mudança no PR aberto e (P3) rodar o Mr. Whiz
 * nesta máquina. O comando do Mr. Whiz é o "Rodar aqui" que o painel já calculou (acaoDaStory, em painel.mjs): só
 * aparece quando não duplica trabalho (nada rodando no Actions nem no modo local, review ainda não liberado).
 */
export function acoesDaStory(s) {
  const acoes = [];
  const aqui = s.acao?.aqui;
  if (aqui === `/fsf:whiz local ${s.numero}` || aqui === `/fsf:whiz local ${s.numero} review`) {
    acoes.push({ acao: "whiz", rotulo: aqui.endsWith(" review") ? "Revisar de novo nesta máquina (Mr. Whiz)" : "Rodar o Mr. Whiz nesta máquina", comando: aqui });
  }
  if (s.stage === "backlog" || s.stage === "design-review") {
    acoes.push({ acao: "prototipo", rotulo: s.stage === "backlog" ? "Abrir sessão do protótipo" : "Sessão do protótipo", comando: `/fsf:prototipo ${s.numero}` });
  }
  const etapa = PEDIDO_POR_ESTAGIO[s.stage];
  if (etapa && s.pr?.number) {
    acoes.push({ acao: "pedido", rotulo: `Pedir mudança no PR #${s.pr.number}`, comando: `/fsf:${etapa} ${s.numero} --pedido`, pr: s.pr.number, precisaTexto: true });
  }
  return acoes;
}

/** A sessão da etapa da fundação, quando ela é conversa e ainda não entrou no branch padrão. */
export function acaoDaFundacao(f) {
  const comando = FUNDACAO_COM_PESSOA[f.chave];
  if (!comando || f.estado === "ok") return null;
  return { acao: "abrir", rotulo: `Abrir sessão do ${f.nome}`, comando };
}

const storiesDoPainel = (painel) => (painel?.epicos ?? []).flatMap((e) => e.stories ?? []);

function limparTexto(texto) {
  return String(texto ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

/**
 * O que rodar para um alvo vindo do navegador, conferido contra o painel atual. Devolve { ok, chave, titulo, comando,
 * alvo, pedido? } ou { ok: false, erro }. O navegador só escolhe o alvo; o comando é sempre um destes.
 */
export function planoDaSessao(alvo, painel, texto = "") {
  const t = limparTexto(texto);
  if (t.length > LIMITE_TEXTO) return { ok: false, erro: `Texto longo demais (máximo ${LIMITE_TEXTO} caracteres).` };
  if (alvo?.tipo === "fundacao") {
    const f = (painel?.fundacao ?? []).find((x) => x.chave === alvo.chave);
    const a = f && acaoDaFundacao(f);
    if (!a) return { ok: false, erro: "Esta etapa da fundação não abre sessão agora." };
    return { ok: true, chave: `fundacao:${f.chave}`, titulo: `${f.nome} (fundação)`, comando: t ? `${a.comando} ${t.replace(/\n+/g, " ")}` : a.comando, alvo: { tipo: "fundacao", chave: f.chave } };
  }
  if (alvo?.tipo === "story" && Number.isInteger(alvo.story)) {
    const s = storiesDoPainel(painel).find((x) => x.numero === alvo.story);
    if (!s) return { ok: false, erro: `A story #${alvo.story} não está no painel.` };
    const a = acoesDaStory(s).find((x) => x.acao === alvo.acao);
    if (!a) return { ok: false, erro: `A story #${s.numero} não aceita "${alvo.acao}" no estágio ${s.stage}.` };
    if (a.acao === "pedido") {
      if (!t) return { ok: false, erro: "Escreva o que mudar." };
      return { ok: true, chave: `story:${s.numero}:pedido:${Date.now()}`, titulo: `#${s.numero} ${s.titulo}: pedido de mudança no PR #${a.pr}`, comando: a.comando, alvo: { tipo: "story", story: s.numero, acao: "pedido" }, pedido: { pr: a.pr, texto: t } };
    }
    if (a.acao === "whiz") {
      // Uma por story e estágio: a spec e o dev da mesma story são execuções diferentes do Mr. Whiz.
      return { ok: true, chave: `story:${s.numero}:whiz:${s.stage}`, titulo: `#${s.numero} ${s.titulo}: Mr. Whiz nesta máquina`, comando: a.comando, alvo: { tipo: "story", story: s.numero, acao: "whiz" } };
    }
    return { ok: true, chave: `story:${s.numero}:prototipo`, titulo: `#${s.numero} ${s.titulo}: protótipo`, comando: a.comando, alvo: { tipo: "story", story: s.numero, acao: "prototipo" } };
  }
  return { ok: false, erro: "Alvo de sessão desconhecido." };
}

/** O .fsf/pedido.md de um pedido feito pelo painel: o mesmo formato do Mr. Whiz, com o texto da pessoa citado. */
export function pedidoEmMarkdown({ pr, texto }) {
  const citado = limparTexto(texto).split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");
  return [`# Pedido de mudança no PR #${pr}`, "", "Pedido feito pela pessoa no painel da fábrica, nesta máquina.", "", citado, ""].join("\n");
}

// --- Fila de mensagens para o prompt em streaming do SDK ---

class Fila {
  #itens = [];
  #esperando = null;
  #fim = false;
  push(item) {
    if (this.#fim) return false;
    if (this.#esperando) {
      const r = this.#esperando;
      this.#esperando = null;
      r({ value: item, done: false });
    } else this.#itens.push(item);
    return true;
  }
  end() {
    this.#fim = true;
    if (this.#esperando) {
      const r = this.#esperando;
      this.#esperando = null;
      r({ value: undefined, done: true });
    }
  }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.#itens.length) return Promise.resolve({ value: this.#itens.shift(), done: false });
        if (this.#fim) return Promise.resolve({ value: undefined, done: true });
        return new Promise((r) => (this.#esperando = r));
      },
      return: () => {
        this.end();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}

const mensagemDoUsuario = (texto) => ({ type: "user", message: { role: "user", content: texto }, parent_tool_use_id: null });

const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Os caminhos absolutos que se repetem em quase toda chamada, encurtados para o resumo: a pasta do produto some (o
 * caminho fica relativo a ela) e a raiz do plugin vira "<plugin>/". Aceita / e \ e ignora maiúsculas (Windows). No
 * celular, "node C:/…/worktrees/x/scripts/sync.mjs ." ocupava quatro linhas por chamada. raizes: { cwd, plugin }.
 */
export function encurtarCaminhos(texto, raizes = {}) {
  let s = String(texto ?? "");
  for (const [raiz, por] of [
    [raizes?.plugin, "<plugin>/"],
    [raizes?.cwd, ""],
  ]) {
    const caminho = String(raiz ?? "");
    const partes = caminho.split(/[\\/]+/).filter(Boolean);
    if (partes.length < 2) continue;
    // Começa numa fronteira (não no meio de outro caminho) e precisa de um separador depois da pasta.
    const inicio = /^[\\/]/.test(caminho) ? "[\\\\/]+" : "";
    s = s.replace(new RegExp(`(?<![\\w.\\\\/-])${inicio}${partes.map(escaparRegex).join("[\\\\/]+")}[\\\\/]+`, "gi"), por);
  }
  return s;
}

// O resumo de uma chamada de ferramenta para a página: só texto curto, nunca o input inteiro.
export function resumoDaFerramenta(nome, input = {}, raizes = null) {
  const corte = (v, n = 160) => {
    const s = encurtarCaminhos(v, raizes ?? {}).replace(/\s+/g, " ").trim();
    return s.length > n ? `${s.slice(0, n - 1)}…` : s;
  };
  switch (nome) {
    case "Bash":
    case "PowerShell":
      return corte(input.command);
    case "Read":
    case "Write":
    case "Edit":
    case "NotebookEdit":
      return corte(input.file_path ?? input.notebook_path);
    case "Glob":
    case "Grep":
      return corte(input.pattern);
    case "WebFetch":
      return corte(input.url);
    case "WebSearch":
      return corte(input.query);
    case "Skill":
      return corte(input.skill ?? input.command);
    case "ToolSearch":
      return corte(input.query);
    case "AskUserQuestion": {
      const qs = Array.isArray(input.questions) ? input.questions : [];
      const primeira = qs[0]?.header || qs[0]?.question || "";
      return corte(`${qs.length} ${qs.length === 1 ? "pergunta" : "perguntas"}${primeira ? `: ${primeira}` : ""}`);
    }
    case "Agent":
    case "Task":
      return corte(input.description);
    default:
      return corte(Object.keys(input).slice(0, 4).join(", "));
  }
}

export const LIMITE_DETALHE = 4000;

function cortar(texto, limite = LIMITE_DETALHE) {
  const s = String(texto ?? "");
  return s.length > limite ? `${s.slice(0, limite)}\n… (${s.length - limite} caracteres cortados)` : s;
}

// A entrada de uma ferramenta para abrir no detalhe: o comando ou o JSON, cortado.
export function entradaDaFerramenta(nome, input = {}) {
  if ((nome === "Bash" || nome === "PowerShell") && typeof input?.command === "string") return cortar(input.command);
  try {
    return cortar(JSON.stringify(input ?? {}, null, 2));
  } catch {
    return "";
  }
}

// O resultado de uma ferramenta (bloco tool_result): só o texto, cortado.
export function textoDoResultado(conteudo) {
  if (typeof conteudo === "string") return cortar(conteudo);
  if (!Array.isArray(conteudo)) return "";
  return cortar(
    conteudo
      .map((c) => (c?.type === "text" ? String(c.text ?? "") : c?.type === "image" ? "[imagem]" : ""))
      .filter(Boolean)
      .join("\n"),
  );
}

// O resultado da ferramenta Agent é o relatório final do subagente, embrulhado pelo Claude Code: uma moldura
// ("[Subagent hand-back] … The report follows:"), o relatório com cada linha recuada em dois espaços e, depois, linhas
// na coluna zero (agentId, <usage>). Devolve { texto, ferramentas, duracaoMs, tokens } ou null quando não é um relatório.
export const LIMITE_RELATORIO = 20000;
export function relatorioDoSubagente(bruto) {
  const s = String(bruto ?? "").replace(/\r\n?/g, "\n");
  const inicio = /\[Subagent hand-back\][^\n]*\n/.exec(s);
  if (!inicio) return null;
  const linhas = s.slice(inicio.index + inicio[0].length).split("\n");
  const corpo = [];
  let i = 0;
  // O relatório acaba na primeira linha que não está recuada (a moldura recua todas as dele).
  for (; i < linhas.length && (linhas[i] === "" || linhas[i].startsWith("  ")); i++) corpo.push(linhas[i].slice(2));
  const resto = linhas.slice(i).join("\n");
  const num = (re) => {
    const m = re.exec(resto);
    return m ? Number(m[1]) : null;
  };
  return {
    texto: cortar(corpo.join("\n").trim(), LIMITE_RELATORIO),
    ferramentas: num(/tool_uses:\s*(\d+)/),
    duracaoMs: num(/duration_ms:\s*(\d+)/),
    tokens: num(/subagent_tokens:\s*(\d+)/),
  };
}

function textoBrutoDoResultado(conteudo) {
  if (typeof conteudo === "string") return conteudo;
  if (!Array.isArray(conteudo)) return "";
  return conteudo.map((c) => (c?.type === "text" ? String(c.text ?? "") : "")).join("\n");
}

// Os blocos de uma mensagem (do SDK ao vivo ou do histórico) viram eventos da página.
// Ao vivo, as mensagens "user" do SDK só trazem resultados de ferramenta: o texto da
// pessoa já virou evento quando ela enviou (textoDaPessoa: false). pai: o id da chamada
// do Agent quando a mensagem é de um subagente; a página aninha os eventos dentro dela.
// No .jsonl (o histórico de uma sessão parada), o comando que abriu a sessão fica com as marcas do Claude Code
// (<command-message>, <command-name>, <command-args>). A página mostra o que a pessoa escreveu: o comando e os argumentos.
export function textoDoComando(texto) {
  const s = String(texto ?? "");
  const nome = /<command-name>([\s\S]*?)<\/command-name>/.exec(s);
  if (!nome) return s;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(s);
  return [nome[1].trim(), args?.[1].trim()].filter(Boolean).join(" ");
}

export function eventosDaMensagem(tipo, message, { textoDaPessoa = true, pai = null, raizes = null } = {}) {
  const blocos = typeof message?.content === "string" ? [{ type: "text", text: message.content }] : Array.isArray(message?.content) ? message.content : [];
  const eventos = [];
  for (const b of blocos) {
    if (b?.type === "text" && String(b.text ?? "").trim()) {
      if (tipo === "assistant") eventos.push({ tipo: "claude", texto: String(b.text) });
      else if (textoDaPessoa) eventos.push({ tipo: "voce", texto: textoDoComando(b.text) });
    } else if (b?.type === "tool_use" && tipo === "assistant") {
      eventos.push({ tipo: "ferramenta", id: String(b.id ?? ""), nome: String(b.name ?? ""), resumo: resumoDaFerramenta(b.name, b.input, raizes), entrada: entradaDaFerramenta(b.name, b.input) });
    } else if (b?.type === "tool_result" && tipo === "user") {
      // O relatório final de um subagente vai limpo da moldura, inteiro (até LIMITE_RELATORIO), para a página mostrar.
      const relatorio = relatorioDoSubagente(textoBrutoDoResultado(b.content));
      eventos.push({ tipo: "resultado", id: String(b.tool_use_id ?? ""), erro: b.is_error === true, texto: relatorio ? relatorio.texto : textoDoResultado(b.content), ...(relatorio ? { relatorio } : {}) });
    }
  }
  if (!pai) return eventos;
  // No subagente, o prompt que ele recebeu já está na entrada do Agent: o texto de "user" não vira evento.
  return eventos.filter((e) => e.tipo !== "voce").map((e) => ({ ...e, pai: String(pai) }));
}

/** O custo de um turno a partir do total acumulado (veja SessaoViva). */
export function custoDoTurno(anterior, total) {
  const a = Number(anterior) || 0;
  return total >= a ? total - a : total;
}

const ETAPA_DA_FUNDACAO = { discovery: "Discovery", app: "Setup", prd: "PRD", backlog: "Backlog", designSystem: "Design system", deploy: "Deploy" };
const ETAPA_DO_COMANDO = { prototipo: "Protótipo", spec: "Spec", dev: "Dev", testes: "Testes", review: "Review" };

/**
 * A etapa de uma sessão do painel, para o consumo da semana. O Mr. Whiz local roda várias etapas numa sessão só (o
 * SDK dá o custo da sessão, não o de cada subagente): "/fsf:whiz local N" depois do protótipo aprovado é a spec, com a
 * spec aprovada é dev, testes e review juntos; "... review" é só o review.
 */
export function etapaDaSessao({ comando = "", chave = "", alvo = null } = {}) {
  if (alvo?.tipo === "fundacao") return ETAPA_DA_FUNDACAO[alvo.chave] ?? "Fundação";
  const whiz = /^\/fsf:whiz local \d+( review)?$/.exec(comando);
  if (whiz) return whiz[1] ? "Review" : /:design-approved$/.test(chave) ? "Spec" : "Dev, testes e review";
  const m = /^\/fsf:([a-z-]+)/.exec(comando);
  return (m && ETAPA_DO_COMANDO[m[1]]) ?? "Outra";
}

// --- Uma sessão viva (um query() do SDK) ---

class SessaoViva {
  constructor({ id, sdk, opcoes, aoEvento, aoFim, aoId, aoCusto, aoLimite, totalAnterior = 0, eventosIniciais = [], raizes = null }) {
    this.id = id;
    // A pasta do produto e a raiz do plugin, para encurtar os caminhos nos resumos das chamadas.
    this.raizes = raizes;
    // O total_cost_usd do resultado é acumulado (por query(), e a retomada continua do total salvo): o custo do turno é
    // a diferença para o último total visto. Total menor que o anterior = a contagem recomeçou (retomada sem o total
    // salvo, ou /clear): o turno custou o total inteiro.
    this.totalAnterior = Number(totalAnterior) || 0;
    this.aoCusto = aoCusto;
    this.aoLimite = aoLimite;
    this.estado = "iniciando";
    this.pendente = null;
    // Retomada: a conversa anterior (do .jsonl) vem na frente, e a numeração continua dela.
    this.eventos = eventosIniciais.slice(-LIMITE_EVENTOS);
    this.seq = this.eventos.at(-1)?.seq ?? 0;
    this.fila = new Fila();
    this.aoEvento = aoEvento;
    this.erroStderr = [];
    this.idDoSdk = null;
    this.q = sdk.query({
      prompt: this.fila,
      options: {
        ...opcoes,
        canUseTool: (ferramenta, input, extra) => this.#pedir(ferramenta, input, extra),
        stderr: (d) => {
          this.erroStderr.push(String(d));
          if (this.erroStderr.length > 20) this.erroStderr.shift();
        },
      },
    });
    this.consumo = (async () => {
      try {
        for await (const m of this.q) {
          if (m?.session_id && m.session_id !== this.id && m.session_id !== this.idDoSdk) {
            this.idDoSdk = m.session_id;
            aoId?.(this.id, m.session_id);
          }
          this.#tratar(m);
        }
        if (this.estado !== "erro") this.#mudar("encerrada");
      } catch (e) {
        const detalhe = this.erroStderr.join("").trim().split("\n").slice(-3).join(" ");
        this.#emitir({ tipo: "erro", texto: `${String(e?.message ?? e).slice(0, 600)}${detalhe ? ` (${detalhe.slice(0, 400)})` : ""}` });
        this.#mudar("erro");
      } finally {
        if (this.pendente) this.pendente.resolver({ behavior: "deny", message: "A sessão terminou." });
        this.pendente = null;
        aoFim?.(this);
      }
    })();
  }

  #emitir(e) {
    const ev = { seq: ++this.seq, em: new Date().toISOString(), ...e };
    this.eventos.push(ev);
    if (this.eventos.length > LIMITE_EVENTOS) this.eventos.shift();
    this.aoEvento?.(this, ev);
  }

  #mudar(estado) {
    if (this.estado === estado) return;
    this.estado = estado;
    this.#emitir({ tipo: "estado", estado, pendente: this.publicoPendente() });
  }

  #tratar(m) {
    if (m?.type === "system" && m.subtype === "init") return this.#mudar("trabalhando");
    // Mensagens de subagente (parent_tool_use_id) entram com o pai, para a página mostrar dentro da chamada do Agent.
    const pai = m?.parent_tool_use_id ?? null;
    if (m?.type === "assistant") {
      for (const e of eventosDaMensagem("assistant", m.message, { pai, raizes: this.raizes })) this.#emitir(e);
      if (m.error && !pai) this.#emitir({ tipo: "erro", texto: `Erro do modelo: ${m.error}` });
      return;
    }
    if (m?.type === "user") {
      for (const e of eventosDaMensagem("user", m.message, { textoDaPessoa: false, pai, raizes: this.raizes })) this.#emitir(e);
      return;
    }
    if (m?.type === "rate_limit_event" && m.rate_limit_info) {
      this.aoLimite?.(this, m.rate_limit_info);
      return;
    }
    if (m?.type === "result") {
      const ok = m.subtype === "success" && !m.is_error;
      let custo = null;
      let total = null;
      if (typeof m.total_cost_usd === "number" && Number.isFinite(m.total_cost_usd)) {
        total = m.total_cost_usd;
        custo = custoDoTurno(this.totalAnterior, total);
        this.totalAnterior = total;
        this.aoCusto?.(this, custo, total);
      }
      this.#emitir({ tipo: "fim", ok, custo, total, erros: ok ? [] : (m.errors ?? []).slice(0, 3).map(String) });
      if (!this.pendente) this.#mudar("sua-vez");
    }
  }

  publicoPendente() {
    const p = this.pendente;
    if (!p) return null;
    return { id: p.id, tipo: p.tipo, ferramenta: p.ferramenta, resumo: p.resumo, motivo: p.motivo, podeSempre: p.podeSempre, perguntas: p.perguntas, subagente: p.subagente };
  }

  #pedir(ferramenta, input, { signal, suggestions, decisionReason, agentID } = {}) {
    return new Promise((resolver) => {
      const pergunta = ferramenta === "AskUserQuestion";
      const perguntas = pergunta
        ? (input?.questions ?? []).map((q) => ({
            pergunta: String(q.question ?? ""),
            titulo: String(q.header ?? ""),
            multipla: Boolean(q.multiSelect),
            opcoes: (q.options ?? []).map((o) => ({ rotulo: String(o.label ?? ""), descricao: String(o.description ?? "") })),
          }))
        : undefined;
      this.pendente = {
        id: randomUUID(),
        tipo: pergunta ? "pergunta" : "permissao",
        ferramenta,
        resumo: pergunta ? "" : resumoDaFerramenta(ferramenta, input, this.raizes),
        motivo: decisionReason ? String(decisionReason).slice(0, 300) : null,
        podeSempre: Array.isArray(suggestions) && suggestions.length > 0,
        // O pedido veio de dentro de um subagente (o Mr. Whiz local roda cada etapa num).
        subagente: Boolean(agentID),
        perguntas,
        input,
        suggestions,
        resolver: (r) => {
          this.pendente = null;
          resolver(r);
        },
      };
      const meu = this.pendente.id;
      signal?.addEventListener?.("abort", () => {
        if (this.pendente?.id !== meu) return;
        this.pendente.resolver({ behavior: "deny", message: "Cancelado." });
        this.#mudar("trabalhando");
      });
      this.#mudar(pergunta ? "pergunta" : "permissao");
      // O estado pode já ser "pergunta" por um pedido anterior; o evento leva o pedido novo de todo jeito.
      this.#emitir({ tipo: pergunta ? "pergunta" : "permissao", pendente: this.publicoPendente() });
    });
  }

  responder(pedidoId, decisao = {}) {
    const p = this.pendente;
    if (!p || p.id !== pedidoId) return { ok: false, erro: "Esse pedido já foi respondido ou não existe mais." };
    if (p.tipo === "pergunta") {
      const respostas = {};
      for (const q of p.perguntas) {
        const r = limparTexto(decisao.respostas?.[q.pergunta]);
        if (r.length > 2000) return { ok: false, erro: "Resposta longa demais." };
        respostas[q.pergunta] = r || "[Sem preferência]";
      }
      this.#emitir({ tipo: "voce", texto: Object.entries(respostas).map(([q, r]) => `${q} → ${r}`).join("\n") });
      p.resolver({ behavior: "allow", updatedInput: { ...p.input, answers: respostas } });
    } else if (decisao.permitir === true) {
      this.#emitir({ tipo: "decisao", texto: `Permitido: ${p.ferramenta}${decisao.sempre && p.podeSempre ? " (sempre, nesta sessão)" : ""}` });
      p.resolver({ behavior: "allow", updatedInput: p.input, ...(decisao.sempre && p.podeSempre ? { updatedPermissions: p.suggestions } : {}) });
    } else {
      const motivo = limparTexto(decisao.motivo).slice(0, 500);
      this.#emitir({ tipo: "decisao", texto: `Negado: ${p.ferramenta}${motivo ? `: ${motivo}` : ""}` });
      p.resolver({ behavior: "deny", message: motivo ? `A pessoa negou pelo painel: ${motivo}` : "A pessoa negou pelo painel." });
    }
    this.#mudar("trabalhando");
    return { ok: true };
  }

  enviar(texto) {
    const t = limparTexto(texto);
    if (!t) return { ok: false, erro: "Mensagem vazia." };
    if (t.length > LIMITE_TEXTO) return { ok: false, erro: `Mensagem longa demais (máximo ${LIMITE_TEXTO} caracteres).` };
    if (!this.fila.push(mensagemDoUsuario(t))) return { ok: false, erro: "A sessão já terminou." };
    this.#emitir({ tipo: "voce", texto: t });
    if (!this.pendente) this.#mudar("trabalhando");
    return { ok: true };
  }

  /** Troca o modo de permissão da sessão em andamento (a escolha nova vale já, sem reabrir). */
  async mudarModo(modo) {
    try {
      await this.q.setPermissionMode?.(modo);
      this.#emitir({ tipo: "decisao", texto: `Modo de permissão: ${MODOS[modo]?.rotulo ?? modo}.` });
      return true;
    } catch (e) {
      this.#emitir({ tipo: "erro", texto: `Não consegui trocar o modo de permissão para ${MODOS[modo]?.rotulo ?? modo}: ${String(e?.message ?? e).slice(0, 300)}` });
      return false;
    }
  }

  async interromper() {
    if (this.pendente) this.pendente.resolver({ behavior: "deny", message: "A pessoa interrompeu pelo painel.", interrupt: true });
    try {
      await this.q.interrupt?.();
    } catch {
      // Sem turno em andamento: nada a interromper.
    }
    this.#emitir({ tipo: "decisao", texto: "Interrompida pela pessoa." });
    this.#mudar("sua-vez");
  }

  encerrar() {
    this.fila.end();
    try {
      this.q.close?.();
    } catch {
      // Já encerrada.
    }
  }
}

// --- O gerenciador: todas as sessões do produto ---

export class Sessoes {
  /**
   * cwd: o produto. carregarSdk: () => Promise<módulo do SDK> (o painel-motor.mjs, ou um falso nos testes).
   * pluginRoot: a raiz do plugin, carregada na sessão para os /fsf:* rodarem na mesma versão do painel.
   */
  constructor({ cwd, carregarSdk, pluginRoot = null, opcoesExtras = {}, consumo = null, produto = () => null }) {
    this.cwd = cwd;
    // consumo: o registro do consumo da semana (painel-consumo.mjs), ou null (nos testes, nada é gravado fora do produto).
    this.consumo = consumo;
    // produto: () => o nome do produto, para o consumo separar por produto.
    this.produto = produto;
    this.arquivoPreferencias = join(cwd, ARQUIVO_PREFERENCIAS);
    this.carregarSdk = carregarSdk;
    this.pluginRoot = pluginRoot;
    this.opcoesExtras = opcoesExtras;
    this.arquivo = join(cwd, ARQUIVO_SESSOES);
    this.vivas = new Map();
    // As que terminaram enquanto o painel roda: os eventos ficam para a página (o erro, por exemplo, não está no .jsonl).
    this.terminadas = new Map();
    this.ouvintes = new Map();
    this.ouvintesGerais = new Set();
  }

  vinculos() {
    try {
      const v = JSON.parse(readFileSync(this.arquivo, "utf8"));
      return v && typeof v.sessoes === "object" ? v.sessoes : {};
    } catch {
      return {};
    }
  }

  /** O modo de permissão escolhido para as sessões deste produto (o padrão é "default"). */
  modo() {
    try {
      const p = JSON.parse(readFileSync(this.arquivoPreferencias, "utf8"));
      return ehModo(p?.modo) ? p.modo : MODO_PADRAO;
    } catch {
      return MODO_PADRAO;
    }
  }

  /** Grava o modo do produto. Vale para as próximas sessões e as retomadas, e muda já nas que estão rodando. */
  async definirModo(modo) {
    if (!ehModo(modo)) return { ok: false, erro: `Modo de permissão desconhecido: ${String(modo).slice(0, 40)}.` };
    let atual = {};
    try {
      atual = JSON.parse(readFileSync(this.arquivoPreferencias, "utf8")) ?? {};
    } catch {
      // Primeira preferência do produto.
    }
    mkdirSync(dirname(this.arquivoPreferencias), { recursive: true });
    const tmp = `${this.arquivoPreferencias}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ ...atual, versao: 1, modo }, null, 2)}\n`);
    renameSync(tmp, this.arquivoPreferencias);
    const falhas = [];
    for (const viva of this.vivas.values()) {
      if (viva.estado === "encerrada" || viva.estado === "erro") continue;
      if (!(await viva.mudarModo(modo))) falhas.push(viva.id);
    }
    return { ok: true, modo, ...(falhas.length ? { aviso: `${falhas.length} sessão(ões) em andamento não trocaram de modo: vale na próxima retomada.` } : {}) };
  }

  #gravar(sessoes) {
    mkdirSync(dirname(this.arquivo), { recursive: true });
    const tmp = `${this.arquivo}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ versao: 1, sessoes }, null, 2)}\n`);
    renameSync(tmp, this.arquivo);
  }

  #atualizar(id, mudanca) {
    const v = this.vinculos();
    if (!v[id]) return;
    v[id] = { ...v[id], ...mudanca, atualizada: new Date().toISOString() };
    this.#gravar(v);
  }

  /** As sessões do produto, as mais recentes primeiro, com o estado ao vivo quando há. */
  lista() {
    return Object.entries(this.vinculos())
      .map(([id, s]) => {
        const viva = this.vivas.get(id);
        return {
          id,
          chave: s.chave,
          titulo: s.titulo,
          comando: s.comando,
          alvo: s.alvo,
          criada: s.criada,
          atualizada: s.atualizada,
          viva: Boolean(viva),
          estado: viva ? viva.estado : s.ultimoEstado === "erro" ? "erro" : "pausada",
          pendente: viva ? viva.publicoPendente() : null,
        };
      })
      .sort((a, b) => String(b.atualizada ?? "").localeCompare(String(a.atualizada ?? "")));
  }

  /** Abre a sessão do plano, ou devolve a que já existe para a mesma story e etapa (small batch). */
  async abrir(plano) {
    const existente = Object.entries(this.vinculos()).find(([, s]) => s.chave === plano.chave);
    if (existente) return { ok: true, id: existente[0], nova: false };
    if (plano.pedido) {
      mkdirSync(join(this.cwd, ".fsf"), { recursive: true });
      writeFileSync(join(this.cwd, ".fsf", "pedido.md"), pedidoEmMarkdown(plano.pedido));
    }
    const sdk = await this.carregarSdk();
    const id = randomUUID();
    const agora = new Date().toISOString();
    const v = this.vinculos();
    v[id] = { chave: plano.chave, titulo: plano.titulo, comando: plano.comando, alvo: plano.alvo, criada: agora, atualizada: agora, ultimoEstado: "iniciando" };
    this.#gravar(v);
    const viva = this.#iniciar(sdk, id, { sessionId: id, title: plano.titulo }, plano.titulo);
    viva.enviar(plano.comando);
    return { ok: true, id, nova: true };
  }

  #opcoes(titulo) {
    const append = [
      `Esta sessão foi aberta pelo painel da fábrica (/fsf:painel) para: ${titulo}.`,
      "A pessoa acompanha e responde pelo painel, no navegador: as perguntas (AskUserQuestion) e os pedidos de permissão aparecem lá.",
      "Siga a skill da etapa como numa sessão normal do Claude Code. O merge do PR continua sendo da pessoa, no GitHub.",
    ].join("\n");
    return {
      cwd: this.cwd,
      permissionMode: this.modo(),
      settingSources: ["user", "project", "local"],
      systemPrompt: { type: "preset", preset: "claude_code", append, snapshot: true },
      // O texto dos subagentes também (por padrão o SDK manda só as ferramentas): a página mostra o que cada um disse.
      forwardSubagentText: true,
      ...(this.pluginRoot ? { plugins: [{ type: "local", path: this.pluginRoot }] } : {}),
      ...this.opcoesExtras,
    };
  }

  #raizes() {
    return { cwd: this.cwd, plugin: this.pluginRoot };
  }

  #iniciar(sdk, id, extra, titulo, eventosIniciais = []) {
    this.terminadas.delete(id);
    const vinculo = this.vinculos()[id] ?? {};
    const viva = new SessaoViva({
      id,
      sdk,
      eventosIniciais,
      raizes: this.#raizes(),
      totalAnterior: this.consumo?.ultimoTotal(id) ?? 0,
      aoCusto: (s, custo, total) => {
        try {
          this.consumo?.registrarTurno({ sessao: s.id, pasta: this.cwd, produto: this.produto() ?? null, etapa: etapaDaSessao(vinculo), story: vinculo.alvo?.story ?? null, custo, total });
        } catch {
          // O consumo é só um painel: falhar ao gravar não pode derrubar a sessão.
        }
      },
      aoLimite: (_s, info) => {
        try {
          this.consumo?.registrarLimite(info);
        } catch {
          // Idem.
        }
      },
      opcoes: { ...this.#opcoes(titulo), ...extra },
      aoEvento: (s, ev) => {
        if (ev.tipo === "estado") this.#atualizar(s.id, { ultimoEstado: ev.estado });
        for (const fn of this.ouvintes.get(s.id) ?? []) fn(ev);
        for (const fn of this.ouvintesGerais) fn(s.id, ev);
      },
      aoFim: (s) => {
        if (this.vivas.get(s.id) !== s) return;
        this.vivas.delete(s.id);
        this.terminadas.set(s.id, s.eventos);
      },
      // Retomar uma sessão pode continuar com outro id no Claude Code: o próximo resume usa o mais novo.
      aoId: (antigo, novo) => this.#atualizar(antigo, { idDoSdk: novo }),
    });
    this.vivas.set(id, viva);
    return viva;
  }

  /** Manda uma mensagem. Sessão parada (o painel reiniciou, ou ela terminou) é retomada com resume. */
  async enviar(id, texto) {
    const s = this.vinculos()[id];
    if (!s) return { ok: false, erro: "Sessão desconhecida." };
    let viva = this.vivas.get(id);
    if (!viva || viva.estado === "encerrada" || viva.estado === "erro") {
      if (viva) viva.encerrar();
      const sdk = await this.carregarSdk();
      const anteriores = this.terminadas.get(id) ?? (await this.#historico(sdk, id, s));
      viva = this.#iniciar(sdk, id, { resume: s.idDoSdk ?? id }, s.titulo, anteriores);
    }
    const r = viva.enviar(texto);
    if (r.ok) this.#atualizar(id, {});
    return r;
  }

  responder(id, pedidoId, decisao) {
    const viva = this.vivas.get(id);
    if (!viva) return { ok: false, erro: "A sessão não está rodando." };
    return viva.responder(pedidoId, decisao);
  }

  async interromper(id) {
    const viva = this.vivas.get(id);
    if (!viva) return { ok: false, erro: "A sessão não está rodando." };
    await viva.interromper();
    return { ok: true };
  }

  encerrar(id) {
    const viva = this.vivas.get(id);
    if (viva) viva.encerrar();
    return { ok: true };
  }

  /** Os eventos para a página: os da sessão viva, ou o histórico do .jsonl do Claude Code quando ela está parada. */
  async eventos(id) {
    const viva = this.vivas.get(id) ?? null;
    if (viva) return viva.eventos;
    if (this.terminadas.has(id)) return this.terminadas.get(id);
    const s = this.vinculos()[id];
    if (!s) return [];
    try {
      return await this.#historico(await this.carregarSdk(), id, s);
    } catch (e) {
      return [{ seq: 1, tipo: "erro", texto: `Não consegui ler o histórico: ${String(e?.message ?? e).slice(0, 300)}` }];
    }
  }

  async #historico(sdk, id, s) {
    let msgs = [];
    try {
      msgs = (await sdk.getSessionMessages?.(s.idDoSdk ?? id, { dir: this.cwd })) ?? [];
    } catch {
      // Sem histórico legível: a sessão segue, só sem a conversa anterior na página.
    }
    const filhos = await this.#historicoDosSubagentes(sdk, s.idDoSdk ?? id);
    let seq = 0;
    return msgs
      .filter((m) => !m.parent_tool_use_id && (m.type === "user" || m.type === "assistant"))
      .flatMap((m) => eventosDaMensagem(m.type, m.message, { raizes: this.#raizes() }))
      .flatMap((e) => (e.tipo === "ferramenta" && filhos.has(e.id) ? [e, ...filhos.get(e.id)] : [e]))
      .slice(-LIMITE_EVENTOS)
      .map((e) => ({ seq: ++seq, historico: true, ...e }));
  }

  // Os subagentes (o Mr. Whiz local roda cada etapa num) ficam em transcrições próprias, fora do
  // getSessionMessages. Cada mensagem traz o id da chamada da ferramenta Agent que o abriu; sem ele, o
  // subagente fica de fora. Melhor esforço: o histórico da conversa principal não depende disto.
  async #historicoDosSubagentes(sdk, idDoSdk) {
    const filhos = new Map();
    if (!sdk.listSubagents || !sdk.getSubagentMessages) return filhos;
    try {
      const agentes = (await sdk.listSubagents(idDoSdk, { dir: this.cwd })) ?? [];
      for (const agente of agentes.slice(0, 50)) {
        const msgs = (await sdk.getSubagentMessages(idDoSdk, agente, { dir: this.cwd })) ?? [];
        for (const m of msgs) {
          if (!m.parent_tool_use_id || (m.type !== "user" && m.type !== "assistant")) continue;
          const pai = String(m.parent_tool_use_id);
          if (!filhos.has(pai)) filhos.set(pai, []);
          filhos.get(pai).push(...eventosDaMensagem(m.type, m.message, { pai, raizes: this.#raizes() }));
        }
      }
    } catch {
      // Sem os subagentes, a conversa principal aparece do mesmo jeito.
    }
    return filhos;
  }

  assinar(id, fn) {
    if (!this.ouvintes.has(id)) this.ouvintes.set(id, new Set());
    this.ouvintes.get(id).add(fn);
    return () => this.ouvintes.get(id)?.delete(fn);
  }

  assinarTudo(fn) {
    this.ouvintesGerais.add(fn);
    return () => this.ouvintesGerais.delete(fn);
  }

  fecharTudo() {
    for (const v of this.vivas.values()) v.encerrar();
  }
}
