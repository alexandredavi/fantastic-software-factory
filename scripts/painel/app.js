// Interface do painel da fábrica (P1: só leitura). Sem build e sem dependências.
// Todo texto vindo do GitHub (títulos de issues, motivos, avisos) entra por textContent, nunca como HTML.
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

const estado = { visao: location.hash === "#aguardando" ? "aguardando" : "linha", sel: null, painel: null };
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
  const filhos = [el("span", { class: "glifo", "aria-hidden": "true" }, e.glifo), el("span", {}, f.nome), f.nota ? el("span", { class: "nota" }, f.nota) : null];
  const titulo = `${f.nome}: ${e.longo}${f.nota ? ` (${f.nota})` : ""}`;
  const href = f.url && linkSeguro(f.url);
  return href
    ? el("a", { class: `celula compacta e-${f.estado}`, href, target: "_blank", rel: "noopener noreferrer", title: `${titulo}: abrir no GitHub` }, filhos)
    : el("span", { class: `celula compacta e-${f.estado}`, title: titulo }, filhos);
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

  const n = p.aguardando.length;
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
  return [fundacao, legenda(), tabela, desenharExecucoes(p)];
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
      p.execucoes.map((r) =>
        el(
          "li",
          {},
          el("span", { class: `execucao-estado x-${r.estado}` }, EXECUCAO[r.estado] ?? r.estado),
          el("span", { class: "execucao-titulo" }, r.story ? `#${r.story} · ${r.titulo}` : r.titulo),
          el("span", { class: "suave pequeno" }, [EVENTOS[r.evento] ?? r.evento, dataHora(r.criado)].filter(Boolean).join(" · ")),
          link(r.url, "Ver no Actions"),
        ),
      ),
    ),
  );
}

// --- Aguardando você ---

function desenharAguardando(p) {
  if (!p.aguardando.length) return [el("p", { class: "vazio" }, "Nada esperando por você agora.")];
  const classeTipo = { "Próximo passo": "tag-atencao", Gate: "tag-atencao", Comando: "tag-atencao", Bloqueado: "tag-bloq", Aviso: "tag-aviso" };
  return [
    el("p", { class: "suave" }, "Só o que depende de você, na ordem da fábrica."),
    el(
      "ul",
      { class: "aguardando" },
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
  const s = todasAsStories(p).find((x) => x.numero === estado.sel);
  if (!s) return [el("p", { class: "suave" }, "Escolha uma story na linha de produção.")];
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
    execucoes.push(el("li", {}, el("span", { class: `execucao-estado x-${r.estado}` }, EXECUCAO[r.estado] ?? r.estado), el("span", {}, `Actions · ${EVENTOS[r.evento] ?? r.evento}`), el("span", { class: "suave pequeno" }, dataHora(r.criado)), link(r.url, "Ver no Actions")));
  }
  blocos.push(
    el(
      "section",
      { "aria-labelledby": "t-exec-story" },
      el("h3", { id: "t-exec-story" }, "Execuções do Mr. Whiz ", el("span", { class: "suave" }, "(só leitura)")),
      execucoes.length
        ? el("ul", { class: "execucoes" }, execucoes)
        : el("p", { class: "suave pequeno" }, "Nenhuma ligada a esta story. Execuções por disparo manual ou pedido /whiz aparecem só na lista geral."),
    ),
  );
  return blocos;
}

// --- Ciclo ---

function desenhar() {
  const p = estado.painel;
  if (!p) return;
  estado.sel = escolherPadrao(p);
  desenharTopo(p);
  $("conteudo").replaceChildren(...(estado.visao === "aguardando" ? desenharAguardando(p) : desenharLinha(p)));
  $("detalhe").replaceChildren(...desenharDetalhe(p));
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
  carregar();
  setInterval(() => {
    if (document.visibilityState === "visible") carregar();
  }, INTERVALO_MS);
});
