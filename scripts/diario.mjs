#!/usr/bin/env node
// Diário da fábrica: cada execução de etapa deixa um registro, e o /fsf:retro usa esses registros para
// melhorar a própria fábrica (PR no repo do plugin, com o merge como gate).
//
// node diario.mjs registrar --etapa dev --resultado ok|parcial|falhou [--story 12] [--relato .fsf/diario/relato.md] [--repo dono/fsf]
//   Junta os fatos (resultado de cada script da fábrica, anotados em .fsf/diario/fatos.jsonl por lib.print)
//   ao autorrelato da skill, tira segredos e dados pessoais, e comenta na issue do mês do repo da fábrica
//   ("Diário da fábrica — AAAA-MM"). Sem acesso a esse repo (ex.: Mr. Whiz no Actions) ou com o repo do produto
//   privado, guarda em .fsf/diario/pendentes/ (o Mr. Whiz sobe essa pasta como artifact).
// node diario.mjs pendentes [--repo …]                     → tenta postar o que ficou guardado
// node diario.mjs coletar [--produto dono/repo] [--pasta dir] [--repo …]
//   → entradas desde o último retro: comentários das issues abertas do diário, artifacts do Mr. Whiz do produto
//     e arquivos .md de uma pasta (pendentes de um repo privado).
// node diario.mjs marcar-retro --ate <ISO> --pr <url> [--repo …] → marca até onde o retro analisou e fecha os meses anteriores
//
// FSF_DIARIO=0 desliga o registro. FSF_DIARIO_REPO troca o repo da fábrica (padrão abaixo).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gh, parseArgs, print } from "./lib.mjs";
import { whizLocal } from "./whiz-local.mjs";

export const REPO_PADRAO = "alexandredavi/fantastic-software-factory";
export const ETAPAS = ["discovery", "prd", "backlog", "setup", "design-system", "prototipo", "spec", "dev", "testes", "review", "deploy", "release", "whiz"];
export const RESULTADOS = ["ok", "parcial", "falhou"];
export const SECOES = ["Resultado", "Retrabalho", "Atritos", "Desvios", "Sugestão"];
const LIMITE_RELATO = 6000;
const CONFIAVEIS = ["OWNER", "MEMBER", "COLLABORATOR"];
const DIR = join(".fsf", "diario");
// Onde a etapa rodou: à mão, no Mr. Whiz do GitHub Actions ou no Mr. Whiz local (/fsf:whiz local <n>).
export const ONDES = { local: "local", whiz: "Mr. Whiz (GitHub Actions)", "whiz-local": "Mr. Whiz local (subagentes nesta máquina)" };

const escaparRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Tira segredos, URLs de banco, e-mails, a pasta pessoal e o nome do usuário. O diário é público. */
export function sanitizar(texto, { home = homedir(), usuario = safeUser() } = {}) {
  let s = String(texto ?? "");
  if (home) {
    const variantes = new Set([home, home.replace(/\\/g, "/"), home.replace(/\//g, "\\")]);
    const m = /^([A-Za-z]):[\\/](.*)$/.exec(home);
    if (m) variantes.add(`/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}`);
    for (const v of [...variantes].sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(escaparRe(v), "gi"), "~");
  }
  s = s.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[A-Z0-9]{16})/g, "<redigido>");
  s = s.replace(/\b(Bearer|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 <redigido>");
  s = s.replace(/\b([A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|SENHA))\s*[=:]\s*\S+/g, "$1=<redigido>");
  s = s.replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss):\/\/\S+/gi, "<url-de-banco>");
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (e) => (/@users\.noreply\.github\.com$/i.test(e) ? e : "<email>"));
  if (usuario && usuario.length >= 4) s = s.replace(new RegExp(`\\b${escaparRe(usuario)}\\b`, "gi"), "<usuário>");
  return s;
}

function safeUser() {
  try { return userInfo().username; } catch { return ""; }
}

export function tituloDoMes(data = new Date()) {
  return `Diário da fábrica — ${data.toISOString().slice(0, 7)}`;
}

/** Título de uma issue do diário, inclusive as antigas ("Diário da esteira — AAAA-MM"). */
const TITULO_RE = /^Diário da (?:fábrica|esteira) — \d{4}-\d{2}$/;

const marcador = (attrs) => `<!-- fsf:diario v=1 ${Object.entries(attrs).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${v}`).join(" ")} -->`;

export function lerFatos(cwd) {
  const f = join(cwd, DIR, "fatos.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split(/\r?\n/).filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

/** Monta o comentário do diário. Puro: tudo que vem de fora passa por sanitizar. */
export function montarEntrada({ etapa, resultado, story, produto, plugin, onde, fatos = [], relato = "", agora = new Date(), san = sanitizar }) {
  const inicio = fatos.length ? new Date(fatos[0].ts) : null;
  const minutos = inicio && !Number.isNaN(inicio.getTime()) ? Math.max(1, Math.round((agora - inicio) / 60000)) : null;
  const porScript = new Map();
  for (const f of fatos) {
    const e = porScript.get(f.script) ?? { execucoes: 0, falhas: 0 };
    e.execucoes++;
    if (!f.ok) e.falhas++;
    porScript.set(f.script, e);
  }
  const falhas = [];
  const vistas = new Set();
  for (const f of fatos.filter((x) => !x.ok)) {
    const chave = `${f.script}|${f.erro ?? ""}`;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    falhas.push(`- \`${f.script}\`${f.args ? ` \`${san(f.args).replace(/`/g, "'")}\`` : ""}: ${san(f.erro ?? "sem mensagem").replace(/\s+/g, " ")}`);
  }
  // Títulos do relato viram nível 5: ficam abaixo do "#### Relato" do comentário.
  let texto = san(relato).trim().replace(/^#{1,6}[ \t]+(.+)$/gm, "##### $1");
  if (texto.length > LIMITE_RELATO) texto = texto.slice(0, LIMITE_RELATO) + "\n\n_(relato cortado)_";

  const linhas = [
    marcador({ etapa, resultado, story, plugin, onde: ONDES[onde] ? onde : "local" }),
    `### ${etapa}${story ? ` · story ${story}` : ""} · ${resultado}`,
    "",
    `**Produto:** ${produto} · **Plugin:** ${plugin} · **Onde:** ${ONDES[onde] ?? "local"}${minutos ? ` · **Duração:** ~${minutos} min` : ""}`,
    "",
    "#### Fatos dos scripts",
    "",
  ];
  if (porScript.size === 0) linhas.push("_Nenhum script da fábrica registrado._");
  else {
    linhas.push("| Script | Execuções | Falhas |", "|---|---|---|");
    for (const [s, e] of porScript) linhas.push(`| \`${s}\` | ${e.execucoes} | ${e.falhas} |`);
    if (falhas.length) linhas.push("", "**Falhas:**", "", ...falhas.slice(0, 15), ...(falhas.length > 15 ? [`- … e mais ${falhas.length - 15}`] : []));
  }
  linhas.push("", "#### Relato", "", texto || "_Sem relato._", "");
  return linhas.join("\n");
}

/** Lê uma entrada do diário (comentário ou arquivo pendente) de volta para dados. */
export function lerEntrada(corpo) {
  const m = /<!-- (?:fsf|esteira):diario v=1 ([^>]*?) -->/.exec(corpo ?? "");
  if (!m) return null;
  const attrs = Object.fromEntries(m[1].split(/\s+/).filter(Boolean).map((p) => { const i = p.indexOf("="); return [p.slice(0, i), p.slice(i + 1)]; }));
  const produto = /\*\*Produto:\*\* ([^·\n]+)/.exec(corpo)?.[1]?.trim() ?? null;
  const falhas = [...corpo.matchAll(/^- `([^`]+)`(?: `[^`]*`)?: (.+)$/gm)].map((x) => ({ script: x[1], erro: x[2] }));
  const relatoBruto = corpo.split(/^#### Relato\s*$/m)[1] ?? "";
  const relato = {};
  for (const sec of SECOES) {
    const r = new RegExp(`^##+\\s*${escaparRe(sec)}\\s*$([\\s\\S]*?)(?=^##+\\s|$(?![\\s\\S]))`, "m").exec(relatoBruto);
    if (r) relato[sec] = r[1].trim();
  }
  // Retro 2026-12-19: relato escrito fora do modelo (sem nenhuma das seções) ia para o retro como {}. O texto
  // inteiro, sem os títulos próprios, vira o Resultado: é o que a skill tinha a dizer.
  if (!Object.keys(relato).length) {
    const livre = relatoBruto.replace(/^#{2,6}[ \t]+.*$/gm, "").trim();
    if (livre && livre !== "_Sem relato._") relato.Resultado = livre;
  }
  return {
    etapa: attrs.etapa ?? null, resultado: attrs.resultado ?? null, story: attrs.story ? Number(attrs.story) : null,
    plugin: attrs.plugin ?? null, onde: attrs.onde ?? null, produto, falhas, relato,
  };
}

function versaoDoPlugin() {
  try {
    return JSON.parse(readFileSync(fileURLToPath(new URL("../.claude-plugin/plugin.json", import.meta.url)), "utf8")).version ?? "?";
  } catch { return "?"; }
}

const jsonDe = (r) => { try { return r.ok ? JSON.parse(r.out) : null; } catch { return null; } };

/** Acha a issue do mês no repo da fábrica, ou cria. */
function issueDoMes(cwd, repo, agora) {
  const titulo = tituloDoMes(agora);
  const mes = titulo.slice(-7);
  const lista = jsonDe(gh(cwd, "issue", "list", "--repo", repo, "--state", "all", "--search", `"Diário da" "${mes}" in:title`, "--json", "number,title,state", "--limit", "20")) ?? [];
  // A issue do mês pode ter o título antigo ("Diário da esteira"): continua sendo a do mês.
  const achou = lista.find((i) => TITULO_RE.test(i.title) && i.title.slice(-7) === mes);
  if (achou) return { ok: true, numero: achou.number };
  const corpo = "Registro automático das execuções da fábrica: uma entrada por etapa executada, com os fatos dos scripts e o autorrelato da skill. O `/fsf:retro` lê estas entradas e propõe melhorias num PR.";
  const r = gh(cwd, "issue", "create", "--repo", repo, "--title", titulo, "--body", corpo);
  const numero = Number(/\/issues\/(\d+)/.exec(r.out ?? "")?.[1]);
  return r.ok && numero ? { ok: true, numero } : { ok: false, erro: r.err || r.out || "não deu para criar a issue do diário" };
}

function postar(cwd, repo, corpo, agora) {
  const issue = issueDoMes(cwd, repo, agora);
  if (!issue.ok) return { ok: false, erro: issue.erro };
  const tmp = mkdtempSync(join(tmpdir(), "fsf-diario-"));
  try {
    const arquivo = join(tmp, "corpo.md");
    writeFileSync(arquivo, corpo);
    const r = gh(cwd, "issue", "comment", String(issue.numero), "--repo", repo, "--body-file", arquivo);
    return r.ok ? { ok: true, url: r.out.split("\n").pop() } : { ok: false, erro: r.err || r.out || "falha ao comentar" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function guardarPendente(cwd, corpo, agora) {
  const dir = join(cwd, DIR, "pendentes");
  mkdirSync(dir, { recursive: true });
  const arquivo = join(dir, `${agora.toISOString().replace(/[:.]/g, "-")}.md`);
  writeFileSync(arquivo, corpo);
  return arquivo;
}

export function registrar(opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const env = opts.env ?? process.env;
  if (env.FSF_DIARIO === "0") return { ok: true, desligado: true, motivo: "FSF_DIARIO=0" };
  const { etapa, resultado } = opts;
  if (!ETAPAS.includes(etapa)) return { ok: false, error: `--etapa inválida: ${etapa}. Use ${ETAPAS.join(", ")}.` };
  if (!RESULTADOS.includes(resultado)) return { ok: false, error: `--resultado inválido: ${resultado}. Use ok, parcial ou falhou.` };
  const story = opts.story === undefined || opts.story === true ? undefined : Number(opts.story);
  if (story !== undefined && (!Number.isInteger(story) || story <= 0)) return { ok: false, error: "--story aceita só o número da issue." };

  const relatoPath = resolve(cwd, typeof opts.relato === "string" ? opts.relato : join(DIR, "relato.md"));
  const relato = existsSync(relatoPath) ? readFileSync(relatoPath, "utf8") : "";
  const avisos = !relato ? ["Sem relato: escreva .fsf/diario/relato.md (templates/diario.md) antes de registrar."]
    : SECOES.some((s) => new RegExp(`^#{2,6}\\s*${escaparRe(s)}\\s*$`, "m").test(relato)) ? []
    : [`Relato fora do modelo: use os títulos de templates/diario.md (${SECOES.join(", ")}). O texto foi registrado como Resultado.`];
  const fatos = lerFatos(cwd);
  const agora = opts.agora ?? new Date();
  const repoInfo = jsonDe(gh(cwd, "repo", "view", "--json", "nameWithOwner,visibility"));
  const publico = repoInfo?.visibility === "PUBLIC";
  const corpo = montarEntrada({
    etapa, resultado, story, plugin: versaoDoPlugin(), onde: env.GITHUB_ACTIONS === "true" ? "whiz" : whizLocal(cwd) ? "whiz-local" : "local",
    produto: publico ? repoInfo.nameWithOwner : "repo privado", fatos, relato, agora,
  });

  const limpar = () => {
    rmSync(join(cwd, DIR, "fatos.jsonl"), { force: true });
    if (existsSync(relatoPath) && relatoPath.startsWith(resolve(cwd, DIR))) rmSync(relatoPath, { force: true });
  };
  const repo = typeof opts.repo === "string" ? opts.repo : env.FSF_DIARIO_REPO || REPO_PADRAO;
  if (!publico) {
    const arquivo = guardarPendente(cwd, corpo, agora);
    limpar();
    const motivo = repoInfo ? "O repo do produto é privado: o diário não vai para a issue pública da fábrica." : "Sem GitHub neste repo: o diário ficou guardado localmente.";
    return { ok: true, postado: false, arquivo, motivo, avisos };
  }
  const r = postar(cwd, repo, corpo, agora);
  if (r.ok) { limpar(); return { ok: true, postado: true, url: r.url, repo, avisos }; }
  const arquivo = guardarPendente(cwd, corpo, agora);
  limpar();
  return { ok: true, postado: false, arquivo, motivo: `Sem acesso ao repo ${repo} (${sanitizar(r.erro).slice(0, 200)}). No Mr. Whiz, o diário vai como artifact do Actions.`, avisos };
}

export function pendentes(opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const dir = join(cwd, DIR, "pendentes");
  const repo = typeof opts.repo === "string" ? opts.repo : process.env.FSF_DIARIO_REPO || REPO_PADRAO;
  const arquivos = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).sort() : [];
  const repoInfo = jsonDe(gh(cwd, "repo", "view", "--json", "nameWithOwner,visibility"));
  if (arquivos.length && repoInfo?.visibility !== "PUBLIC") {
    return { ok: true, postados: [], restantes: arquivos.length, motivo: "Repo do produto privado (ou sem GitHub): os pendentes ficam locais. Use /fsf:retro com --pasta." };
  }
  const postados = [];
  for (const f of arquivos) {
    const r = postar(cwd, repo, readFileSync(join(dir, f), "utf8"), new Date());
    if (!r.ok) return { ok: true, postados, restantes: arquivos.length - postados.length, motivo: sanitizar(r.erro).slice(0, 200) };
    rmSync(join(dir, f));
    postados.push(r.url);
  }
  return { ok: true, postados, restantes: 0 };
}

function linhasJson(out) {
  const t = (out ?? "").trim();
  if (!t) return [];
  try { const v = JSON.parse(t); return Array.isArray(v) ? v : [v]; } catch {}
  return t.split(/\r?\n/).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

export function coletar(opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const repo = typeof opts.repo === "string" ? opts.repo : process.env.FSF_DIARIO_REPO || REPO_PADRAO;
  const lista = jsonDe(gh(cwd, "issue", "list", "--repo", repo, "--state", "open", "--search", '"Diário da" in:title', "--json", "number,title", "--limit", "50"));
  if (!lista) return { ok: false, error: `Não deu para listar as issues do diário em ${repo} (gh autenticado?).` };
  const issues = lista.filter((i) => TITULO_RE.test(i.title));
  const comentarios = [];
  for (const i of issues) {
    const r = gh(cwd, "api", `repos/${repo}/issues/${i.number}/comments`, "--paginate", "--jq", ".[]");
    if (!r.ok) return { ok: false, error: `Não deu para ler os comentários da issue #${i.number}: ${r.err}` };
    for (const c of linhasJson(r.out)) comentarios.push({ ...c, issue: i.number });
  }
  // A issue é pública: só valem entradas e marcas de quem tem acesso ao repo. O resto é ignorado (e contado).
  const confiavel = (c) => CONFIAVEIS.includes(c.author_association);
  const ignorados = comentarios.filter((c) => !confiavel(c) && /<!-- (?:fsf|esteira):(diario|retro)/.test(c.body ?? "")).length;
  comentarios.splice(0, comentarios.length, ...comentarios.filter(confiavel));
  const marcas = comentarios.filter((c) => /<!-- (?:fsf|esteira):retro ate=/.test(c.body ?? ""))
    .map((c) => /<!-- (?:fsf|esteira):retro ate=(\S+)/.exec(c.body)[1]).sort();
  const desde = typeof opts.desde === "string" ? opts.desde : marcas.at(-1) ?? null;
  const depois = (iso) => !desde || iso > desde;

  const entradas = [];
  for (const c of comentarios) {
    const e = lerEntrada(c.body);
    if (e && depois(c.created_at)) entradas.push({ ...e, fonte: c.html_url, criado: c.created_at });
  }
  const avisos = ignorados ? [`${ignorados} comentário(s) com cara de diário, de quem não tem acesso ao repo, foram ignorados.`] : [];
  if (typeof opts.produto === "string") {
    const runs = linhasJson(gh(cwd, "run", "list", "--repo", opts.produto, "--workflow", "fsf-whiz.yml", "--json", "databaseId,createdAt", "--limit", "30").out);
    for (const run of runs.filter((x) => depois(x.createdAt))) {
      const dir = mkdtempSync(join(tmpdir(), "fsf-retro-"));
      try {
        const d = gh(cwd, "run", "download", String(run.databaseId), "--repo", opts.produto, "-n", "fsf-diario", "-D", dir);
        if (!d.ok) continue;
        for (const f of readdirSync(dir).filter((x) => x.endsWith(".md"))) {
          const e = lerEntrada(readFileSync(join(dir, f), "utf8"));
          if (e) entradas.push({ ...e, fonte: `https://github.com/${opts.produto}/actions/runs/${run.databaseId}`, criado: run.createdAt });
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
  if (typeof opts.pasta === "string") {
    const dir = resolve(cwd, opts.pasta);
    if (!existsSync(dir)) avisos.push(`Pasta não encontrada: ${opts.pasta}`);
    else for (const f of readdirSync(dir).filter((x) => x.endsWith(".md"))) {
      const e = lerEntrada(readFileSync(join(dir, f), "utf8"));
      // Nome do arquivo = data da entrada (AAAA-MM-DDTHH-MM-SS-mmmZ).
      const criado = f.replace(/\.md$/, "").replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, "$1:$2:$3.$4Z");
      if (e && depois(criado)) entradas.push({ ...e, fonte: join(opts.pasta, f), criado });
    }
  }
  entradas.sort((a, b) => (a.criado < b.criado ? -1 : 1));
  const porEtapa = {};
  for (const e of entradas) {
    const p = (porEtapa[e.etapa] ??= { total: 0, ok: 0, parcial: 0, falhou: 0 });
    p.total++;
    if (p[e.resultado] !== undefined) p[e.resultado]++;
  }
  const ate = entradas.at(-1)?.criado ?? desde ?? null;
  return { ok: true, repo, desde, ate, total: entradas.length, porEtapa, entradas, avisos };
}

export function marcarRetro(opts = {}) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const repo = typeof opts.repo === "string" ? opts.repo : process.env.FSF_DIARIO_REPO || REPO_PADRAO;
  if (typeof opts.ate !== "string" || Number.isNaN(Date.parse(opts.ate))) return { ok: false, error: "--ate precisa da data do campo ate do coletar (ISO)." };
  if (typeof opts.pr !== "string" || !/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(opts.pr)) return { ok: false, error: "--pr precisa da URL do PR do retro." };
  const agora = opts.agora ?? new Date();
  const corpo = `<!-- fsf:retro ate=${opts.ate} -->\n**Retro feito:** ${opts.pr}\n\nAs entradas até ${opts.ate} foram analisadas. O próximo \`/fsf:retro\` começa daqui.\n`;
  const r = postar(cwd, repo, corpo, agora);
  if (!r.ok) return { ok: false, error: sanitizar(r.erro) };
  // Meses anteriores já analisados: fecha as issues.
  const atual = tituloDoMes(agora);
  const lista = jsonDe(gh(cwd, "issue", "list", "--repo", repo, "--state", "open", "--search", '"Diário da" in:title', "--json", "number,title", "--limit", "50")) ?? [];
  const fechadas = [];
  for (const i of lista) {
    if (!TITULO_RE.test(i.title) || i.title.slice(-7) >= atual.slice(-7) || i.title.slice(-7) > opts.ate.slice(0, 7)) continue;
    if (gh(cwd, "issue", "close", String(i.number), "--repo", repo, "--comment", `Analisado no retro ${opts.pr}.`).ok) fechadas.push(i.number);
  }
  return { ok: true, url: r.url, fechadas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._[0];
  const r = cmd === "registrar" ? registrar(a)
    : cmd === "pendentes" ? pendentes(a)
    : cmd === "coletar" ? coletar(a)
    : cmd === "marcar-retro" ? marcarRetro(a)
    : { ok: false, error: "Use: registrar, pendentes, coletar ou marcar-retro." };
  print(r, r.ok ? 0 : 1);
}
