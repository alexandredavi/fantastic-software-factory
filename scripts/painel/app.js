// Interface do painel da fábrica. Sem build e sem dependências. P1: a linha de produção, só leitura. P2: as sessões
// do Claude Code das etapas com uma pessoa (abrir, continuar, permissões, perguntas, pedir mudança). Também: o modo de
// permissão das sessões (por produto), o texto de cada subagente, o consumo da semana e os achados do review.
// Todo texto vindo do GitHub ou de uma sessão (títulos, motivos, mensagens) entra por textContent, nunca como HTML.
"use strict";

const ESTADOS = {
  ok: { glifo: "✓", curto: "Aprovado", longo: "Aprovado" },
  voce: { glifo: "!", curto: "Você", longo: "Aguardando você" },
  whiz: { glifo: "●", curto: "Mr. Whiz", longo: "Com o Mr. Whiz" },
  bloq: { glifo: "×", curto: "Bloqueado", longo: "Bloqueado" },
  fazer: { glifo: "", curto: "A fazer", longo: "A fazer" },
};
const EVENTOS = {
  issues: "label ready-for-dev",
  workflow_dispatch: "disparo manual",
  issue_comment: "pedido /whiz",
  pull_request_review_comment: "pedido /whiz",
};
const EXECUCAO = { rodando: "Rodando", sucesso: "Concluída", falha: "Falhou", cancelada: "Cancelada", outro: "—" };
const INTERVALO_MS = 30_000;

const ESTADO_SESSAO = {
  iniciando: "Iniciando",
  trabalhando: "Trabalhando",
  "sua-vez": "Sua vez",
  permissao: "Pede permissão",
  pergunta: "Fez uma pergunta",
  pausada: "Pausada",
  encerrada: "Encerrada",
  erro: "Erro",
};
const ESPERANDO_VOCE = new Set(["sua-vez", "permissao", "pergunta"]);

const estado = {
  visao: location.hash === "#aguardando" ? "aguardando" : "linha",
  sel: null, // número da story, ou "f:<chave>" para uma etapa da fundação
  painel: null,
  sessoes: null, // { disponivel, motor, token, sessoes }
  aberta: null, // id da sessão no diálogo
  ultimoSeq: 0,
  carregando: null, // id da sessão cujo histórico está sendo lido: o que chega pelo fluxo espera na fila
  fila: [],
  fonte: null,
  ferramentas: new Map(), // id da chamada → <details> no diálogo, para pendurar o resultado
  resumos: new Map(), // id da execução do Actions aberta → o resumo lido (sobrevive ao redesenho de 30 s)
  grudado: true, // o diálogo acompanha o fim da conversa
  consumo: null, // { disponivel, consumo } de /api/consumo
};
const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "onclick") e.addEventListener("click", v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const f of filhos.flat()) {
    if (f == null || f === false || f === "") continue;
    e.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return e;
}

// Só links https (os do GitHub). Qualquer outra coisa vira texto.
function linkSeguro(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

function celula(c, { compacta = false } = {}) {
  const e = ESTADOS[c.estado] ?? ESTADOS.fazer;
  const texto = c.nota ? `${e.curto} · ${c.nota}` : e.curto;
  const titulo = `${c.etapa ? `${c.etapa}: ` : ""}${e.longo}${c.nota ? ` (${c.nota})` : ""}`;
  const filhos = [el("span", { class: "glifo", "aria-hidden": "true" }, e.glifo), el("span", {}, texto)];
  const classe = `celula e-${c.estado}${compacta ? " compacta" : ""}`;
  const href = c.url && linkSeguro(c.url);
  return href
    ? el("a", { class: classe, href, target: "_blank", rel: "noopener noreferrer", title: `${titulo}: abrir no GitHub` }, filhos)
    : el("span", { class: classe, title: titulo }, filhos);
}

function chipFundacao(f) {
  const e = ESTADOS[f.estado] ?? ESTADOS.fazer;
  const sel = estado.sel === `f:${f.chave}`;
  const filhos = [el("span", { class: "glifo", "aria-hidden": "true" }, e.glifo), el("span", {}, f.nome), f.nota ? el("span", { class: "nota" }, f.nota) : null];
  const titulo = `${f.nome}: ${e.longo}${f.nota ? ` (${f.nota})` : ""}`;
  return el("button", { type: "button", class: `celula compacta e-${f.estado}${sel ? " selecionada" : ""}`, title: titulo, "aria-pressed": String(sel), onclick: () => selecionar(`f:${f.chave}`) }, filhos);
}

function comando(cmd) {
  if (!cmd) return null;
  const botao = el("button", { type: "button", class: "botao botao-mini", "aria-label": `Copiar ${cmd}` }, "Copiar");
  botao.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      botao.textContent = "Copiado";
    } catch {
      botao.textContent = "Selecione e copie";
    }
    setTimeout(() => (botao.textContent = "Copiar"), 2000);
  });
  return el("span", { class: "comando" }, el("code", {}, cmd), botao);
}

function link(url, rotulo) {
  const href = url && linkSeguro(url);
  return href ? el("a", { class: "botao botao-secundario", href, target: "_blank", rel: "noopener noreferrer" }, rotulo) : null;
}

const todasAsStories = (p) => p.epicos.flatMap((e) => e.stories.map((s) => ({ ...s, epicoInfo: e })));

function escolherPadrao(p) {
  const stories = todasAsStories(p);
  if (stories.some((s) => s.numero === estado.sel)) return estado.sel;
  if (typeof estado.sel === "string" && p.fundacao.some((f) => `f:${f.chave}` === estado.sel)) return estado.sel;
  const primeiraAguardando = p.aguardando.find((a) => a.story != null)?.story;
  return primeiraAguardando ?? stories.find((s) => s.stage !== "done")?.numero ?? stories[0]?.numero ?? null;
}

function selecionar(n) {
  estado.sel = n;
  desenhar();
  $("detalhe").focus?.();
}

// --- Topo ---

function desenharTopo(p) {
  $("produto").textContent = p.produto.nome ?? p.produto.pasta ?? "Produto";
  document.title = `${p.produto.nome ?? p.produto.pasta} · Painel da fábrica`;
  const w = p.whiz;
  const partes = [w.instalado ? "Mr. Whiz no Actions" : "Mr. Whiz não instalado no Actions"];
  if (w.instalado && w.automerge) partes.push("merge automático ligado");
  if (w.rodandoNoActions) partes.push(`${w.rodandoNoActions} rodando`);
  if (w.local) partes.push(`nesta máquina: #${w.local.story} (${w.local.etapa})`);
  const aviso = $("aviso");
  aviso.textContent = p.produto.github === "ok" ? "" : `Sem o GitHub (${p.produto.github ?? "não conectado"}): as stories, os PRs e as execuções do Actions ficam de fora até conectar (gh auth login e o remoto do repo).`;
  aviso.hidden = p.produto.github === "ok";

  const chip = $("whiz");
  chip.textContent = partes.join(" · ");
  chip.hidden = false;

  const n = p.aguardando.length + sessoesEsperando().length;
  const contador = $("contador");
  contador.hidden = n === 0;
  contador.textContent = `${n} aguardando você`;

  const prox = $("proximo");
  prox.replaceChildren();
  if (p.proximo) {
    const r = p.proximo;
    const partes = [
      el("span", { class: "rotulo rotulo-atencao" }, r.action === "wait" ? "Com o Mr. Whiz" : "Próximo passo"),
      el("span", { class: "proximo-texto" }, r.reason),
      comando(r.action === "run" ? r.command : null),
      link(r.pr?.url, r.pr?.number ? `Abrir PR #${r.pr.number}` : "Abrir PR"),
    ];
    prox.append(...partes.filter(Boolean));
    prox.hidden = false;
  } else prox.hidden = true;

  for (const b of document.querySelectorAll("[data-visao]")) {
    const on = b.dataset.visao === estado.visao;
    b.setAttribute("aria-pressed", String(on));
    if (b.dataset.visao === "aguardando") b.textContent = `Aguardando você (${n})`;
  }
}

// --- Linha de produção ---

function legenda() {
  return el(
    "div",
    { class: "legenda", "aria-label": "Legenda" },
    Object.entries(ESTADOS).map(([k, e]) => el("span", { class: "legenda-item" }, el("span", { class: `amostra e-${k}`, "aria-hidden": "true" }, e.glifo), e.longo)),
  );
}

function desenharLinha(p) {
  const fundacao = el(
    "section",
    { class: "bloco", "aria-labelledby": "t-fundacao" },
    el("h2", { id: "t-fundacao", class: "titulo-secao" }, "Fundação do produto"),
    el("div", { class: "fundacao" }, p.fundacao.map(chipFundacao)),
  );

  const cabecalho = el("tr", {}, el("th", { scope: "col", class: "col-story" }, "Story"), p.etapas.map((e) => el("th", { scope: "col" }, e)));
  const corpo = el("tbody");
  if (!p.epicos.length) {
    corpo.append(el("tr", {}, el("td", { colspan: p.etapas.length + 1, class: "vazio" }, "Ainda não há stories. O backlog cria os épicos e as stories (/fsf:backlog).")));
  }
  for (const e of p.epicos) {
    corpo.append(
      el(
        "tr",
        { class: "linha-epico" },
        el(
          "th",
          { scope: "colgroup", colspan: p.etapas.length + 1 },
          e.numero ? el("span", { class: "mono suave" }, `#${e.numero}${e.cap ? ` · ${e.cap}` : ""}`) : null,
          el("span", { class: "epico-titulo" }, e.titulo),
          el("span", { class: "suave pequeno" }, `${e.concluidas} de ${e.total} ${e.total === 1 ? "story concluída" : "stories concluídas"}`),
        ),
      ),
    );
    for (const s of e.stories) {
      const sel = s.numero === estado.sel;
      corpo.append(
        el(
          "tr",
          { class: sel ? "linha-story selecionada" : "linha-story" },
          el(
            "th",
            { scope: "row" },
            el("button", { type: "button", class: "story-botao", "aria-pressed": String(sel), onclick: () => selecionar(s.numero) }, el("span", { class: "mono suave" }, `#${s.numero}`), el("span", {}, s.titulo)),
          ),
          s.celulas.map((c) => el("td", {}, celula(c))),
        ),
      );
    }
  }
  const tabela = el("div", { class: "rolagem" }, el("table", { class: "matriz" }, el("caption", { class: "sr" }, "Stories por épico e etapa"), el("thead", {}, cabecalho), corpo));
  return [fundacao, legenda(), tabela, desenharExecucoes(p), desenharConsumo()];
}

function desenharExecucoes(p) {
  const w = p.whiz;
  const titulo = el("h2", { id: "t-exec", class: "titulo-secao" }, "Execuções recentes do Mr. Whiz no Actions");
  if (!w.execucoesDisponiveis) {
    return el("section", { class: "bloco", "aria-labelledby": "t-exec" }, titulo, el("p", { class: "suave" }, `Sem execuções para mostrar: ${w.motivoSemExecucoes ?? "indisponível"}.`));
  }
  if (!p.execucoes.length) return el("section", { class: "bloco", "aria-labelledby": "t-exec" }, titulo, el("p", { class: "suave" }, "O Mr. Whiz ainda não rodou."));
  return el(
    "section",
    { class: "bloco", "aria-labelledby": "t-exec" },
    titulo,
    el(
      "ul",
      { class: "execucoes" },
      p.execucoes.map((r) => linhaDeExecucao(r, r.nome ?? r.titulo, [EVENTOS[r.evento] ?? r.evento, dataHora(r.criado)].filter(Boolean).join(" · "))),
    ),
  );
}

// --- Resumo de uma execução do Actions (P3): jobs, passos que rodaram e as anotações do job ---

const MARCA_PASSO = { sucesso: "✓", falha: "✗", rodando: "•", cancelada: "–" };

function resumoDaExecucao(x) {
  const partes = [];
  for (const a of x.anotacoes) {
    partes.push(el("div", { class: `anotacao a-${a.nivel}` }, el("strong", {}, a.nivel === "failure" ? "Erro" : a.nivel === "warning" ? "Aviso" : "Nota", a.titulo ? `: ${a.titulo}` : ""), el("div", { class: "anotacao-texto" }, a.mensagem)));
  }
  for (const j of x.jobs) {
    partes.push(
      el("p", { class: "pequeno" }, el("strong", {}, j.nome), ` · ${EXECUCAO[j.estado] ?? j.estado}`, j.inicio ? ` · ${hora(j.inicio)}${j.fim ? `–${hora(j.fim)}` : ""}` : ""),
      el("ol", { class: "passos" }, j.passos.map((p) => el("li", { class: `passo p-${p.estado}` }, el("span", { "aria-hidden": "true", class: "passo-marca" }, MARCA_PASSO[p.estado] ?? "·"), el("span", {}, p.nome), el("span", { class: "sr" }, ` (${EXECUCAO[p.estado] ?? p.estado})`)))),
    );
  }
  if (!partes.length) partes.push(el("p", { class: "suave pequeno" }, "Sem jobs nesta execução."));
  return partes;
}

async function lerResumo(id, caixa) {
  caixa.replaceChildren(el("p", { class: "suave pequeno" }, "Lendo a execução no GitHub…"));
  try {
    const r = await fetch(`/api/execucoes/${id}`, { headers: { Accept: "application/json" } });
    const d = await r.json();
    if (!d.ok) throw new Error(d.erro ?? `HTTP ${r.status}`);
    if (!estado.resumos.has(id)) return;
    estado.resumos.set(id, d.execucao);
    caixa.replaceChildren(...resumoDaExecucao(d.execucao));
  } catch (e) {
    caixa.replaceChildren(el("p", { class: "pequeno" }, `Não consegui ler a execução: ${e.message}`));
  }
}

function linhaDeExecucao(r, titulo, meta) {
  const aberto = estado.resumos.has(r.id);
  const caixa = el("div", { class: "execucao-resumo", hidden: !aberto });
  const botao = el("button", { type: "button", class: "botao botao-secundario", "aria-expanded": aberto ? "true" : "false" }, "Resumo");
  botao.addEventListener("click", () => {
    if (estado.resumos.has(r.id)) {
      estado.resumos.delete(r.id);
      caixa.hidden = true;
      botao.setAttribute("aria-expanded", "false");
      return;
    }
    estado.resumos.set(r.id, null);
    caixa.hidden = false;
    botao.setAttribute("aria-expanded", "true");
    lerResumo(r.id, caixa);
  });
  if (aberto) {
    const lido = estado.resumos.get(r.id);
    // Rodando: lê de novo a cada redesenho; terminada, o resumo guardado basta.
    if (lido && lido.estado !== "rodando" && r.estado !== "rodando") caixa.append(...resumoDaExecucao(lido));
    else lerResumo(r.id, caixa);
  }
  return el("li", {}, el("span", { class: `execucao-estado x-${r.estado}` }, EXECUCAO[r.estado] ?? r.estado), el("span", { class: "execucao-titulo" }, titulo), el("span", { class: "suave pequeno" }, meta), r.id ? botao : null, link(r.url, "Ver no Actions"), r.id ? caixa : null);
}

// --- Aguardando você ---

function desenharAguardando(p) {
  const sessoes = sessoesEsperando();
  if (!p.aguardando.length && !sessoes.length) return [el("p", { class: "vazio" }, "Nada esperando por você agora.")];
  const classeTipo = { "Próximo passo": "tag-atencao", Gate: "tag-atencao", Comando: "tag-atencao", Bloqueado: "tag-bloq", Aviso: "tag-aviso" };
  return [
    el("p", { class: "suave" }, "Só o que depende de você: primeiro as sessões paradas esperando você, depois a ordem da fábrica."),
    el(
      "ul",
      { class: "aguardando" },
      sessoes.map((x) =>
        el(
          "li",
          { class: "cartao" },
          el("span", { class: "tag tag-atencao" }, "Sessão"),
          el("div", { class: "cartao-texto" }, el("strong", {}, x.titulo), el("span", {}, textoDeEspera(x))),
          el("div", { class: "cartao-acoes" }, el("button", { type: "button", class: "botao", onclick: () => abrirDialogo(x.id) }, "Abrir sessão")),
        ),
      ),
      p.aguardando.map((a) =>
        el(
          "li",
          { class: "cartao" },
          el("span", { class: `tag ${classeTipo[a.tipo] ?? ""}` }, a.tipo),
          el("div", { class: "cartao-texto" }, el("strong", {}, a.onde), el("span", {}, a.texto), comando(a.comando)),
          el(
            "div",
            { class: "cartao-acoes" },
            link(a.url, "Abrir no GitHub"),
            a.story != null ? el("button", { type: "button", class: "botao botao-secundario", onclick: () => selecionar(a.story) }, "Ver story") : null,
          ),
        ),
      ),
    ),
  ];
}

// --- Detalhe ---

function desenharDetalhe(p) {
  if (typeof estado.sel === "string") return desenharDetalheDaFundacao(p, estado.sel.slice(2));
  const s = todasAsStories(p).find((x) => x.numero === estado.sel);
  if (!s) return [el("p", { class: "suave" }, p.epicos.length ? "Escolha uma story na linha de produção." : "Escolha uma etapa da fundação.")];
  const e = s.epicoInfo;
  const blocos = [
    el(
      "div",
      { class: "detalhe-cabeca" },
      el("span", { class: "mono suave" }, e.numero ? `Épico #${e.numero} · ${e.titulo}` : "Sem épico"),
      el("h2", {}, `#${s.numero} ${s.titulo}`),
    ),
    el(
      "div",
      { class: "nesta-story" },
      el("span", { class: "rotulo rotulo-atencao-escuro" }, "Nesta story"),
      el("span", {}, s.acao.texto),
      comando(s.acao.comando),
      link(s.acao.url, "Abrir PR"),
    ),
  ];
  if (s.acao.aqui) {
    blocos.push(
      el(
        "div",
        { class: "aqui" },
        el("strong", {}, "Mr. Whiz nesta máquina"),
        el("span", { class: "pequeno" }, "O mesmo ciclo do Actions, cada etapa num subagente de contexto zerado. Rode numa sessão do Claude Code neste produto; o merge continua seu."),
        comando(s.acao.aqui),
      ),
    );
  }
  if (s.revisao) blocos.push(blocoDoReview(s.revisao));
  blocos.push(blocoDeSessoes({ acoes: s.sessoes ?? [], alvoBase: { tipo: "story", story: s.numero }, ligadas: sessoesDoAlvo((a) => a?.tipo === "story" && a.story === s.numero) }));
  blocos.push(
    el(
      "section",
      { "aria-labelledby": "t-etapas" },
      el("h3", { id: "t-etapas" }, "Etapas"),
      el("ul", { class: "etapas" }, s.celulas.map((c) => el("li", {}, el("span", {}, c.etapa), celula(c, { compacta: true })))),
    ),
  );
  const execucoes = [];
  if (s.local) execucoes.push(el("li", {}, el("span", { class: "execucao-estado x-rodando" }, "Rodando"), el("span", {}, `Nesta máquina · etapa ${s.local.etapa}`), el("span", { class: "suave pequeno" }, s.local.inicio ? `desde ${hora(s.local.inicio)}` : "")));
  for (const r of s.execucoes) {
    execucoes.push(linhaDeExecucao(r, `Actions · ${r.etapa ?? EVENTOS[r.evento] ?? r.evento}`, dataHora(r.criado)));
  }
  blocos.push(
    el(
      "section",
      { "aria-labelledby": "t-exec-story" },
      el("h3", { id: "t-exec-story" }, "Execuções do Mr. Whiz ", el("span", { class: "suave" }, "(só leitura)")),
      execucoes.length
        ? el("ul", { class: "execucoes" }, execucoes)
        : el("p", { class: "suave pequeno" }, "Nenhuma ligada a esta story. Com o Mr. Whiz anterior à v13, as execuções por disparo manual ou pedido /whiz aparecem só na lista geral."),
    ),
  );
  return blocos;
}


// --- Review da fábrica: os achados do último review e o que cada rodada corrigiu ---

const CLASSE_GRAVIDADE = { Bloqueia: "tag-bloq", Importante: "tag-atencao", Menor: "", Reprovado: "tag-bloq" };

function blocoDoReview(r) {
  const nome = r.tipo === "parecer" ? "Parecer da fábrica" : "Review da fábrica";
  const veredito = r.bloqueia === true ? el("span", { class: "tag tag-bloq" }, "Bloqueia o merge") : r.bloqueia === false ? el("span", { class: "tag" }, "Não bloqueia") : null;
  const filhos = [
    el("h3", { id: "t-review" }, `${nome} `, el("span", { class: "suave" }, `(${r.revisoes === 1 ? "1 review" : `${r.revisoes} reviews`} no PR)`)),
    el(
      "p",
      { class: "pequeno review-cabeca" },
      veredito,
      el("span", {}, `Último: ${dataHora(r.em)}${r.sha ? ` · commit ${r.sha}` : ""}`),
      r.atual ? null : el("span", { class: "suave" }, "· de um commit anterior: o PR mudou depois dele"),
      link(r.url, "Abrir PR"),
    ),
  ];
  if (r.motivo) filhos.push(el("p", { class: "pequeno" }, r.motivo));
  if (r.achados.length) {
    filhos.push(
      el(
        "ul",
        { class: "achados" },
        r.achados.map((a) => el("li", {}, el("span", { class: `tag ${CLASSE_GRAVIDADE[a.gravidade] ?? ""}` }, a.gravidade), el("div", {}, a.onde ? el("code", { class: "pequeno" }, a.onde) : null, el("span", {}, a.problema)))),
      ),
    );
  } else filhos.push(el("p", { class: "suave pequeno" }, r.tipo === "parecer" ? "O parecer não reprovou nada." : "O review não apontou achados."));
  for (const rd of r.rodadas) {
    const quem = rd.commits.length && rd.commits.every((c) => c.whiz) ? " (Mr. Whiz)" : "";
    const resumo = [rd.commits.length ? `${rd.commits.length} ${rd.commits.length === 1 ? "commit" : "commits"}${quem}` : "", rd.correcoes.length ? "o que corrigiu" : "", rd.revisadoEm ? `revisado de novo em ${dataHora(rd.revisadoEm)}` : "ainda sem review novo"].filter(Boolean).join(" · ");
    filhos.push(
      el(
        "details",
        { class: "rodada" },
        el("summary", {}, el("strong", {}, `Depois do review ${rd.n}`), el("span", { class: "pequeno suave" }, ` ${resumo}`)),
        rd.correcoes.map((c) => el("div", { class: "rodada-correcao" }, el("span", { class: "ev-quem" }, `O que a rodada corrigiu · ${dataHora(c.em)}`), textoDoClaude(c.texto))),
        rd.commits.length ? el("ul", { class: "rodada-commits" }, rd.commits.map((c) => el("li", {}, el("code", { class: "pequeno" }, c.oid), el("span", {}, c.titulo)))) : null,
      ),
    );
  }
  return el("section", { class: "bloco-review", "aria-labelledby": "t-review" }, filhos);
}

// --- Consumo da semana ---

const NOME_JANELA = { seven_day: "Limite semanal", seven_day_opus: "Limite semanal (Opus)", seven_day_sonnet: "Limite semanal (Sonnet)", five_hour: "Limite de 5 horas", seven_day_overage_included: "Limite semanal (excedente incluído)", overage: "Excedente" };

function desenharConsumo() {
  const titulo = el("h2", { id: "t-consumo", class: "titulo-secao" }, "Consumo dos últimos 7 dias");
  const secao = (...f) => el("section", { class: "bloco", "aria-labelledby": "t-consumo" }, titulo, ...f);
  const d = estado.consumo;
  if (!d) return secao(el("p", { class: "suave" }, "Lendo o consumo…"));
  if (!d.disponivel) return secao(el("p", { class: "suave" }, "Este painel não registra consumo."));
  const c = d.consumo;
  const partes = [
    el(
      "p",
      { class: "pequeno" },
      el("strong", {}, dolares(c.total)),
      ` em todos os produtos desta máquina: ${dolares(c.painel)} nas sessões do painel e ${dolares(c.actions)} no Mr. Whiz no Actions (${c.execucoes} ${c.execucoes === 1 ? "execução lida" : "execuções lidas"}). `,
      el("span", { class: "suave" }, "Estimativa do próprio Claude Code (total_cost_usd), não a fatura. Sessões abertas fora do painel não entram."),
    ),
  ];
  const semanal = c.limites.filter((l) => l.tipo.startsWith("seven_day"));
  if (semanal.length) {
    for (const l of semanal) {
      partes.push(el("p", { class: "pequeno" }, el("strong", {}, `${NOME_JANELA[l.tipo] ?? l.tipo} da assinatura: `), l.porcentagem != null ? `${l.porcentagem.toLocaleString("pt-BR")}% usado` : l.status ?? "sem porcentagem", l.renova ? ` · renova ${dataHora(l.renova)}` : "", el("span", { class: "suave" }, ` · visto numa sessão do painel em ${dataHora(l.visto)}`)));
    }
  } else {
    partes.push(el("p", { class: "pequeno suave" }, "Limite semanal da assinatura: ainda sem leitura. O Claude Code não tem uma consulta dele para o painel; o uso aparece aqui depois que uma sessão do painel rodar um turno (o Claude manda o uso das janelas junto com a resposta)."));
  }
  if (!c.produtos.length) partes.push(el("p", { class: "suave" }, "Nada registrado nesta semana."));
  for (const p of c.produtos) {
    partes.push(
      el(
        "div",
        { class: "rolagem" },
        el(
          "table",
          { class: "consumo" },
          el("caption", {}, el("strong", {}, p.produto), p.atual ? el("span", { class: "suave" }, " (este produto)") : null, ` · ${dolares(p.total)}`),
          el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Etapa"), el("th", { scope: "col" }, "Sessões do painel"), el("th", { scope: "col" }, "Mr. Whiz no Actions"), el("th", { scope: "col" }, "Total"))),
          el(
            "tbody",
            {},
            p.etapas.map((e) => el("tr", {}, el("th", { scope: "row" }, e.etapa), el("td", {}, e.painel ? dolares(e.painel) : "—"), el("td", {}, e.actions ? dolares(e.actions) : "—"), el("td", {}, dolares(e.total)))),
          ),
        ),
      ),
    );
  }
  return secao(...partes);
}

async function carregarConsumo() {
  try {
    const r = await fetch("/api/consumo", { headers: { Accept: "application/json" } });
    const dados = await r.json();
    if (!dados.ok) return;
    estado.consumo = dados;
    if (estado.visao === "linha" && estado.painel) desenhar();
  } catch {
    // Sem o consumo agora: a próxima rodada tenta de novo.
  }
}

function desenharDetalheDaFundacao(p, chave) {
  const f = p.fundacao.find((x) => x.chave === chave);
  if (!f) return [el("p", { class: "suave" }, "Etapa desconhecida.")];
  const e = ESTADOS[f.estado] ?? ESTADOS.fazer;
  return [
    el("div", { class: "detalhe-cabeca" }, el("span", { class: "mono suave" }, "Fundação do produto"), el("h2", {}, f.nome)),
    el(
      "div",
      { class: "nesta-story" },
      el("span", { class: "rotulo rotulo-atencao-escuro" }, "Estado"),
      el("span", {}, `${e.longo}${f.nota ? ` (${f.nota})` : ""}`),
      f.estado === "ok" ? null : el("span", { class: "pequeno" }, "Comando da etapa:"),
      f.estado === "ok" ? null : comando(f.comando),
      link(f.url, "Abrir PR"),
    ),
    blocoDeSessoes({ acoes: f.sessao ? [f.sessao] : [], alvoBase: { tipo: "fundacao", chave: f.chave }, ligadas: sessoesDoAlvo((a) => a?.tipo === "fundacao" && a.chave === f.chave), textoLivre: f.chave === "discovery" ? "A ideia do produto em uma ou duas frases (opcional)" : null }),
  ];
}

// --- Sessões (P2) ---

const sessoesEsperando = () => (estado.sessoes?.sessoes ?? []).filter((x) => ESPERANDO_VOCE.has(x.estado));
const sessoesDoAlvo = (filtro) => (estado.sessoes?.sessoes ?? []).filter((x) => filtro(x.alvo));

function textoDeEspera(x) {
  if (x.estado === "permissao") return `Pede permissão para ${x.pendente?.ferramenta ?? "uma ferramenta"}${x.pendente?.resumo ? `: ${x.pendente.resumo}` : ""}.`;
  if (x.estado === "pergunta") return "A skill fez uma pergunta e espera a sua resposta.";
  return "Terminou o turno: é a sua vez de responder ou seguir.";
}

function tagDaSessao(x) {
  const classe = ESPERANDO_VOCE.has(x.estado) ? "tag-atencao" : x.estado === "erro" ? "tag-bloq" : x.estado === "trabalhando" || x.estado === "iniciando" ? "tag-whiz" : "";
  return el("span", { class: `tag ${classe}` }, ESTADO_SESSAO[x.estado] ?? x.estado);
}

function blocoDeSessoes({ acoes, alvoBase, ligadas, textoLivre = null }) {
  const filhos = [el("h3", { id: "t-sessoes" }, "Sessões ", el("span", { class: "suave" }, "(Claude Code nesta máquina)"))];
  const s = estado.sessoes;
  if (!s) filhos.push(el("p", { class: "suave pequeno" }, "Lendo as sessões…"));
  else if (!s.disponivel) filhos.push(el("p", { class: "suave pequeno" }, "Este painel não abre sessões."));
  else if (!s.motor?.instalado) {
    filhos.push(el("p", { class: "pequeno" }, "Para abrir sessões pelo painel, instale uma vez o motor (o Claude Agent SDK, fora do plugin). Numa sessão do Claude Code neste produto:"), comando("/fsf:painel motor"));
  }
  if (s?.disponivel && s.motor?.instalado) filhos.push(seletorDeModo());
  if (ligadas.length) {
    filhos.push(
      el(
        "ul",
        { class: "sessoes" },
        ligadas.map((x) => el("li", {}, tagDaSessao(x), el("span", { class: "sessao-nome" }, x.titulo), el("span", { class: "suave pequeno" }, dataHora(x.atualizada)), el("button", { type: "button", class: "botao botao-secundario", onclick: () => abrirDialogo(x.id) }, x.viva ? "Abrir" : "Continuar"))),
      ),
    );
  }
  const podeAbrir = s?.disponivel && s.motor?.instalado;
  for (const a of acoes) {
    // Uma sessão por story e etapa: a que já existe aparece na lista acima. O Mr. Whiz roda de novo em outro estágio
    // (a spec, depois o dev), então só some enquanto uma execução dele está viva.
    const ja = a.acao === "whiz" ? ligadas.some((x) => x.alvo?.acao === "whiz" && x.viva)
      : a.acao !== "pedido" && ligadas.some((x) => x.alvo?.acao === a.acao || x.alvo?.tipo === "fundacao");
    if (ja) continue;
    if (a.precisaTexto || textoLivre) {
      const id = `t-${alvoBase.tipo}-${alvoBase.story ?? alvoBase.chave}-${a.acao}`;
      const campo = el("textarea", { id, rows: 3, maxlength: 6000, placeholder: a.precisaTexto ? "O que mudar, nas suas palavras" : textoLivre });
      const botao = el("button", { type: "submit", class: "botao", disabled: !podeAbrir }, a.rotulo);
      const form = el("form", { class: "sessao-novo" }, el("label", { for: id, class: "pequeno" }, a.precisaTexto ? `${a.rotulo} (${a.comando})` : `${a.rotulo} (${a.comando})`), campo, botao);
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        if (a.precisaTexto && !campo.value.trim()) return campo.focus();
        abrirSessao({ ...alvoBase, acao: a.acao }, campo.value, botao);
      });
      filhos.push(form);
    } else {
      const botao = el("button", { type: "button", class: "botao", disabled: !podeAbrir, title: a.comando }, a.rotulo);
      botao.addEventListener("click", () => abrirSessao({ ...alvoBase, acao: a.acao }, "", botao));
      filhos.push(el("div", { class: "sessao-novo" }, botao, el("code", { class: "pequeno" }, a.comando)));
    }
  }
  if (!acoes.length && !ligadas.length) filhos.push(el("p", { class: "suave pequeno" }, "Nesta etapa não há sessão: ou ela já foi aprovada, ou é do Mr. Whiz (spec, dev, testes e review)."));
  return el("section", { class: "bloco-sessoes", "aria-labelledby": "t-sessoes" }, filhos);
}

// O modo de permissão das sessões deste produto. Vale para as próximas, as retomadas e as que estão rodando.
function seletorDeModo() {
  const s = estado.sessoes;
  const modos = s.modos ?? [];
  const atual = modos.find((m) => m.id === s.modo) ?? modos[0];
  const id = "modo-sessoes";
  const select = el("select", { id }, modos.map((m) => el("option", { value: m.id, selected: m.id === s.modo }, m.id === "default" ? `${m.rotulo} (padrão)` : m.rotulo)));
  const dica = el("span", { class: "pequeno suave" }, atual?.descricao ?? "");
  select.addEventListener("change", async () => {
    select.disabled = true;
    try {
      const r = await postar("/api/sessoes/modo", { modo: select.value });
      s.modo = r.modo;
      if (r.aviso) mostrarErro(r.aviso);
    } catch (e) {
      mostrarErro(`Não consegui trocar o modo de permissão: ${e.message}`);
    }
    select.disabled = false;
    desenhar();
    if (estado.aberta) desenharCabecaDoDialogo();
  });
  return el("div", { class: "modo" }, el("label", { for: id, class: "pequeno" }, "Permissões das sessões deste produto"), select, dica);
}

async function postar(url, corpo) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-FSF-Token": estado.sessoes?.token ?? "" },
    body: JSON.stringify(corpo ?? {}),
  });
  const dados = await r.json().catch(() => ({ ok: false, erro: `HTTP ${r.status}` }));
  if (!dados.ok) throw new Error(dados.erro ?? `HTTP ${r.status}`);
  return dados;
}

function mostrarErro(msg) {
  const erro = $("erro");
  erro.textContent = msg;
  erro.hidden = false;
}

async function abrirSessao(alvo, texto, botao) {
  if (botao) botao.disabled = true;
  try {
    const r = await postar("/api/sessoes", { alvo, texto });
    await carregarSessoes();
    abrirDialogo(r.id);
  } catch (e) {
    mostrarErro(`Não consegui abrir a sessão: ${e.message}`);
  } finally {
    if (botao) botao.disabled = false;
  }
}

async function carregarSessoes() {
  try {
    const r = await fetch("/api/sessoes", { headers: { Accept: "application/json" } });
    const dados = await r.json();
    if (!dados.ok) return;
    estado.sessoes = dados;
    if (dados.disponivel && !estado.fonte) ouvirEventos();
    desenhar();
    if (estado.aberta) desenharCabecaDoDialogo();
  } catch {
    // O painel segue sem as sessões; a próxima rodada tenta de novo.
  }
}

function ouvirEventos() {
  const fonte = new EventSource("/api/eventos");
  estado.fonte = fonte;
  fonte.addEventListener("sessao", (m) => {
    let dado;
    try {
      dado = JSON.parse(m.data);
    } catch {
      return;
    }
    const { id, ev } = dado;
    const x = (estado.sessoes?.sessoes ?? []).find((y) => y.id === id);
    if (ev.tipo === "estado") {
      if (x) {
        x.estado = ev.estado;
        x.pendente = ev.pendente;
        x.viva = ev.estado !== "encerrada" && ev.estado !== "erro";
      } else carregarSessoes();
      desenhar();
    }
    if (ev.tipo === "permissao" || ev.tipo === "pergunta") {
      if (x) x.pendente = ev.pendente;
    }
    if (id === estado.aberta) {
      if (estado.carregando === id) estado.fila.push(ev);
      else mostrarEventos([ev]);
      desenharCabecaDoDialogo();
    }
  });
}

// --- Diálogo da sessão ---

function sessaoAberta() {
  return (estado.sessoes?.sessoes ?? []).find((x) => x.id === estado.aberta) ?? null;
}

// A árvore do markdown.js vira nós do DOM. Texto entra só como nó de texto.
function noDaArvore(n) {
  if (typeof n === "string") return document.createTextNode(n);
  return el(n.t, n.a ?? {}, ...(n.c ?? []).map(noDaArvore));
}

function textoDoClaude(texto) {
  const md = globalThis.FsfMarkdown;
  return md ? el("div", { class: "ev-texto md" }, ...md.arvore(texto).map(noDaArvore)) : el("div", { class: "ev-texto" }, texto);
}

const ehAgente = (nome) => nome === "Agent" || nome === "Task";

function linhaDeFerramenta(ev) {
  const situacao = el("span", { class: "ferr-estado" }, "em andamento");
  // Um subagente (o Mr. Whiz local roda cada etapa num) mostra quantas ferramentas já chamou, e elas ficam dentro.
  const passos = ehAgente(ev.nome) ? el("span", { class: "pequeno suave ferr-passos" }, "") : null;
  const detalhe = el(
    "details",
    { class: ehAgente(ev.nome) ? "ferr ferr-agente" : "ferr" },
    el("summary", {}, el("span", { class: "mono ferr-nome" }, ehAgente(ev.nome) ? "Subagente" : ev.nome), ev.resumo ? el("span", { class: "mono suave ferr-resumo" }, ev.resumo) : null, passos, situacao),
    ev.entrada ? el("div", { class: "ferr-bloco" }, el("span", { class: "ev-quem" }, "Entrada"), el("pre", {}, ev.entrada)) : null,
  );
  if (ev.id) estado.ferramentas.set(ev.id, detalhe);
  return el("li", { class: "ev ev-ferramenta" }, detalhe);
}

// O texto de um subagente (o que ele disse e o relatório final) fica num bloco próprio logo abaixo da chamada,
// recolhido: a lista de ferramentas continua dentro do "Subagente", e o texto não se perde no meio dela.
function textoDoSubagente(detalhe) {
  const li = detalhe.parentElement;
  let bloco = li?.querySelector(":scope > details.sub-texto");
  if (!bloco) {
    bloco = el("details", { class: "sub-texto" }, el("summary", {}, el("span", {}, "O que o subagente disse"), el("span", { class: "pequeno suave sub-texto-conta" }, "")), el("div", { class: "sub-mensagens" }));
    li?.append(bloco);
  }
  return bloco;
}

function contarTextoDoSubagente(bloco) {
  const n = bloco.querySelectorAll(".sub-msg").length;
  const final = bloco.querySelector(".sub-final") ? "o resultado final" : "";
  const msgs = n ? `${n} ${n === 1 ? "mensagem" : "mensagens"}` : "";
  bloco.querySelector(".sub-texto-conta").textContent = [msgs, final].filter(Boolean).join(" e ");
}

const mesmoTexto = (a, b) => String(a ?? "").replace(/\s+/g, " ").trim() === String(b ?? "").replace(/\s+/g, " ").trim();

const minutos = (ms) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

// O resultado não ganha linha própria: entra na chamada que o pediu.
function penduraResultado(ev) {
  const detalhe = estado.ferramentas.get(ev.id);
  if (!detalhe) return;
  const situacao = detalhe.querySelector(".ferr-estado");
  situacao.textContent = ev.erro ? "erro" : "ok";
  situacao.classList.add(ev.erro ? "ferr-erro" : "ferr-ok");
  if (ev.relatorio && detalhe.classList.contains("ferr-agente")) {
    // O relatório final do subagente: em markdown, no bloco do texto dele, com o que ele gastou.
    const r = ev.relatorio;
    const partes = [r.ferramentas != null ? `${r.ferramentas} ferramentas` : "", r.duracaoMs ? minutos(r.duracaoMs) : "", r.tokens ? `${Math.round(r.tokens / 1000)} mil tokens` : ""].filter(Boolean);
    const bloco = textoDoSubagente(detalhe);
    // A última mensagem do subagente costuma ser o próprio relatório: não mostra duas vezes.
    const ultima = bloco.querySelector(".sub-mensagens > .sub-msg:last-child");
    if (ultima && mesmoTexto(ultima.dataset.texto, r.texto)) ultima.remove();
    bloco.querySelector(".sub-mensagens").append(el("div", { class: "sub-final" }, el("span", { class: "ev-quem" }, `Resultado final${partes.length ? ` · ${partes.join(" · ")}` : ""}`), textoDoClaude(r.texto || "(vazio)")));
    contarTextoDoSubagente(bloco);
    return;
  }
  if (ev.texto) detalhe.append(el("div", { class: "ferr-bloco" }, el("span", { class: "ev-quem" }, ev.erro ? "Erro" : "Resultado"), el("pre", {}, ev.texto)));
}

function linhaDeEvento(ev) {
  switch (ev.tipo) {
    case "voce":
      return el("li", { class: "ev ev-voce" }, el("span", { class: "ev-quem" }, "Você"), el("div", { class: "ev-texto" }, ev.texto));
    case "claude":
      return el("li", { class: "ev ev-claude" }, el("span", { class: "ev-quem" }, "Claude"), textoDoClaude(ev.texto));
    case "ferramenta":
      return linhaDeFerramenta(ev);
    case "permissao":
      return el("li", { class: "ev ev-nota" }, `Pediu permissão: ${ev.pendente?.ferramenta ?? ""}${ev.pendente?.resumo ? ` · ${ev.pendente.resumo}` : ""}`);
    case "pergunta":
      return el("li", { class: "ev ev-nota" }, "Fez uma pergunta.");
    case "decisao":
      return el("li", { class: "ev ev-nota" }, ev.texto);
    case "fim":
      return el("li", { class: "ev ev-nota" }, ev.ok ? `Turno terminado${custoDoFim(ev)}.` : `Turno terminou com erro${ev.erros?.length ? `: ${ev.erros.join("; ")}` : ""}.`);
    case "erro":
      return el("li", { class: "ev ev-erro", role: "alert" }, ev.texto);
    default:
      return null;
  }
}

const dolares = (v) => `US$ ${Number(v ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// O custo do turno e, quando é diferente, o total da sessão (o SDK manda o acumulado; o servidor tira a diferença).
function custoDoFim(ev) {
  if (typeof ev.custo !== "number") return "";
  const total = typeof ev.total === "number" && Math.abs(ev.total - ev.custo) > 0.005 ? ` (sessão: ${dolares(ev.total)})` : "";
  return ` · ${dolares(ev.custo)}${total}`;
}

function irParaOFim() {
  const lista = $("sessao-eventos");
  lista.scrollTop = lista.scrollHeight;
  estado.grudado = true;
  $("sessao-descer").hidden = true;
}

// O lugar do evento: a conversa, ou a lista de dentro do subagente que o produziu.
function destinoDo(ev) {
  const pai = ev.pai ? estado.ferramentas.get(ev.pai) : null;
  if (!pai) return $("sessao-eventos");
  if (ev.tipo === "claude") return textoDoSubagente(pai).querySelector(".sub-mensagens");
  let lista = pai.querySelector(":scope > ol.sub");
  if (!lista) {
    lista = el("ol", { class: "sub" });
    pai.append(lista);
  }
  if (ev.tipo === "ferramenta") {
    const n = lista.querySelectorAll(":scope > .ev-ferramenta").length + 1;
    const passos = pai.querySelector(":scope > summary .ferr-passos");
    if (passos) passos.textContent = `${n} ${n === 1 ? "ferramenta" : "ferramentas"}`;
  }
  return lista;
}

function adicionarEvento(ev) {
  if (ev.tipo === "resultado") penduraResultado(ev);
  else if (ev.tipo === "claude" && ev.pai && estado.ferramentas.has(ev.pai)) {
    const bloco = textoDoSubagente(estado.ferramentas.get(ev.pai));
    const msg = el("div", { class: "sub-msg" }, textoDoClaude(ev.texto));
    msg.dataset.texto = ev.texto;
    bloco.querySelector(".sub-mensagens").append(msg);
    contarTextoDoSubagente(bloco);
  } else {
    const linha = linhaDeEvento(ev);
    if (!linha) return;
    destinoDo(ev).append(linha);
  }
  // Quem rolou para cima para ler não é puxado de volta: ganha o botão de novas mensagens.
  if (estado.grudado) irParaOFim();
  else if (ev.tipo !== "resultado") $("sessao-descer").hidden = false;
}

function desenharPendente(x) {
  const caixa = $("sessao-pendente");
  const p = x?.pendente;
  // O mesmo pedido já está na caixa: não redesenha, para não apagar o que a pessoa marcou ou escreveu.
  const chave = globalThis.FsfSessao.chaveDoPendente(x?.id, p);
  if (caixa.dataset.pedido === chave) return;
  caixa.dataset.pedido = chave;
  caixa.replaceChildren();
  caixa.hidden = !p;
  if (!p) return;
  const responder = async (decisao, botoes) => {
    for (const b of botoes) b.disabled = true;
    try {
      await postar(`/api/sessoes/${x.id}/respostas`, { pedido: p.id, decisao });
    } catch (e) {
      mostrarErro(`Não consegui responder: ${e.message}`);
      for (const b of botoes) b.disabled = false;
    }
  };
  if (p.tipo === "permissao") {
    const motivo = el("input", { type: "text", maxlength: 500, placeholder: "Por que negar (opcional, vai para o Claude)", "aria-label": "Motivo para negar" });
    const permitir = el("button", { type: "button", class: "botao" }, "Permitir");
    const sempre = p.podeSempre ? el("button", { type: "button", class: "botao botao-secundario" }, "Permitir sempre nesta sessão") : null;
    const negar = el("button", { type: "button", class: "botao botao-secundario" }, "Negar");
    const botoes = [permitir, sempre, negar].filter(Boolean);
    permitir.addEventListener("click", () => responder({ permitir: true }, botoes));
    sempre?.addEventListener("click", () => responder({ permitir: true, sempre: true }, botoes));
    negar.addEventListener("click", () => responder({ permitir: false, motivo: motivo.value }, botoes));
    // append() escreveria "null" para o que falta (sem resumo, sem motivo): só entram os nós que existem.
    caixa.append(
      ...[
        el("strong", {}, `Permissão: ${p.ferramenta}${p.subagente ? " (num subagente)" : ""}`),
        p.resumo ? el("code", { class: "pendente-resumo" }, p.resumo) : null,
        p.motivo ? el("span", { class: "pequeno suave" }, p.motivo) : null,
        el("div", { class: "sessao-acoes" }, ...botoes, motivo),
      ].filter(Boolean),
    );
    return;
  }
  const form = el("form", { class: "perguntas" });
  const campos = [];
  (p.perguntas ?? []).forEach((q, i) => {
    const nome = `q${i}`;
    const outra = el("input", { type: "text", maxlength: 2000, placeholder: "Outra resposta", "aria-label": `Outra resposta: ${q.pergunta}` });
    const opcoes = q.opcoes.map((o) =>
      el("label", { class: "opcao" }, el("input", { type: q.multipla ? "checkbox" : "radio", name: nome, value: o.rotulo }), el("span", {}, el("strong", {}, o.rotulo), o.descricao ? el("span", { class: "pequeno suave" }, o.descricao) : null)),
    );
    campos.push({ q, nome, outra });
    form.append(el("fieldset", {}, el("legend", {}, q.titulo ? `${q.titulo}: ${q.pergunta}` : q.pergunta), ...opcoes, outra));
  });
  const enviar = el("button", { type: "submit", class: "botao" }, "Enviar respostas");
  form.append(el("div", { class: "sessao-acoes" }, enviar));
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const respostas = {};
    for (const { q, nome, outra } of campos) {
      const marcadas = [...form.querySelectorAll(`input[name="${nome}"]:checked`)].map((i) => i.value);
      if (outra.value.trim()) marcadas.push(outra.value.trim());
      respostas[q.pergunta] = marcadas.join(", ");
    }
    responder({ respostas }, [enviar]);
  });
  caixa.append(el("strong", {}, "A skill pergunta"), form);
}

function desenharCabecaDoDialogo() {
  const x = sessaoAberta();
  if (!x) return;
  $("sessao-titulo").textContent = x.titulo;
  $("sessao-comando").textContent = x.comando;
  // O comando com a ideia ou o pedido pode ser longo: o cabeçalho mostra uma linha, e o texto inteiro fica no título
  // (e na primeira mensagem da conversa).
  $("sessao-comando").title = x.comando;
  const modo = (estado.sessoes?.modos ?? []).find((m) => m.id === estado.sessoes?.modo);
  $("sessao-modo").textContent = modo ? ` · Permissões: ${modo.rotulo}` : "";
  const tag = $("sessao-estado");
  tag.className = tagDaSessao(x).className;
  tag.textContent = ESTADO_SESSAO[x.estado] ?? x.estado;
  $("sessao-interromper").hidden = !(x.estado === "trabalhando" || x.estado === "permissao" || x.estado === "pergunta");
  desenharPendente(x);
}

// Mostra, em ordem e sem repetir, os eventos com numeração acima do último na tela.
function mostrarEventos(...listas) {
  for (const ev of globalThis.FsfSessao.eventosNovos(estado.ultimoSeq, ...listas)) {
    estado.ultimoSeq = ev.seq;
    adicionarEvento(ev);
  }
}

async function abrirDialogo(id) {
  estado.aberta = id;
  estado.ultimoSeq = 0;
  estado.carregando = id;
  estado.fila = [];
  estado.ferramentas = new Map();
  estado.grudado = true;
  $("sessao-descer").hidden = true;
  $("sessao-eventos").replaceChildren();
  const d = $("sessao");
  if (!d.open) d.showModal();
  desenharCabecaDoDialogo();
  try {
    const r = await fetch(`/api/sessoes/${id}`, { headers: { Accept: "application/json" } });
    const dados = await r.json();
    if (!dados.ok || estado.aberta !== id) return;
    const x = (estado.sessoes?.sessoes ?? []).find((y) => y.id === id);
    if (x) Object.assign(x, dados.sessao);
    else estado.sessoes?.sessoes.push(dados.sessao);
    // Os que chegaram pelo fluxo enquanto a leitura corria esperaram na fila: entram junto, na ordem, sem repetir.
    mostrarEventos(dados.eventos, estado.fila);
    if (!dados.sessao.viva && dados.eventos.length) adicionarEvento({ tipo: "decisao", texto: "Sessão parada. Escreva abaixo para continuar de onde parou." });
    desenharCabecaDoDialogo();
    irParaOFim();
  } catch (e) {
    adicionarEvento({ tipo: "erro", texto: `Não consegui ler a sessão: ${e.message}` });
  } finally {
    if (estado.carregando === id) {
      mostrarEventos(estado.fila);
      estado.carregando = null;
      estado.fila = [];
    }
  }
  $("sessao-texto").focus();
}

function ligarDialogo() {
  const d = $("sessao");
  $("sessao-fechar").addEventListener("click", () => d.close());
  const lista = $("sessao-eventos");
  lista.addEventListener("scroll", () => {
    estado.grudado = lista.scrollTop + lista.clientHeight >= lista.scrollHeight - 40;
    if (estado.grudado) $("sessao-descer").hidden = true;
  });
  $("sessao-descer").addEventListener("click", irParaOFim);
  d.addEventListener("close", () => {
    estado.aberta = null;
    estado.carregando = null;
    estado.fila = [];
  });
  $("sessao-interromper").addEventListener("click", async () => {
    if (!estado.aberta) return;
    try {
      await postar(`/api/sessoes/${estado.aberta}/interromper`);
    } catch (e) {
      mostrarErro(`Não consegui interromper: ${e.message}`);
    }
  });
  const texto = $("sessao-texto");
  const form = $("sessao-form");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const t = texto.value.trim();
    if (!t || !estado.aberta) return;
    const botao = form.querySelector('button[type="submit"]');
    botao.disabled = true;
    try {
      await postar(`/api/sessoes/${estado.aberta}/mensagens`, { texto: t });
      texto.value = "";
      irParaOFim();
    } catch (e) {
      adicionarEvento({ tipo: "erro", texto: `Não consegui enviar: ${e.message}` });
    } finally {
      botao.disabled = false;
    }
  });
  texto.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) form.requestSubmit();
  });
}

// --- Ciclo ---

function desenhar() {
  const p = estado.painel;
  if (!p) return;
  estado.sel = escolherPadrao(p);
  desenharTopo(p);
  $("conteudo").replaceChildren(...(estado.visao === "aguardando" ? desenharAguardando(p) : desenharLinha(p)));
  // Não redesenha o detalhe enquanto a pessoa escreve nele (o pedido de mudança) ou escolhe o modo de permissão: a
  // atualização vem na próxima rodada.
  const foco = document.activeElement;
  const escrevendo = foco && $("detalhe").contains(foco) && (foco.tagName === "TEXTAREA" || foco.tagName === "INPUT" || foco.tagName === "SELECT") && foco.value;
  if (!escrevendo) $("detalhe").replaceChildren(...desenharDetalhe(p));
  $("atualizado").textContent = `Atualizado às ${hora(p.atualizado)}`;
}

async function carregar(forcar = false) {
  const botao = $("atualizar");
  botao.disabled = true;
  try {
    const r = await fetch(`/api/painel${forcar ? "?atualizar=1" : ""}`, { headers: { Accept: "application/json" } });
    const dados = await r.json();
    if (!dados.ok) throw new Error(dados.erro ?? `HTTP ${r.status}`);
    estado.painel = dados.painel;
    $("erro").hidden = true;
    desenhar();
  } catch (e) {
    const erro = $("erro");
    erro.textContent = `Não consegui ler o estado da fábrica: ${e.message}`;
    erro.hidden = false;
  } finally {
    botao.disabled = false;
  }
}

function trocarVisao(v) {
  estado.visao = v;
  history.replaceState(null, "", v === "aguardando" ? "#aguardando" : "#");
  desenhar();
}

document.addEventListener("DOMContentLoaded", () => {
  for (const b of document.querySelectorAll("[data-visao]")) b.addEventListener("click", () => trocarVisao(b.dataset.visao));
  $("contador").addEventListener("click", () => trocarVisao("aguardando"));
  $("atualizar").addEventListener("click", () => carregar(true));
  $("detalhe").setAttribute("tabindex", "-1");
  ligarDialogo();
  carregar().then(carregarConsumo);
  carregarSessoes();
  setInterval(() => {
    if (document.visibilityState === "visible") {
      carregar().then(carregarConsumo);
      carregarSessoes();
    }
  }, INTERVALO_MS);
});
