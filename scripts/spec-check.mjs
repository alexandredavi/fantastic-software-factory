#!/usr/bin/env node
// Verificação determinística da spec técnica: o que dá para conferir por máquina no checklist do gate de spec
// (templates/gates/spec.md). Não aprova nada: o resultado vai para o corpo do PR de gate e para o parecer do
// /fsf:review, e a decisão de merge continua da pessoa.
//
// node spec-check.mjs <docs/specs/<n>-<slug>.md> [mais specs…] [--cwd repo]
// → JSON { ok, specs: [{ path, issue, ok, checks: [{ id, ok, titulo, detalhe? }] }] }
//
// Sai com 1 só por erro de uso (arquivo inexistente). Spec reprovada não é erro do script: está no JSON.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, print } from "./lib.mjs";

export const SUBSECOES = [
  "Visão geral",
  "Modelo de dados",
  "Regras de negócio",
  "Contratos",
  "Troca dos mocks",
  "Estados reais",
  "Plano de testes",
  "Decisões e riscos",
];

// O que a máquina não confere: fica para o parecer da IA e para a pessoa (itens do checklist que pedem julgamento).
export const PEDE_JULGAMENTO = [
  "O modelo de dados é coerente com as outras specs (nomes, tipos, relacionamentos)",
  "A Técnica não contradiz nenhum critério de aceite",
  "A troca dos mocks cobre tudo o que o protótipo simulava",
  "As decisões que fogem do padrão da fábrica estão justificadas",
];

const semComentarios = (s) => s.replace(/<!--[\s\S]*?-->/g, "");

function frontmatter(md) {
  const m = /^---\n([\s\S]*?)\n---/.exec(md);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

// Divide o texto em blocos por cabeçalho de um nível ("## " ou "### "): { título → corpo }.
function blocos(texto, nivel) {
  const marca = "#".repeat(nivel) + " ";
  const out = new Map();
  let atual = null;
  let dentroDeCodigo = false;
  for (const line of texto.split("\n")) {
    if (/^```/.test(line)) dentroDeCodigo = !dentroDeCodigo;
    if (!dentroDeCodigo && line.startsWith(marca)) {
      atual = line.slice(marca.length).trim();
      out.set(atual, []);
    } else if (atual !== null) out.get(atual).push(line);
  }
  return new Map([...out].map(([k, v]) => [k, v.join("\n")]));
}

const achar = (mapa, titulo) => {
  for (const [k, v] of mapa) if (k.toLowerCase().startsWith(titulo.toLowerCase())) return v;
  return null;
};

const vazio = (corpo) => semComentarios(corpo ?? "").replace(/^\s*[—–-]\s*$/gm, "").trim() === "";
const naoSeAplica = (corpo) => /^\s*não se aplica:\s*\S/im.test(semComentarios(corpo ?? "").trim());
const acsEm = (texto) => [...new Set(texto.match(/\bAC-\d+\.\d+\b/g) ?? [])];

// Linhas de tabela markdown, sem a de cabeçalho e a separadora: [[célula, …], …].
function linhasDeTabela(corpo) {
  const linhas = (corpo ?? "").split("\n").filter((l) => /^\s*\|/.test(l));
  return linhas
    .filter((l) => !/^\s*\|\s*:?-{2,}/.test(l))
    .map((l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
}

// Itens de lista no primeiro nível (continuações e subitens indentados ficam com o item).
function itens(corpo) {
  const out = [];
  for (const line of semComentarios(corpo ?? "").split("\n")) {
    if (/^[-*] /.test(line)) out.push(line.slice(2));
    else if (out.length && /^\s+\S/.test(line)) out[out.length - 1] += ` ${line.trim()}`;
  }
  return out;
}

export function checkSpec(texto) {
  const md = String(texto ?? "").replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const fm = frontmatter(md);
  const issue = Number(fm.issue) || null;
  const secoes = blocos(md, 2);
  const produto = achar(secoes, "Produto") ?? "";
  const design = achar(secoes, "Design");
  const tecnica = achar(secoes, "Técnica");
  const sub = blocos(tecnica ?? "", 3);
  const acs = [...new Set([...produto.matchAll(/^#### (AC-\d+\.\d+)\b/gm)].map((m) => m[1]))];
  const checks = [];
  const add = (id, titulo, falhas, aviso) => checks.push({ id, titulo, ok: falhas.length === 0, ...(falhas.length ? { detalhe: falhas.join("; ") } : {}), ...(aviso ? { aviso } : {}) });

  const status = (fm.status ?? "").toLowerCase();
  add("status", "Frontmatter com `status: spec`", status === "spec" ? [] : [`status é "${fm.status ?? "ausente"}"`]);
  add("acs-no-produto", "A seção Produto tem critérios de aceite", acs.length ? [] : ["nenhum cabeçalho #### AC-<n>.<k> na seção Produto"]);
  add("design-aprovado", "A seção Design está preenchida (protótipo aprovado)",
    design == null ? ["sem seção ## Design"] : /_Pendente\._/.test(design) ? ["a seção Design ainda diz _Pendente._"] : []);

  const tecFalhas = [];
  if (tecnica == null) tecFalhas.push("sem seção ## Técnica");
  else {
    if (/_Pendente\._/.test(tecnica)) tecFalhas.push("ainda diz _Pendente._");
    if (/\{\{\s*\w+\s*\}\}/.test(tecnica)) tecFalhas.push("tem placeholder {{…}}");
  }
  add("tecnica-preenchida", "A seção Técnica está preenchida", tecFalhas);

  const faltando = SUBSECOES.filter((s) => achar(sub, s) == null);
  const vazias = SUBSECOES.filter((s) => achar(sub, s) != null && vazio(achar(sub, s)));
  const semMotivo = SUBSECOES.filter((s) => /^\s*não se aplica\.?\s*$/im.test(semComentarios(achar(sub, s) ?? "")));
  add("subsecoes", "Todas as subseções da Técnica existem e têm conteúdo (ou `Não se aplica: <motivo>`)", [
    ...faltando.map((s) => `falta "### ${s}"`),
    ...vazias.map((s) => `"${s}" vazia`),
    ...semMotivo.map((s) => `"${s}" diz "não se aplica" sem motivo`),
  ]);

  // Plano de testes: toda AC da story numa linha com todas as colunas preenchidas.
  const plano = linhasDeTabela(achar(sub, "Plano de testes"));
  const planoFalhas = [];
  for (const ac of acs) {
    const linha = plano.find((cells) => acsEm(cells[0] ?? "").includes(ac));
    if (!linha) planoFalhas.push(`${ac} sem linha`);
    else if (linha.slice(1).some((c) => c === "")) planoFalhas.push(`${ac} com coluna vazia`);
  }
  add("plano-cobre-acs", "Todo AC tem uma linha completa no Plano de testes", planoFalhas);

  // Regras de negócio: cada item aponta um AC da story; função citada como `nome(…)` recebe o db primeiro.
  const regrasCorpo = achar(sub, "Regras de negócio");
  const regrasFalhas = [];
  const dbFalhas = [];
  const puras = [];
  if (regrasCorpo != null && !naoSeAplica(regrasCorpo)) {
    const lista = itens(regrasCorpo);
    if (!lista.length) regrasFalhas.push("nenhuma regra em lista");
    for (const item of lista) {
      const nome = /^`([a-zA-Z_$][\w$]*)\(/.exec(item)?.[1];
      const rotulo = nome ? `\`${nome}\`` : `"${item.slice(0, 50)}…"`;
      if (!acsEm(item).some((a) => acs.includes(a))) regrasFalhas.push(`${rotulo} não aponta um AC da story`);
      const args = /^`[\w$]+\(([^)]*)\)/.exec(item)?.[1];
      // Marca (pura) na linha: função de domínio sem banco (ex.: validação de texto que a tela também usa).
      // Passa com aviso, para o revisor confirmar que ela não consulta o banco.
      if (nome && args !== undefined && !/^\s*db\b/.test(args)) {
        if (/\(pura\)/i.test(item)) puras.push(`\`${nome}(${args})\``);
        else dbFalhas.push(`\`${nome}(${args})\` não recebe o db primeiro`);
      }
    }
  }
  add("regras-apontam-ac", "Toda regra de negócio aponta um AC da story", regrasFalhas);
  add("regras-recebem-db", "Toda função de domínio citada recebe o `db` como primeiro parâmetro (ou está marcada `(pura)`)", dbFalhas,
    puras.length ? `declaradas puras, confira que não consultam o banco: ${puras.join(", ")}` : undefined);

  // Contratos: toda server action lista as mensagens de erro.
  const actions = itens(achar(sub, "Contratos")).filter((l) => /server action/i.test(l));
  add("actions-com-erros", "Toda server action lista as mensagens de erro",
    actions.filter((l) => !/erros?\s*:/i.test(l)).map((l) => `${/`([^`(]+)/.exec(l)?.[1] ?? l.slice(0, 40)} sem "erros:"`));

  // Nenhum AC citado na Técnica que não exista no Produto (AC inventado ou de outra story).
  const inventados = acsEm(tecnica ?? "").filter((a) => !acs.includes(a));
  // Retro 2026-12-19: AC de outra story (duas stories que dividem a tela) diz como citar: pela story, sem o ID do AC.
  const daStory = (a) => Number(/^AC-(\d+)\./.exec(a)?.[1]);
  add("sem-ac-inexistente", "A Técnica só cita ACs que existem na story", inventados.map((a) =>
    issue && daStory(a) !== issue ? `${a} é da #${daStory(a)}: cite a story (#${daStory(a)}), sem o ID do AC` : `${a} não existe no Produto`));

  return { issue, acs, ok: checks.every((c) => c.ok), checks };
}

export function checkSpecs(paths, { cwd = "." } = {}) {
  const base = resolve(cwd);
  const faltam = paths.filter((p) => !existsSync(join(base, p)));
  if (!paths.length) return { ok: false, error: "Informe o caminho de pelo menos uma spec (docs/specs/<n>-<slug>.md)." };
  if (faltam.length) return { ok: false, error: `Arquivos não encontrados: ${faltam.join(", ")}` };
  const specs = paths.map((path) => ({ path, ...checkSpec(readFileSync(join(base, path), "utf8")) }));
  return { ok: true, aprovadas: specs.every((s) => s.ok), specs, pedeJulgamento: PEDE_JULGAMENTO };
}

/** Seção do corpo do PR de gate: o que a máquina conferiu e o que fica para o julgamento. */
export function secaoVerificacao(resultado) {
  const linhas = ["### Verificação automática (spec-check)", ""];
  for (const s of resultado.specs) {
    linhas.push(`\`${s.path}\` — ${s.ok ? "✅ tudo o que a máquina confere passou" : "❌ há itens reprovados"}`, "");
    linhas.push("| Item | Resultado |", "|---|---|");
    const cel = (t) => t.replace(/\|/g, "\\|");
    for (const c of s.checks) linhas.push(`| ${c.titulo} | ${!c.ok ? `❌ ${cel(c.detalhe)}` : c.aviso ? `⚠️ ${cel(c.aviso)}` : "✅"} |`);
    linhas.push("");
  }
  linhas.push("**Para o seu julgamento** (a máquina não confere; o `/fsf:review` dá um parecer sobre cada um):", "");
  for (const p of resultado.pedeJulgamento) linhas.push(`- ${p}`);
  return linhas.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  const result = checkSpecs(args._, { cwd: args.cwd ?? process.cwd() });
  print(result, result.ok ? 0 : 1);
}
