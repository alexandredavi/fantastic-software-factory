#!/usr/bin/env node
// Abre (ou atualiza) o PR de gate de uma etapa: branch → commit → push → PR.
// O merge desse PR é a aprovação humana da etapa.
//
// node gate.mjs --stage discovery --branch docs/discovery --title "docs(discovery): …" \
//   --paths docs/product/discovery.md [--summary "texto"] [--stories 12,13] [--closes 12] [--allow-missing] [--cwd repo] [--body-file corpo.md] [--comment-file nota.md]
//
// Corpo do PR: --summary + checklist de templates/gates/<stage>.md + marcador <!-- fsf:gate … -->.
// No gate de spec, o corpo traz também a verificação determinística (spec-check.mjs), para ajudar a pessoa a
// decidir; numa revisão de PR já aberto, ela vai como comentário. Nada é aprovado sozinho.
//
// No gate de protótipo, o corpo traz a seção "Ver no preview": as rotas e os estados da seção Design da spec, com o
// endereço previsto do preview do branch quando dá para calcular sem adivinhar. O workflow fsf-preview do produto
// comenta a URL real do deploy quando ele termina (templates/app/fsf/preview-links.mjs, o mesmo código).
//
// --comment-file: num PR que já existe, o texto do arquivo vai como comentário, com o commit novo (ex.: o que a rodada
// de achados corrigiu em cada achado). O corpo do PR não é reescrito, então o --summary não aparece ali.
//
// Sempre imprime JSON. Sem git ou sem GitHub, não falha: diz o que ficou salvo e o que falta.

import { existsSync, readFileSync, writeFileSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { git, gh, defaultBranch, parseArgs, list, print, noGithubActions } from "./lib.mjs";
import { checkSpecs, secaoVerificacao } from "./spec-check.mjs";
import { vercelStatus } from "./deploy-status.mjs";
import { extrairRotas, secaoPreview, projetoDoPainel, aliasDoBranch, nomeDoProduto } from "../templates/app/fsf/preview-links.mjs";

// Verificação determinística da etapa, para ajudar a pessoa a decidir o merge (não aprova nada sozinha).
// Hoje só a spec tem; as outras etapas estão em docs/revisao-assistida.md.
export function verificarEtapa(cwd, stage, paths) {
  if (stage !== "spec") return null;
  const specs = paths.filter((p) => /^docs\/specs\/[^/]+\.md$/.test(p.replace(/\\/g, "/")));
  if (!specs.length) return null;
  const r = checkSpecs(specs, { cwd });
  if (!r.ok) return null;
  return {
    aprovadas: r.aprovadas,
    reprovados: r.specs.flatMap((s) => s.checks.filter((c) => !c.ok).map((c) => `${s.path}: ${c.titulo} (${c.detalhe})`)),
    secao: secaoVerificacao(r),
  };
}

// Seção "Ver no preview" do PR de protótipo. Na abertura do PR o deploy ainda não existe: o endereço é o alias do
// branch, calculado com o escopo e o projeto da Vercel lidos do deploy da main (commit status "Vercel"); sem deploy na
// main ou com um branch fora da regra segura, as rotas vão sem link e o comentário do fsf-preview traz os links.
export function previewDoGate(cwd, { stage, branch, paths, baseBranch, painelDaMain = (ref) => vercelStatus(cwd, ref)?.inspect } = {}) {
  if (stage !== "prototipo") return null;
  const specs = paths
    .map((p) => p.replace(/\\/g, "/"))
    .filter((p) => /^docs\/specs\/[^/]+\.md$/.test(p) && existsSync(join(cwd, p)))
    .map((caminho) => ({ caminho, ...extrairRotas(readFileSync(join(cwd, caminho), "utf8")) }));
  let painel = null;
  try { painel = projetoDoPainel(baseBranch ? painelDaMain(baseBranch) : null); } catch { painel = null; }
  const base = painel ? aliasDoBranch({ ...painel, branch }) : null;
  return secaoPreview({ base, origem: base ? "previsto" : null, specs, produto: nomeDoProduto(cwd) });
}

// De onde nasce o branch do gate: o padrão local, ou origin/<padrão> quando o local está atrás dele.
// Num git worktree a main local fica presa no checkout principal e não acompanha os merges; a sessão já
// está em origin/main, e criar o branch da main local atrasada esbarra nos próprios arquivos da etapa.
// Main local à frente (commit não empurrado) ou divergente continua sendo a base.
function pontoDePartida(cwd, baseBranch) {
  const hasBase = git(cwd, "rev-parse", "--verify", "--quiet", `refs/heads/${baseBranch}`).ok;
  const remoto = `origin/${baseBranch}`;
  const hasRemoto = git(cwd, "rev-parse", "--verify", "--quiet", `refs/remotes/${remoto}`).ok;
  // --no-track: o branch do gate não passa a seguir origin/main (o push -u liga ele ao próprio remoto).
  if (hasRemoto && (!hasBase || git(cwd, "merge-base", "--is-ancestor", baseBranch, remoto).ok)) return ["--no-track", remoto];
  return hasBase ? [baseBranch] : [];
}

export function gateMarker(stage, stories) {
  return `<!-- fsf:gate stage=${stage}${stories.length ? ` stories=${stories.join(",")}` : ""} -->`;
}

export function parseGateMarker(body) {
  const m = /<!-- fsf:gate stage=([\w-]+)(?: stories=([\d,]+))? -->/.exec(body ?? "");
  if (!m) return null;
  return { stage: m[1], stories: m[2] ? m[2].split(",").map(Number) : [] };
}

// Caminho que saiu do disco mas o git conhece (no HEAD ou no index): uma remoção que o gate tem que commitar,
// como os arquivos esteira-* que o migrar.mjs apaga. Caminho que nunca foi rastreado continua sendo "não encontrado".
export function removido(cwd, p) {
  if (existsSync(join(cwd, p))) return false;
  const noHead = git(cwd, "ls-tree", "-r", "--name-only", "HEAD", "--", p);
  if (noHead.ok && noHead.out !== "") return true;
  const noIndex = git(cwd, "ls-files", "--", p);
  return noIndex.ok && noIndex.out !== "";
}

const TEMPLATES = fileURLToPath(new URL("../templates/gates/", import.meta.url));

// Lê um arquivo ou diretório (recursivo) do working tree: [{ path, content }].
function readTree(cwd, rel) {
  const abs = join(cwd, rel);
  if (!existsSync(abs)) return [];
  if (!statSync(abs).isDirectory()) return [{ path: rel, content: readFileSync(abs) }];
  return readdirSync(abs).flatMap((name) => readTree(cwd, `${rel.replace(/\/$/, "")}/${name}`));
}

// PRs que o Mr. Whiz (v11+, com o gatilho issue_comment) atende por comentário: protótipo, spec e código.
const ETAPAS_COM_PEDIDO = new Set(["prototipo", "spec", "dev"]);
export const DICA_PEDIDO = "**Pedir uma mudança sem abrir o Claude:** comente neste PR `/whiz <o que mudar>` (quem tem escrita no repo). O Mr. Whiz reage com 👀, ajusta aqui mesmo, revisa de novo e responde. Se o pedido muda o que já foi aprovado, ele volta à etapa neste PR e registra em \"Alterações depois da aprovação\" na spec: o merge aprova também essa mudança.";
export function pedidoPorComentario(cwd, stage) {
  if (!ETAPAS_COM_PEDIDO.has(stage)) return false;
  const wf = join(cwd, ".github/workflows/fsf-whiz.yml");
  return existsSync(wf) && /^\s*issue_comment:/m.test(readFileSync(wf, "utf8"));
}

// Corpo do PR: resumo (da skill) + links do preview (protótipo) + verificação automática (quando a etapa tem) + checklist da etapa
// (templates/gates/<etapa>.md) + marcador.
export function buildBody({ cwd = ".", stage, stories = [], summary, bodyFile, closes = [], verificacao, preview }) {
  const parts = [];
  // "Closes #n" fecha a issue no merge e liga o PR à story (o status mostra a story em review).
  if (closes.length) parts.push(closes.map((n) => `Closes #${n}`).join("\n"));
  if (bodyFile) parts.push(readFileSync(resolve(cwd, bodyFile), "utf8").trim());
  else {
    parts.push(`## Gate: ${stage}\n\nO merge deste PR é a aprovação humana desta etapa da fábrica.`);
    if (summary) parts.push(`### Resumo\n\n${String(summary).trim()}`);
  }
  if (preview) parts.push(preview.trim());
  if (verificacao) parts.push(verificacao.trim());
  if (!bodyFile && pedidoPorComentario(cwd, stage)) parts.push(DICA_PEDIDO);
  if (!bodyFile) {
    const checklist = join(TEMPLATES, `${stage}.md`);
    if (existsSync(checklist)) parts.push(readFileSync(checklist, "utf8").trim());
  }
  parts.push(gateMarker(stage, stories));
  return parts.join("\n\n") + "\n";
}

export function openGate(opts) {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const { stage, branch, title } = opts;
  const allowMissing = Boolean(opts["allow-missing"]);
  const paths = list(opts.paths).filter((p) => !allowMissing || existsSync(join(cwd, p)) || removido(cwd, p));
  const stories = list(opts.stories).map(Number);
  const closes = list(opts.closes);
  if ([...stories, ...closes.map(Number)].some((n) => !Number.isInteger(n) || n <= 0)) {
    return { ok: false, error: "--stories e --closes aceitam só números de issue (ex.: 12,13)." };
  }
  if (!stage || !branch || !title || paths.length === 0) {
    return { ok: false, error: "Obrigatórios: --stage, --branch, --title, --paths" };
  }
  const removidos = paths.filter((p) => removido(cwd, p));
  const missing = paths.filter((p) => !existsSync(join(cwd, p)) && !removidos.includes(p));
  if (missing.length) return { ok: false, error: `Arquivos não encontrados: ${missing.join(", ")}` };
  const notaPath = typeof opts["comment-file"] === "string" ? resolve(cwd, opts["comment-file"]) : null;
  if (notaPath && !existsSync(notaPath)) return { ok: false, error: `--comment-file não encontrado: ${opts["comment-file"]}` };

  // Lida do working tree, que é a versão que vai para o commit.
  const verif = verificarEtapa(cwd, stage, paths);
  const base = { ok: true, stage, branch, paths, opened: false, ...(verif ? { verificacao: { aprovadas: verif.aprovadas, reprovados: verif.reprovados } } : {}) };
  if (!git(cwd, "rev-parse", "--is-inside-work-tree").ok) {
    return { ...base, reason: "Não é um repositório git: artefato salvo localmente, sem commit nem PR." };
  }

  // Caminhos ignorados pelo .gitignore (ex.: next-env.d.ts) fazem o git add e o stash falharem: ficam de fora,
  // antes de qualquer mudança no repo. core.quotePath=false: caminhos com acento voltam sem aspas.
  const ignored = new Set(git(cwd, "-c", "core.quotePath=false", "check-ignore", "--", ...paths).out.split("\n").filter(Boolean));
  if (ignored.size) paths.splice(0, paths.length, ...paths.filter((p) => !ignored.has(p)));
  if (paths.length === 0) return { ok: false, error: "Todos os caminhos estão no .gitignore: nada para commitar." };

  const baseBranch = defaultBranch(cwd);

  // Outra execução da mesma etapa (ex.: o Mr. Whiz no GitHub Actions) já empurrou este branch com trabalho que não
  // está aqui: para antes de trocar de branch ou commitar, em vez de falhar no push com um commit local divergente.
  if (git(cwd, "remote", "get-url", "origin").ok && git(cwd, "fetch", "--quiet", "origin", `refs/heads/${branch}`).ok) {
    const remoteTip = git(cwd, "rev-parse", "FETCH_HEAD").out;
    const hasLocal = git(cwd, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).ok;
    if (!hasLocal || !git(cwd, "merge-base", "--is-ancestor", remoteTip, `refs/heads/${branch}`).ok) {
      const open = gh(cwd, "pr", "list", "--head", branch, "--state", "open", "--json", "number,url");
      const pr = open.ok ? JSON.parse(open.out || "[]")[0] : null;
      return {
        ...base, committed: false, baseBranch, ...(pr ? { url: pr.url } : {}),
        reason: `O branch ${branch} já existe no GitHub com commits que não estão aqui (outra execução desta etapa, como o Mr. Whiz, chegou antes)${pr ? `: PR ${pr.url}` : ""}. Nada foi commitado nem empurrado. Revise o que já está lá antes de refazer.`,
      };
    }
  }

  const current = git(cwd, "branch", "--show-current").out;
  if (current !== branch) {
    const exists = git(cwd, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).ok;
    if (exists) {
      // Revisão de um gate já aberto, feita a partir de outro branch: guarda a versão nova dos artefatos,
      // tira do caminho (stash), troca de branch e reaplica por cima.
      const snapshot = paths.flatMap((p) => readTree(cwd, p));
      const hadChanges = git(cwd, "status", "--porcelain", "--", ...paths).out !== "";
      if (hadChanges) {
        const st = git(cwd, "stash", "push", "--include-untracked", "-m", `fsf-gate-${stage}`, "--", ...paths);
        if (!st.ok) return { ok: false, error: `Não consegui guardar os artefatos antes de trocar de branch: ${st.err}` };
      }
      const sw = git(cwd, "switch", branch);
      if (!sw.ok) {
        if (hadChanges) git(cwd, "stash", "pop");
        return { ok: false, error: `Não consegui trocar para o branch ${branch}: ${sw.err}` };
      }
      for (const f of snapshot) { mkdirSync(dirname(join(cwd, f.path)), { recursive: true }); writeFileSync(join(cwd, f.path), f.content); }
      // O stash levou as remoções junto e não é reaplicado: apaga de novo o que tinha saído do disco.
      for (const p of removidos) rmSync(join(cwd, p), { recursive: true, force: true });
      if (hadChanges) git(cwd, "stash", "drop");
    } else {
      const sw = git(cwd, "switch", "-c", branch, ...pontoDePartida(cwd, baseBranch));
      if (!sw.ok) return { ok: false, error: `Não consegui criar o branch ${branch}: ${sw.err}` };
    }
  }

  // git add -A leva as remoções; o que já saiu do index (git rm) não casa com o git add e vai pelo git rm --cached.
  const noDisco = paths.filter((p) => !removidos.includes(p));
  if (noDisco.length) {
    const add = git(cwd, "add", "-A", "--", ...noDisco);
    if (!add.ok) return { ok: false, error: `git add falhou: ${add.err}` };
  }
  if (removidos.length) {
    const rm = git(cwd, "rm", "-r", "--cached", "--quiet", "--ignore-unmatch", "--", ...removidos);
    if (!rm.ok) return { ok: false, error: `git rm falhou: ${rm.err}` };
  }
  // Só os caminhos da etapa entram no commit, mesmo que haja outras coisas no stage.
  const nothingStaged = git(cwd, "diff", "--cached", "--quiet", "--", ...paths).ok;
  let committed = false;
  if (!nothingStaged) {
    const c = git(cwd, "commit", "-m", title, "--", ...paths);
    if (!c.ok) return { ok: false, error: `git commit falhou: ${c.err}` };
    committed = true;
  }

  const hasOrigin = git(cwd, "remote", "get-url", "origin").ok;
  const ghOk = hasOrigin && gh(cwd, "repo", "view", "--json", "nameWithOwner").ok;
  if (!ghOk) {
    return { ...base, committed, baseBranch, reason: "Sem remoto no GitHub ou gh sem login: commit feito localmente, PR não aberto." };
  }

  // -u só fora do Actions: lá o upstream só sujaria o .git/config, que a claude-code-action restaura.
  const push = git(cwd, "push", ...(noGithubActions() ? [] : ["-u"]), "origin", branch);
  if (!push.ok) return { ok: false, error: `git push falhou: ${push.err}` };

  const existing = gh(cwd, "pr", "list", "--head", branch, "--state", "open", "--json", "number,url");
  const prs = existing.ok ? JSON.parse(existing.out || "[]") : [];
  if (prs.length) {
    // Revisão de um gate aberto: a verificação da versão nova vai como comentário (o corpo do PR pode ter
    // anotações da pessoa e não é reescrito).
    if (verif && committed) {
      const f = join(mkdtempSync(join(tmpdir(), "fsf-pr-")), "verificacao.md");
      writeFileSync(f, `${verif.secao.replace(/^### /, "### Nova versão — ")}\n`);
      gh(cwd, "pr", "comment", prs[0].url, "--body-file", f);
    }
    if (notaPath && committed) {
      const f = join(mkdtempSync(join(tmpdir(), "fsf-pr-")), "nota.md");
      // O texto vem primeiro: o painel reconhece a rodada de achados pelo começo do corpo ("## Achados corrigidos").
      writeFileSync(f, `${readFileSync(notaPath, "utf8").trim()}\n\nCommit \`${git(cwd, "rev-parse", "--short", "HEAD").out}\`\n`);
      gh(cwd, "pr", "comment", prs[0].url, "--body-file", f);
    }
    return { ...base, opened: true, existed: true, committed, baseBranch, url: prs[0].url };
  }

  const preview = previewDoGate(cwd, { stage, branch, paths, baseBranch });
  const body = buildBody({ cwd, stage, stories, summary: opts.summary, bodyFile: opts["body-file"], closes: closes.map(Number), verificacao: verif?.secao, preview });
  const bodyFile = join(mkdtempSync(join(tmpdir(), "fsf-pr-")), "body.md");
  writeFileSync(bodyFile, body);
  const pr = gh(cwd, "pr", "create", "--base", baseBranch, "--head", branch, "--title", title, "--body-file", bodyFile);
  if (!pr.ok) return { ok: false, error: `gh pr create falhou: ${pr.err}` };
  return { ...base, opened: true, existed: false, committed, baseBranch, url: pr.out.split("\n").pop() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = openGate(parseArgs(process.argv.slice(2)));
  print(result, result.ok ? 0 : 1);
}
