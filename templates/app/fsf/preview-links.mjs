#!/usr/bin/env node
// Fantastic Software Factory: links do preview da Vercel no PR de protótipo (v2).
//
// node scripts/fsf/preview-links.mjs   (no workflow fsf-preview, com GITHUB_EVENT_PATH, GITHUB_EVENT_NAME,
//                                        GITHUB_REPOSITORY e GH_TOKEN)
//
// Quando o deploy de preview de um PR de protótipo (marcador <!-- fsf:gate stage=prototipo … -->) termina, comenta
// no PR uma URL clicável para cada rota e cada estado (?estado=…) que a seção Design da spec lista nas tabelas
// "Como ver cada critério" e "Estados". Um push novo atualiza o mesmo comentário.
//
// De onde vem o endereço do preview, nesta ordem:
// 1. deployment_status: o environment_url do deploy (projetos em que a Vercel cria GitHub Deployments);
// 2. status "Vercel": o previewUrl do comentário do vercel[bot] no PR (a integração atual da Vercel só reporta
//    commit status e esse comentário, sem GitHub Deployments);
// 3. reserva: o alias do branch, calculado (<projeto>-git-<branch>-<escopo>.vercel.app) só no caso que a regra
//    documentada da Vercel garante; fora dele, nenhum link é inventado.
//
// Do PR, só lê a spec como texto. Sem dependências: roda com o Node do runner.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MARCADOR = "<!-- fsf:preview -->";

const semAcento = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const titulo = (l) => semAcento(l.replace(/^#+\s+/, "")).trim().toLowerCase();

/** Linhas da seção "## Design" da spec (até o próximo "## "). */
function secaoDesign(spec) {
  const linhas = String(spec ?? "").replace(/\r\n/g, "\n").split("\n");
  const ini = linhas.findIndex((l) => /^##\s/.test(l) && /^design\b/.test(titulo(l)));
  if (ini < 0) return [];
  const fim = linhas.findIndex((l, i) => i > ini && /^##\s/.test(l));
  return linhas.slice(ini + 1, fim < 0 ? undefined : fim);
}

/** Linhas de uma subseção "### …" da Design cujo título casa com re. */
function subsecao(linhas, re) {
  const ini = linhas.findIndex((l) => /^###\s/.test(l) && re.test(titulo(l)));
  if (ini < 0) return null;
  const fim = linhas.findIndex((l, i) => i > ini && /^#{2,3}\s/.test(l));
  return linhas.slice(ini + 1, fim < 0 ? undefined : fim);
}

/** Células de uma linha de tabela Markdown, sem partir um trecho entre crases que tenha | dentro. */
export function celulas(linha) {
  let s = linha.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out = [];
  let atual = "";
  let crase = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") { atual += "|"; i++; continue; }
    if (c === "`") crase = !crase;
    if (c === "|" && !crase) { out.push(atual.trim()); atual = ""; continue; }
    atual += c;
  }
  out.push(atual.trim());
  return out;
}

/** A primeira tabela de um bloco de linhas: { cabecalho, linhas } ou null. */
function tabela(linhas) {
  const ini = linhas.findIndex((l) => l.trim().startsWith("|"));
  if (ini < 0) return null;
  const bloco = [];
  for (const l of linhas.slice(ini)) { if (!l.trim().startsWith("|")) break; bloco.push(celulas(l)); }
  if (bloco.length < 2 || !bloco[1].every((c) => /^:?-+:?$/.test(c))) return null;
  return { cabecalho: bloco[0], linhas: bloco.slice(2) };
}

// Sem barra inicial, um trecho entre crases só é rota se não tiver cara de arquivo do repo.
const PASTA_DO_REPO = /^(src|docs|e2e|scripts|public|tests?|node_modules|\.github)\//i;
const EXTENSAO = /\.(tsx?|jsx?|mjs|cjs|md|css|json|ya?ml|sql)(?=[?#]|$)/i;
const ROTA = /^\/(?!\/)[\w\-.~%[\]\/@:]*(\?[^\s#]*)?(#\S*)?$/;

/**
 * A rota de um trecho entre crases, com a barra inicial, ou null se não for rota.
 * "?estado=usado" sozinho vale para o caminho da rota anterior (mesma linha da tabela).
 */
export function normalizarRota(bruta, anterior) {
  let s = String(bruta ?? "").trim();
  if (!s || /[\s\\`<>"]/.test(s) || /:\/\//.test(s)) return null;
  if (s.startsWith("?")) {
    if (!anterior) return null;
    s = anterior.split(/[?#]/)[0] + s;
  } else if (!s.startsWith("/")) {
    // "convite/k7Qm2Rv9" ou "time?estado=vazio": precisa de / ou ? para não confundir com nome de componente.
    if (!/^[\w\-.~%[\]]+[/?]/.test(s) || PASTA_DO_REPO.test(s)) return null;
    s = `/${s}`;
  }
  if (EXTENSAO.test(s.split(/[?#]/)[0]) || !ROTA.test(s)) return null;
  return s;
}

/** Rota com segmento dinâmico ([token]): não dá para abrir sem trocar por um valor. */
export const dinamica = (rota) => /\[[^\]]*\]/.test(rota.split(/[?#]/)[0]);

/** Texto de uma célula para mostrar: sem ênfase nem crases, sem HTML. */
function limpar(c) {
  return String(c ?? "").replace(/\*\*|__|`/g, "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
}

const COLUNA_DE_ROTA = /^(onde|url|urls|rota|rotas|link|links|caminho|endereco)$/;

/**
 * Rotas das tabelas "Como ver cada critério" e "Estados" da seção Design da spec.
 * → { criterios: [{ rotulo, rotas }], estados: [{ rotulo, rotas }] }; linhas sem rota ficam de fora.
 * Com uma coluna "Onde"/"URL"/"Rota", só ela conta (as instruções do "Como" podem citar outras telas).
 */
export function extrairRotas(spec) {
  const design = secaoDesign(spec);
  const ler = (re) => {
    const sub = subsecao(design, re);
    const t = sub && tabela(sub);
    if (!t) return [];
    const cab = t.cabecalho.map((c) => semAcento(limpar(c)).toLowerCase());
    const col = cab.findIndex((c, i) => i > 0 && COLUNA_DE_ROTA.test(c));
    return t.linhas
      .map((cs) => {
        const rotas = [];
        for (const cel of col > 0 ? [cs[col] ?? ""] : cs.slice(1)) {
          for (const m of cel.matchAll(/`([^`]+)`/g)) {
            const r = normalizarRota(m[1], rotas.at(-1));
            if (r && !rotas.includes(r)) rotas.push(r);
          }
        }
        return { rotulo: limpar(cs[0]), rotas };
      })
      .filter((l) => l.rotulo && l.rotas.length);
  };
  return { criterios: ler(/^como ver/), estados: ler(/^estados?\b/) };
}

/** https://<host> a partir de um endereço com ou sem esquema; null se não for um host válido. */
export function origemDe(base) {
  const s = String(base ?? "").trim().replace(/\/+$/, "");
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== "https:" || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return null;
    return u.origin;
  } catch { return null; }
}

/** URL absoluta de uma rota no preview, ou null (rota inválida, ou que sairia do host do preview). */
export function montarUrl(base, rota) {
  const origem = origemDe(base);
  const r = normalizarRota(rota);
  if (!origem || !r) return null;
  const u = new URL(origem + r);
  return u.origin === origem ? u.href : null;
}

/** Escopo (time ou conta) e projeto da Vercel a partir do link do painel: https://vercel.com/<escopo>/<projeto>/… */
export function projetoDoPainel(url) {
  const m = /^https:\/\/vercel\.com\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9._-]*)(?:\/|$)/i.exec(String(url ?? ""));
  return m ? { escopo: m[1].toLowerCase(), projeto: m[2].toLowerCase() } : null;
}

/**
 * Reserva: o alias do branch, <projeto>-git-<branch>-<escopo>.vercel.app.
 * A Vercel documenta o formato e o limite de 63 caracteres do label, mas não a regra de slug do branch nem como ela
 * encurta um label maior. Então só calcula o caso sem ambiguidade (minúsculas, números, - e /, que vira -, com o label
 * dentro do limite) e devolve null no resto, em vez de adivinhar.
 */
export function aliasDoBranch({ projeto, escopo, branch } = {}) {
  const simples = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  if (!simples.test(projeto ?? "") || !simples.test(escopo ?? "")) return null;
  if (!/^[a-z0-9]+([/-][a-z0-9]+)*$/.test(branch ?? "")) return null;
  const label = `${projeto}-git-${branch.replace(/\//g, "-")}-${escopo}`;
  return label.length > 63 ? null : `https://${label}.vercel.app`;
}

/** Endereço do preview no comentário do vercel[bot] (metadado [vc] ou o link "Preview"), ou null. */
export function urlDoComentarioVercel(comentarios, projeto) {
  for (const c of Array.isArray(comentarios) ? comentarios : []) {
    // Só o app da Vercel: ninguém consegue ter o login "vercel[bot]".
    if (c?.user?.login !== "vercel[bot]") continue;
    const corpo = String(c.body ?? "");
    const meta = /^\[vc\]: #[^:\s]+:([A-Za-z0-9+/=]+)\s*$/m.exec(corpo);
    if (meta) {
      try {
        const dados = JSON.parse(Buffer.from(meta[1], "base64").toString("utf8"));
        const ps = (dados.projects ?? []).filter((p) => p?.previewUrl);
        const p = ps.find((x) => projeto && String(x.name).toLowerCase() === projeto) ?? (ps.length === 1 ? ps[0] : null);
        const origem = p && origemDe(p.previewUrl);
        if (origem) return origem;
      } catch { /* metadado ilegível: tenta o link */ }
    }
    const links = [...corpo.matchAll(/\]\((https:\/\/[a-z0-9-]+\.vercel\.app)\/?\)/gi)].map((m) => m[1].toLowerCase());
    const doProjeto = projeto ? links.find((u) => new URL(u).hostname.startsWith(`${projeto}-`)) : null;
    if (doProjeto || links.length === 1) return doProjeto ?? links[0];
  }
  return null;
}

/** Nome do produto para o texto ("lida" → "Lida"), do package.json; null sem ele. */
export function nomeDoProduto(cwd = ".") {
  try {
    const nome = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).name;
    if (!nome || typeof nome !== "string") return null;
    const curto = nome.replace(/^@[^/]+\//, "").replace(/[-_]+/g, " ").trim();
    return curto ? curto[0].toUpperCase() + curto.slice(1) : null;
  } catch { return null; }
}

function linhaDeRotas(base, rotas) {
  return rotas.map((r) => {
    if (dinamica(r)) return `\`${r}\` (troque o segmento entre colchetes por um valor)`;
    const url = base && montarUrl(base, r);
    return url ? `[\`${r}\`](${url})` : `\`${r}\``;
  }).join(" · ");
}

/**
 * Seção "Ver no preview" (corpo do PR de protótipo ou comentário do fsf-preview).
 * origem: "deploy" (URL do deploy pronto), "calculado" (deploy pronto, alias calculado), "previsto" (na abertura do
 * PR, alias calculado antes do deploy) ou null (sem endereço: rotas sem link).
 * specs: [{ caminho, criterios, estados }] (de extrairRotas).
 */
export function secaoPreview({ base = null, origem = null, sha = null, specs = [], produto = null, comentario = false } = {}) {
  const origemUrl = base ? origemDe(base) : null;
  const curto = sha ? `\`${String(sha).slice(0, 7)}\`` : null;
  const partes = [MARCADOR, "### Ver no preview"];

  if (origemUrl && origem === "deploy") {
    partes.push(`Preview da Vercel${curto ? ` do commit ${curto}` : ""}: ${origemUrl}`);
  } else if (origemUrl && origem === "calculado") {
    partes.push(`Preview da Vercel${curto ? ` do commit ${curto}` : ""}: ${origemUrl} (endereço do branch pela regra de nomes da Vercel; o comentário da Vercel no PR traz o endereço oficial).`);
  } else if (origemUrl) {
    partes.push(`Endereço previsto do preview deste branch: ${origemUrl}. Ele abre quando o deploy da Vercel terminar, 1 a 2 minutos depois do push. O endereço foi calculado pela regra de nomes da Vercel. Se não abrir, use o link "Preview" do comentário da Vercel no PR.`);
  } else {
    partes.push(comentario
      ? "Não achei o endereço do preview deste PR. Junte cada rota ao link \"Preview\" do comentário da Vercel."
      : "Os links clicáveis chegam num comentário quando o deploy da Vercel terminar (workflow `fsf-preview`). Até lá, junte cada rota ao link \"Preview\" do comentário da Vercel.");
  }

  const comRotas = specs.filter((s) => s.criterios.length || s.estados.length);
  for (const s of specs) {
    if (specs.length > 1 || !comRotas.length) partes.push(`**\`${s.caminho}\`**`);
    if (!s.criterios.length && !s.estados.length) {
      partes.push("A seção Design desta spec não lista rotas entre crases nas tabelas \"Como ver cada critério\" e \"Estados\".");
      continue;
    }
    if (s.criterios.length) partes.push(`**Como ver cada critério**\n\n${s.criterios.map((l) => `- ${l.rotulo}: ${linhaDeRotas(origemUrl, l.rotas)}`).join("\n")}`);
    if (s.estados.length) partes.push(`**Estados**\n\n${s.estados.map((l) => `- ${l.rotulo}: ${linhaDeRotas(origemUrl, l.rotas)}`).join("\n")}`);
  }
  if (!specs.length) partes.push("Nenhuma spec da story encontrada neste PR (`docs/specs/<n>-<slug>.md`).");

  const app = produto ?? "app";
  // v2: as telas internas com ?estado= abrem sem login fora da produção (modo protótipo do produto,
  // src/lib/prototipo.ts): a pessoa revisora não precisa entrar no app.
  partes.push(`> **Acesso.** O preview passa pela proteção da Vercel: na primeira vez, o navegador pede o login na sua conta da Vercel, que precisa ser da equipe do projeto. No ${app}, ninguém precisa entrar: os links com \`?estado=\` abrem a simulação do protótipo sem login, com uma pessoa simulada e só dados mock (nada é gravado). Uma tela de dentro do app aberta sem \`?estado=\` pede o login no ${app}, e em produção o modo protótipo não existe.`);
  return partes.join("\n\n") + "\n";
}

// ---------------------------------------------------------------------------------------------------------------
// Workflow fsf-preview

/**
 * O que o evento diz do deploy: { sha, base?, painel? } ou null quando não é um preview pronto da Vercel.
 * status: contexto "Vercel" (ou "Vercel – <projeto>"), state success; target_url = página do deploy no painel.
 * deployment_status: state success num environment "Preview…"; environment_url = URL do deploy.
 */
export function alvoDoEvento(nome, evento) {
  if (nome === "status") {
    if (evento?.state !== "success" || !/^Vercel(?: [–-] .+)?$/.test(evento?.context ?? "")) return null;
    return { sha: evento.sha, painel: evento.target_url ?? null };
  }
  if (nome === "deployment_status") {
    const ds = evento?.deployment_status;
    if (ds?.state !== "success" || !/^Preview\b/i.test(evento?.deployment?.environment ?? "")) return null;
    return { sha: evento.deployment.sha, base: origemDe(ds.environment_url) ?? null, painel: ds.log_url ?? ds.target_url ?? null };
  }
  return null;
}

/** Stories de um PR de protótipo, pelo marcador do gate; null se não for PR de protótipo. */
export function storiesDoPrototipo(corpo) {
  const m = /<!-- fsf:gate stage=prototipo(?: stories=([\d,]+))? -->/.exec(corpo ?? "");
  return m ? (m[1] ? m[1].split(",").filter(Boolean).map(Number) : []) : null;
}

function ghReal(args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
}

/** O job do workflow. gh(args, input) → stdout; nos testes, um gh falso. */
export function rodar(env = process.env, cwd = process.cwd(), gh = ghReal) {
  const api = (caminho) => JSON.parse(gh(["api", caminho]) || "null");
  const evento = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const repo = env.GITHUB_REPOSITORY;
  const alvo = alvoDoEvento(env.GITHUB_EVENT_NAME, evento);
  if (!alvo?.sha) return { ok: true, feito: [], motivo: "Evento que não é um preview pronto da Vercel." };
  const painel = projetoDoPainel(alvo.painel);
  const produto = nomeDoProduto(cwd);
  const feito = [];

  const prs = (api(`repos/${repo}/commits/${alvo.sha}/pulls`) ?? [])
    // Só o PR cujo último commit é este deploy: um deploy de commit antigo não sobrescreve os links do novo.
    .filter((p) => p.state === "open" && p.head?.sha === alvo.sha && p.head?.repo?.full_name === repo);
  for (const pr of prs) {
    const stories = storiesDoPrototipo(pr.body);
    if (!stories) continue;
    let nomes = [];
    try { nomes = (api(`repos/${repo}/contents/docs/specs?ref=${alvo.sha}`) ?? []).map((f) => f.name); } catch { /* sem docs/specs */ }
    const specs = nomes
      .filter((n) => stories.some((s) => new RegExp(`^${s}-.+\\.md$`).test(n)))
      .map((n) => {
        const caminho = `docs/specs/${n}`;
        const texto = gh(["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${caminho}?ref=${alvo.sha}`]);
        return { caminho, ...extrairRotas(texto) };
      });

    const comentarios = api(`repos/${repo}/issues/${pr.number}/comments?per_page=100`) ?? [];
    let base = alvo.base ?? urlDoComentarioVercel(comentarios, painel?.projeto);
    let origem = base ? "deploy" : null;
    if (!base) {
      base = aliasDoBranch({ ...painel, branch: pr.head.ref });
      origem = base ? "calculado" : null;
    }
    const corpo = secaoPreview({ base, origem, sha: alvo.sha, specs, produto, comentario: true });

    const meu = comentarios.find((c) => c?.user?.login === "github-actions[bot]" && String(c.body ?? "").startsWith(MARCADOR));
    if (meu && meu.body === corpo) { feito.push({ pr: pr.number, acao: "igual" }); continue; }
    if (meu) gh(["api", "--method", "PATCH", `repos/${repo}/issues/comments/${meu.id}`, "--input", "-"], JSON.stringify({ body: corpo }));
    else gh(["api", "--method", "POST", `repos/${repo}/issues/${pr.number}/comments`, "--input", "-"], JSON.stringify({ body: corpo }));
    feito.push({ pr: pr.number, acao: meu ? "atualizado" : "criado", base, origem });
  }
  return { ok: true, feito };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.env.GITHUB_EVENT_PATH || !existsSync(process.env.GITHUB_EVENT_PATH)) {
    console.error("Rode no workflow fsf-preview (falta GITHUB_EVENT_PATH).");
    process.exit(1);
  }
  const r = rodar();
  console.log(JSON.stringify(r, null, 2));
}
