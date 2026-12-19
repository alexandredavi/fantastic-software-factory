#!/usr/bin/env node
// Coleta o estado da fábrica num repo de produto e imprime JSON.
// Determinístico e sem dependências: a skill /fsf formata a saída.
//
// Uso: node status.mjs [diretorio-do-produto]
// Fixture de testes: FSF_GH_FIXTURE=<arquivo.json> substitui as chamadas ao gh.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseGateMarker } from "./gate.mjs";
import { nomeDoProduto } from "./lib.mjs";
import { whizLocal } from "./whiz-local.mjs";

// Etapa do PR de gate aberto → estágio da story enquanto o PR não é mergeado.
const GATE_REVIEW_STAGE = { prototipo: "design-review", spec: "spec-review" };

// path: o que precisa existir no branch padrão; prPrefix: arquivos que um PR de gate dessa etapa toca.
// Na ordem da fábrica: o discovery vem antes do app (o nome do produto nasce nele).
const ARTIFACTS = {
  discovery: { path: "docs/product/discovery.md", prPrefix: "docs/product/discovery.md", gateBranch: "docs/discovery" },
  app: { path: "package.json", prPrefix: "package.json", gateBranch: "chore/setup" },
  prd: { path: "docs/product/prd.md", prPrefix: "docs/product/prd.md", gateBranch: "docs/prd" },
  backlog: { path: "docs/specs", prPrefix: "docs/specs/", gateBranch: "docs/backlog" },
  designSystem: { path: "docs/design/README.md", prPrefix: "docs/design/", gateBranch: "design/system" },
  // /fsf:deploy: o runbook ou a migração no build. Não é uma etapa da sequência: o nextStep só cobra quando alguma
  // story chega ao dev (ver precisaDoDeploy).
  deploy: { path: "docs/deploy.md", prPrefix: "docs/deploy.md", gateBranch: "chore/deploy", alt: "scripts/fsf/migrate.mjs" },
};

// Limite de branches do Neon (plano gratuito: 10 por projeto). Um é a produção e outro, o vercel-dev, que o Connect
// pelo console do Neon cria sozinho: sobram 8 para os previews, um por PR aberto (preview/<branch>). A integração só
// apaga o branch de um PR que terminou no PRÓXIMO preview, e só se o branch do Git já não existe. Com 7 PRs abertos
// resta uma vaga de folga para o PR seguinte e para um branch que ainda espera a limpeza: é a hora de avisar.
export const NEON_BRANCHES_GRATIS = 10;
export const NEON_BRANCHES_FIXOS = 2; // produção + vercel-dev
export const PRS_ABERTOS_AVISO = NEON_BRANCHES_GRATIS - NEON_BRANCHES_FIXOS - 1; // 7

// Estágios em que a story já tem (ou está para ter) código no produto, e status de spec já implementada.
const STAGES_COM_CODIGO = ["ready-for-dev", "in-review", "done"];
const SPECS_COM_CODIGO = ["dev", "done"];

function run(cmd, args, cwd) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// Branch padrão e a ref que representa o "aprovado".
// Com remoto: busca (git fetch) e compara com origin/<padrão>, porque o merge do gate acontece no GitHub
// e a main local costuma estar desatualizada. Sem remoto: a main local (o merge local é o gate).
export function resolveDefault(cwd) {
  if (run("git", ["rev-parse", "--is-inside-work-tree"], cwd) === null) return { name: null, ref: null, fetched: false };
  const hasOrigin = run("git", ["remote", "get-url", "origin"], cwd) !== null;
  const fetched = hasOrigin && !process.env.FSF_NO_FETCH && run("git", ["fetch", "--quiet", "origin"], cwd) !== null;
  let name = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd)?.replace(/^origin\//, "") ?? null;
  if (!name && hasOrigin) {
    const sym = run("git", ["ls-remote", "--symref", "origin", "HEAD"], cwd);
    name = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(sym ?? "")?.[1] ?? null;
  }
  if (!name) name = ["main", "master"].find((b) => run("git", ["rev-parse", "--verify", "--quiet", b], cwd) !== null) ?? null;
  if (!name) return { name: null, ref: null, fetched };
  const remoteRef = `refs/remotes/origin/${name}`;
  const ref = hasOrigin && run("git", ["rev-parse", "--verify", "--quiet", remoteRef], cwd) !== null ? `origin/${name}` : name;
  return { name, ref, fetched };
}

// Conteúdo de um arquivo no branch padrão (sem git, no disco); null se não existe.
function readAt(cwd, ref, path) {
  if (ref) return run("git", ["show", `${ref}:${path}`], cwd);
  return existsSync(join(cwd, path)) ? readFileSync(join(cwd, path), "utf8") : null;
}

// Um artefato só conta quando está no branch padrão (entrou por PR mergeado). Sem git, vale o disco.
function artifactState(cwd, ref, path) {
  if (ref) return run("git", ["cat-file", "-e", `${ref}:${path}`], cwd) !== null;
  return existsSync(join(cwd, path));
}

// Specs aprovadas (no branch padrão; sem git, no disco): issue, slug e status do frontmatter.
// O status da spec diz até onde a story foi aprovada: backlog → design → spec → dev → done.
export function readSpecFrontmatter(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ""))?.[1] ?? "";
  const field = (k) => {
    const raw = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(fm)?.[1];
    if (raw == null) return null;
    return raw.replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2").trim() || null;
  };
  return { issue: field("issue") ? Number(field("issue")) : null, slug: field("slug"), status: field("status") };
}

// A Técnica diz "Não se aplica" no Modelo de dados: a story não usa banco (conteúdo versionado, página estática).
// Retro do Fuça (2026-12-18): o produto inteiro era sem banco e o status cobrava o /fsf:deploy a cada story.
export function specSemBanco(text) {
  const corpo = /^###\s+Modelo de dados\s*\r?\n([\s\S]*?)(?=^#{2,3}\s|(?![\s\S]))/m.exec(text)?.[1] ?? "";
  return /^\s*_?N[ãa]o se aplica/i.test(corpo);
}

function listSpecs(cwd, ref) {
  let files = [];
  const read = (p) => (ref ? run("git", ["show", `${ref}:${p}`], cwd) : readFileSync(join(cwd, p), "utf8"));
  const existe = (p) => (ref ? run("git", ["cat-file", "-e", `${ref}:${p}`], cwd) !== null : existsSync(join(cwd, p)));
  if (ref) files = (run("git", ["ls-tree", "--name-only", `${ref}:docs/specs`], cwd) ?? "").split("\n").filter((f) => f.endsWith(".md")).map((f) => `docs/specs/${f}`);
  else if (existsSync(join(cwd, "docs/specs"))) files = readdirSync(join(cwd, "docs/specs")).filter((f) => f.endsWith(".md")).map((f) => `docs/specs/${f}`);
  return files.map((path) => {
    const text = read(path) ?? "";
    const fm = readSpecFrontmatter(text);
    // Só a spec aprovada e ainda não implementada disputa o código com outra (veja esperaDaStory).
    const recursos = fm.status === "spec" ? recursosDaSpec(text, existe) : null;
    return { path, ...fm, ...(specSemBanco(text) ? { semBanco: true } : {}), ...(recursos && (recursos.tabelas.length || recursos.arquivos.length) ? { recursos } : {}) };
  }).sort((a, b) => (a.issue ?? 0) - (b.issue ?? 0));
}

// Retro 2026-12-19 (Lida, #18 e #19): duas stories prontas para dev que criam a mesma tabela (a mesma migração) ou o
// mesmo arquivo de domínio novo não podem rodar ao mesmo tempo: os dois PRs nascem em conflito, com duas migrações de
// mesmo número, e o merge na ordem errada quebra o preview.

/** O que a Técnica cria: tabelas novas ou alteradas (Modelo de dados) e arquivos de domínio que ainda não existem. */
export function recursosDaSpec(text, existe = () => false) {
  const tecnica = text.split(/^##[ \t]+Técnica[ \t]*$/m)[1] ?? "";
  const modelo = /^###\s+Modelo de dados\s*$([\s\S]*?)(?=^#{2,3}\s|(?![\s\S]))/m.exec(tecnica)?.[1] ?? "";
  const tabelas = new Set();
  for (const linha of modelo.split("\n")) {
    const celulas = linha.split("|").map((c) => c.trim());
    if (celulas.length < 3 || /sem mudan[çc]a/i.test(linha)) continue;
    for (const m of celulas[1].matchAll(/`([A-Za-z_][\w]*)`/g)) tabelas.add(m[1]);
  }
  const arquivos = new Set([...tecnica.matchAll(/`(src\/lib\/domain\/[\w./-]+\.ts)`/g)].map((m) => m[1]).filter((p) => !existe(p)));
  return { tabelas: [...tabelas], arquivos: [...arquivos] };
}

/**
 * A story pronta para dev espera outra quando as duas criam a mesma coisa e a outra tem o PR de dev aberto ou, sem
 * PR, tem número menor. A regra é a mesma para as duas execuções, então só uma segue. null = pode rodar já.
 */
export function esperaDaStory(story, stories, specs) {
  if (story.stage !== "ready-for-dev") return null;
  const aprovada = (n) => specs.find((s) => s.issue === n && s.status === "spec" && s.recursos);
  const minha = aprovada(story.number);
  if (!minha) return null;
  const meus = [...minha.recursos.tabelas, ...minha.recursos.arquivos];
  const candidatas = [];
  for (const outra of stories) {
    if (outra.number === story.number || !["ready-for-dev", "in-review"].includes(outra.stage)) continue;
    const spec = aprovada(outra.number);
    if (!spec) continue;
    const dela = new Set([...spec.recursos.tabelas, ...spec.recursos.arquivos]);
    const em = meus.filter((r) => dela.has(r));
    if (!em.length) continue;
    const comPr = outra.stage === "in-review";
    if (comPr || outra.number < story.number) candidatas.push({ story: outra.number, pr: outra.pr?.number ?? null, em, comPr });
  }
  // A que já tem PR vem primeiro: é ela que precisa ser mergeada antes.
  const e = candidatas.sort((a, b) => Number(b.comPr) - Number(a.comPr) || a.story - b.story)[0];
  if (!e) return null;
  const lista = e.em.map((r) => `\`${r}\``).join(", ");
  const motivo = e.pr
    ? `a #${story.number} e a #${e.story} criam ${lista}, e o PR #${e.pr} da #${e.story} ainda está aberto: rode o dev da #${story.number} depois do merge dele, a partir da main (senão os dois PRs nascem em conflito, com migrações de mesmo número)`
    : `a #${story.number} e a #${e.story} criam ${lista} e as duas estão prontas para dev: a #${e.story} (número menor) vai primeiro, e o dev da #${story.number} roda depois do merge do PR dela (senão os dois PRs nascem em conflito, com migrações de mesmo número)`;
  return { story: e.story, pr: e.pr, em: e.em, motivo };
}

// O branch do PR de dev já tem teste de aceite para a story (algum AC-<n>.x em e2e/)? null = não deu para saber.
function hasAcceptanceTests(cwd, head, issue) {
  const ref = run("git", ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${head}`], cwd) !== null ? `origin/${head}`
    : run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${head}`], cwd) !== null ? head : null;
  if (!ref) return null;
  try {
    execFileSync("git", ["grep", "-q", "-E", `\\btest(\\.only)?\\(\\s*["'\`]AC-${issue}\\.[0-9]+`, ref, "--", "e2e"], { cwd, stdio: "ignore" });
    return true;
  } catch (e) {
    return e.status === 1 ? false : null; // 1 = nenhum teste com o AC; outro código = erro do git
  }
}

// Branch de gate só local (sem PR): o artefato está nele mas ainda não no padrão.
function pendingLocalBranch(cwd, ref, gateBranch, path) {
  if (!ref || !gateBranch) return null;
  return run("git", ["cat-file", "-e", `refs/heads/${gateBranch}:${path}`], cwd) !== null ? gateBranch : null;
}

function loadGh(cwd) {
  const fixture = process.env.FSF_GH_FIXTURE;
  if (fixture) return { available: true, ...JSON.parse(readFileSync(fixture, "utf8")) };

  if (run("gh", ["--version"], cwd) === null) return { available: false, reason: "gh não instalado" };
  if (run("gh", ["repo", "view", "--json", "name"], cwd) === null) {
    return { available: false, reason: "repo sem remoto no GitHub ou gh sem login" };
  }
  const issues = JSON.parse(
    run("gh", ["issue", "list", "--state", "all", "--limit", "500", "--json", "number,title,state,labels,body"], cwd) ?? "[]"
  );
  const prs = JSON.parse(
    run("gh", ["pr", "list", "--state", "open", "--json", "number,title,url,headRefName,headRefOid,body,files,reviews,commits"], cwd) ?? "[]"
  );
  // Variáveis do Actions (FSF_AUTOMERGE). Sem permissão para ler, fica vazio: o status só não sabe do merge automático.
  const variables = JSON.parse(run("gh", ["variable", "list", "--json", "name,value"], cwd) ?? "[]");
  // Para o aviso de branches do Neon: PRs fechados e os branches que ainda existem no GitHub. null = não deu para ler.
  const closedPrs = JSON.parse(run("gh", ["pr", "list", "--state", "closed", "--limit", "100", "--json", "number,headRefName,isCrossRepository"], cwd) ?? "null");
  const branchesOut = run("gh", ["api", "repos/{owner}/{repo}/branches?per_page=100", "--paginate", "--jq", ".[].name"], cwd);
  const branches = branchesOut === null ? null : branchesOut.split("\n").map((b) => b.trim()).filter(Boolean);
  return { available: true, issues, prs, variables, closedPrs, branches };
}

// O épico da story: o /fsf:backlog escreve "**Épico:** #<n>" no corpo dela (backlog.mjs, renderStoryBody).
export function epicoDaStory(body) {
  const m = /\*\*Épico:\*\*\s*#(\d+)/.exec(String(body ?? ""));
  return m ? Number(m[1]) : null;
}

const labelNames = (item) => (item.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
const has = (item, label) => labelNames(item).includes(label);

// backlog → design-review → design-approved → spec-review → ready-for-dev → in-review → done
function storyStage(story, prsByIssue, gatesByIssue = new Map()) {
  if (story.state === "CLOSED") return "done";
  if (prsByIssue.has(story.number)) return "in-review";
  // Um PR de gate aberto (inclusive revisão de algo já aprovado) vence a label: o próximo passo é o merge dele.
  const gate = gatesByIssue.get(story.number);
  if (gate?.stage === "spec-review") return "spec-review";
  if (has(story, "ready-for-dev") || has(story, "spec:approved")) return "ready-for-dev";
  if (gate?.stage === "design-review") return "design-review";
  if (has(story, "design:approved")) return "design-approved";
  return "backlog";
}

function linkedIssues(pr) {
  const nums = new Set();
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;
  for (const m of (pr.body ?? "").matchAll(re)) nums.add(Number(m[1]));
  const branch = /^(?:feat|fix|chore)\/(\d+)-/.exec(pr.headRefName ?? "");
  if (branch) nums.add(Number(branch[1]));
  return [...nums];
}

// Identidade git do Mr. Whiz (fsf-whiz.yml): um commit dela no PR = o PR veio do Mr. Whiz, que revisa no fim do job.
export const WHIZ_EMAIL = "fsf-whiz@users.noreply.github.com";
// PRs abertos antes do nome Mr. Whiz trazem a identidade antiga do piloto.


// Veredito do /fsf:review para o commit atual do PR: <!-- fsf:review sha=<commit> bloqueia=<sim|nao> -->.
// Vale o review mais recente com o marcador do headRefOid; null = esse commit ainda não foi revisado.
export function reviewVerdict(pr) {
  if (!pr?.headRefOid) return null;
  const re = /<!-- fsf:review sha=([0-9a-f]{7,40}) bloqueia=(sim|nao) -->/;
  const reviews = [...(pr.reviews ?? [])].sort((a, b) => String(a.submittedAt ?? "").localeCompare(String(b.submittedAt ?? "")));
  let verdict = null;
  for (const r of reviews) {
    const m = re.exec(r.body ?? "");
    if (m && pr.headRefOid.startsWith(m[1]) && m[1].length >= 7) verdict = { bloqueia: m[2] === "sim" };
  }
  return verdict;
}

const fromWhiz = (pr) => (pr.commits ?? []).some((c) => (c.authors ?? []).some((a) => (a.email ?? "").toLowerCase() === WHIZ_EMAIL));

function pendingStagePr(prs, path) {
  return prs.find((pr) => (pr.files ?? []).some((f) => (f.path ?? f) === path || (f.path ?? f).startsWith(path)));
}

export function collect(cwd) {
  const def = resolveDefault(cwd);
  const gh = loadGh(cwd);
  const prs = gh.available ? gh.prs : [];

  const artifacts = {};
  for (const [key, { path, prPrefix, gateBranch, alt }] of Object.entries(ARTIFACTS)) {
    const merged = artifactState(cwd, def.ref, path) || (alt ? artifactState(cwd, def.ref, alt) : false);
    const pr = merged ? null : pendingStagePr(prs, prPrefix) ?? (alt ? pendingStagePr(prs, alt) : undefined);
    const localBranch = merged || pr ? null : pendingLocalBranch(cwd, def.ref, gateBranch, path);
    artifacts[key] = { path, merged, pendingPr: pr ? { number: pr.number, url: pr.url } : null, pendingBranch: localBranch };
  }

  const prsByIssue = new Map();
  const gatesByIssue = new Map();
  for (const pr of prs) {
    const ref = { number: pr.number, url: pr.url, head: pr.headRefName, review: reviewVerdict(pr), fromWhiz: fromWhiz(pr) };
    const gate = parseGateMarker(pr.body);
    if (gate && GATE_REVIEW_STAGE[gate.stage]) {
      const stage = GATE_REVIEW_STAGE[gate.stage];
      // Dois gates abertos para a mesma story: o de spec (etapa mais avançada) prevalece.
      for (const n of gate.stories) if (gatesByIssue.get(n)?.stage !== "spec-review") gatesByIssue.set(n, { ...ref, stage });
    } else {
      for (const n of linkedIssues(pr)) prsByIssue.set(n, ref);
    }
  }

  const all = gh.available ? gh.issues : [];
  const epics = all.filter((i) => has(i, "type:epic"));
  const stories = all
    .filter((i) => has(i, "type:story"))
    .map((s) => {
      const stage = storyStage(s, prsByIssue, gatesByIssue);
      const gate = gatesByIssue.get(s.number);
      const devPr = stage === "in-review" ? prsByIssue.get(s.number) : null;
      const pr = devPr ? { number: devPr.number, url: devPr.url, head: devPr.head } : stage === gate?.stage ? { number: gate.number, url: gate.url } : null;
      const tested = stage === "in-review" && pr?.head ? hasAcceptanceTests(cwd, pr.head, s.number) : null;
      return {
        number: s.number, title: s.title, epic: epicoDaStory(s.body), stage, pr,
        ...(tested === null ? {} : { acceptanceTests: tested }),
        ...(devPr ? { review: devPr.review, fromWhiz: devPr.fromWhiz } : {}),
      };
    })
    .sort((a, b) => a.number - b.number);
  const specs = listSpecs(cwd, def.ref);
  for (const s of stories) {
    const espera = esperaDaStory(s, stories, specs);
    if (espera) s.espera = espera;
  }

  // Mr. Whiz instalado no branch padrão: ele roda o dev e os testes no GitHub Actions quando a spec é mergeada.
  const whiz = artifactState(cwd, def.ref, ".github/workflows/fsf-whiz.yml");
  // Merge automático do PR da story (Mr. Whiz v8): variável do repo FSF_AUTOMERGE=dev.
  const vars = gh.available ? gh.variables ?? [] : [];
  const automerge = whiz && vars.some((v) => v.name === "FSF_AUTOMERGE" && String(v.value).trim() === "dev");
  // Spec pelo Mr. Whiz: o fsf-gates dispara a etapa spec quando o protótipo é aprovado. Desliga com a variável
  // FSF_WHIZ_SPEC=manual.
  const whizSpec = whiz && !vars.some((v) => v.name === "FSF_WHIZ_SPEC" && String(v.value).trim() === "manual");
  // Esta execução é o próprio Mr. Whiz: ninguém responde, e a etapa segue sem esperar por ele. No GitHub Actions
  // (o workflow fsf-whiz) ou nesta máquina, com o /fsf:whiz local <n> ativo (.fsf/whiz-local.json, whiz-local.mjs).
  const noActions = process.env.GITHUB_WORKFLOW === "fsf-whiz";
  const local = noActions ? null : whizLocal(cwd);
  const rodandoNoWhiz = noActions || Boolean(local);
  const whizOnde = noActions ? "actions" : local ? "local" : null;

  const count = (stage) => stories.filter((s) => s.stage === stage).length;
  const summary = {
    epics: epics.length,
    stories: stories.length,
    backlog: count("backlog"),
    designReview: count("design-review"),
    designApproved: count("design-approved"),
    specReview: count("spec-review"),
    readyForDev: count("ready-for-dev"),
    inReview: count("in-review"),
    done: count("done"),
  };

  const neon = gh.available && artifacts.deploy.merged ? neonBranches(prs, gh.closedPrs, gh.branches, def.name) : null;
  return {
    cwd, nome: nomeDoProduto(cwd), defaultBranch: def.name, comparedTo: def.ref, fetched: def.fetched,
    github: gh.available ? "ok" : gh.reason, artifacts, summary,
    epics: epics.map((e) => ({ number: e.number, title: e.title, state: e.state })).sort((a, b) => a.number - b.number),
    stories, specs, whiz, automerge, whizSpec, rodandoNoWhiz, whizOnde,
    ...(local ? { whizLocal: { story: local.story, etapa: local.etapa, automerge: local.automerge, inicio: local.inicio } } : {}),
    neon, avisos: neon?.avisos ?? [],
    next: nextStep(artifacts, stories, gh.available, def.name, { whiz: whiz && !rodandoNoWhiz, automerge, whizSpec: whizSpec && !rodandoNoWhiz, specs }),
  };
}

// Aviso (não bloqueia): os previews vão encher o plano gratuito do Neon? PRs de fork não ganham preview com banco.
// Um PR fechado cujo branch ainda existe no GitHub segura o seu preview/* para sempre: a limpeza só apaga o branch do
// Neon quando o branch do Git some.
export function neonBranches(prs, closedPrs, branches, defaultName = "main") {
  const doRepo = (pr) => !pr.isCrossRepository;
  const abertos = prs.filter(doRepo);
  const cabecasAbertas = new Set(abertos.map((p) => p.headRefName));
  const vivos = branches ? new Set(branches) : null;
  const vistos = new Set();
  const orfaos = vivos && closedPrs
    ? closedPrs.filter((p) => doRepo(p) && p.headRefName !== defaultName && vivos.has(p.headRefName) && !cabecasAbertas.has(p.headRefName) && !vistos.has(p.headRefName) && vistos.add(p.headRefName))
      .map((p) => ({ pr: p.number, branch: p.headRefName }))
    : null;
  const avisos = [];
  if (abertos.length >= PRS_ABERTOS_AVISO) {
    avisos.push(`${abertos.length} PRs abertos: cada um tem um branch preview/* no Neon, e o plano gratuito tem ${NEON_BRANCHES_GRATIS} (${NEON_BRANCHES_FIXOS} ficam com a produção e o vercel-dev). Perto do limite, o próximo preview falha com "Resource provisioning failed". Mergeie ou feche PRs (apagando o branch) antes de abrir outros.`);
  }
  if (orfaos?.length) {
    const lista = orfaos.slice(0, 10).map((o) => `#${o.pr} (${o.branch})`).join(", ");
    avisos.push(`PRs fechados com o branch ainda no GitHub: ${lista}${orfaos.length > 10 ? ` e mais ${orfaos.length - 10}` : ""}. Cada um segura um branch preview/* no Neon para sempre, porque a integração só o apaga quando o branch do Git some: apague o branch (botão Delete branch no PR) e ligue Automatically delete head branches no GitHub.`);
  }
  return { prsAbertos: abertos.length, limiteAviso: PRS_ABERTOS_AVISO, branchesOrfaos: orfaos, avisos };
}

// Alguma story já chegou ao dev (ou passou dele)? A primeira, para o reason; null = nenhuma.
export function precisaDoDeploy(stories, specs = []) {
  // Story cuja spec diz que não usa banco não precisa do deploy (a migração no build e o Neon são só para o banco).
  const semBanco = new Set(specs.filter((s) => s.semBanco).map((s) => s.issue));
  const story = stories.find((s) => STAGES_COM_CODIGO.includes(s.stage) && !semBanco.has(s.number));
  if (story) return { story: story.number, onde: `está em ${story.stage}` };
  const spec = specs.find((s) => SPECS_COM_CODIGO.includes(s.status) && !s.semBanco);
  if (spec) return { story: spec.issue, onde: `tem a spec em status: ${spec.status}` };
  return null;
}

export function nextStep(artifacts, stories, ghAvailable, defaultName = "main", { whiz = false, automerge = false, whizSpec = false, specs = [] } = {}) {
  const waiting = (key, cmd) => {
    const a = artifacts[key];
    if (a.merged) return null;
    if (a.pendingPr) return { action: "merge", command: cmd, reason: `Revisar e mergear o PR #${a.pendingPr.number} (${a.path})`, pr: a.pendingPr };
    if (a.pendingBranch) {
      return { action: "merge", command: cmd, branch: a.pendingBranch, reason: `Revisar e mergear o branch ${a.pendingBranch} em ${defaultName}: sem PR no GitHub, o merge local é o gate` };
    }
    return { action: "run", command: cmd, reason: `${a.path} ainda não existe no branch padrão` };
  };

  // O discovery vem primeiro, mesmo sem git nem GitHub: dele sai o nome do produto, que dá nome ao repositório
  // (criado no fim do discovery) e ao app (o /fsf:setup usa o nome no package.json).
  const discovery = waiting("discovery", "/fsf:discovery");
  if (discovery) {
    return discovery.action === "run"
      ? { ...discovery, reason: `${artifacts.discovery.path} ainda não existe: o discovery vem primeiro, porque dele sai o nome do produto, que dá nome ao repositório e ao app` }
      : discovery;
  }
  const app = waiting("app", "/fsf:setup");
  if (app) {
    return app.action === "run" && !ghAvailable
      ? { ...app, reason: `${app.reason}. Sem repositório no GitHub: o /fsf:setup oferece criá-lo com o nome do produto antes de montar o app` }
      : app;
  }
  const prd = waiting("prd", "/fsf:prd");
  if (prd) return prd;

  // "github", não "setup": o nome antigo se confundia com o comando /fsf:setup (que monta o app).
  if (!ghAvailable) return { action: "github", command: null, reason: "Conecte o repo ao GitHub (gh auth login + remoto) para seguir para o /fsf:backlog" };
  if (stories.length === 0) return { action: "run", command: "/fsf:backlog", reason: "Nenhuma story com a label type:story" };
  const backlogMd = waiting("backlog", "/fsf:backlog");
  if (backlogMd) return backlogMd;

  const ds = waiting("designSystem", "/fsf:design-system");
  if (ds) return ds;

  const first = (stage) => stories.find((s) => s.stage === stage);
  const review = first("in-review");
  if (review && review.acceptanceTests === false) {
    return { action: "run", command: `/fsf:testes ${review.number}`, reason: `O PR #${review.pr.number} da story #${review.number} ainda não tem testes de aceite (a rastreabilidade do CI falha)`, story: review.number, pr: review.pr };
  }
  // Retro do Lida (2026-12-07): o /fsf:dev da primeira story com login precisou de banco em produção, o banco nasceu
  // pelo Storage da Vercel e o /fsf:deploy nunca rodou. Nove previews depois, o Neon Free chegou a 10 branches e todo
  // preview novo falhou ("Resource provisioning failed"). O deploy vem antes do próximo dev (e do merge de uma story).
  const comCodigo = artifacts.deploy && !artifacts.deploy.merged ? precisaDoDeploy(stories, specs) : null;
  if (comCodigo) {
    const porque = `a story #${comCodigo.story} ${comCodigo.onde} e o produto ainda não tem o /fsf:deploy (nem docs/deploy.md nem scripts/fsf/migrate.mjs no branch padrão). Sem ele, o build da Vercel não migra o banco, e o banco acaba criado pelo Storage da Vercel, cujos branches de preview não são apagados: o plano gratuito do Neon (10 branches) acaba depois de alguns PRs e todo preview passa a falhar ("Resource provisioning failed"). O /fsf:deploy instala a migração no build e guia a integração Neon-Managed, com limpeza automática dos branches`;
    const d = artifacts.deploy;
    if (d.pendingPr) return { action: "merge", command: "/fsf:deploy", pr: d.pendingPr, reason: `Revisar e mergear o PR #${d.pendingPr.number} do /fsf:deploy antes do próximo dev: ${porque}` };
    if (d.pendingBranch) return { action: "merge", command: "/fsf:deploy", branch: d.pendingBranch, reason: `Revisar e mergear o branch ${d.pendingBranch} em ${defaultName} antes do próximo dev: ${porque}` };
    return { action: "run", command: "/fsf:deploy", reason: `Rode o /fsf:deploy antes do próximo dev: ${porque}` };
  }
  if (review) return reviewStep(review, { whiz, automerge });
  const gated = first("spec-review") ?? first("design-review");
  if (gated) {
    const cmd = gated.stage === "spec-review" ? "/fsf:spec" : "/fsf:prototipo";
    const what = gated.stage === "spec-review" ? "da spec técnica" : "do protótipo";
    return { action: "merge", command: `${cmd} ${gated.number}`, pr: gated.pr, story: gated.number, reason: `Revisar e mergear o PR #${gated.pr.number} ${what} da story #${gated.number}` };
  }
  // A story que espera outra (esperaDaStory) cede a vez para a próxima que pode seguir.
  const ready = stories.find((s) => s.stage === "ready-for-dev" && !s.espera) ?? first("ready-for-dev");
  if (ready && whiz) {
    return {
      action: "wait", command: `/fsf:dev ${ready.number} --local`, story: ready.number,
      reason: `O Mr. Whiz roda o dev e os testes da story #${ready.number} no GitHub Actions quando a spec é mergeada: acompanhe a aba Actions e o PR feat/${ready.number}-*. Se a spec foi aprovada antes de o Mr. Whiz ser instalado, ele nunca vai disparar sozinho: dispare no Actions com /fsf:whiz ${ready.number}. Rode o dev aqui (com --local) só se o Mr. Whiz falhou.`,
    };
  }
  if (ready) return { action: "run", command: `/fsf:dev ${ready.number}`, reason: `Story #${ready.number} está pronta para desenvolvimento`, story: ready.number };
  const designed = first("design-approved");
  if (designed && whizSpec) {
    return {
      action: "wait", command: `/fsf:spec ${designed.number} --local`, story: designed.number,
      reason: `O Mr. Whiz escreve a spec da story #${designed.number} no GitHub Actions quando o protótipo é mergeado e dá o parecer no PR docs/spec-${designed.number}-*: acompanhe a aba Actions. O merge do PR da spec continua sendo seu. Se o protótipo foi aprovado antes de o Mr. Whiz ser instalado, ele nunca vai disparar sozinho: dispare no Actions com /fsf:whiz ${designed.number} spec. Rode a spec aqui (com --local) só se o Mr. Whiz falhou.`,
    };
  }
  if (designed) return { action: "run", command: `/fsf:spec ${designed.number}`, reason: `Story #${designed.number} tem protótipo aprovado e falta a spec técnica`, story: designed.number };
  const backlog = first("backlog");
  if (backlog) return { action: "run", command: `/fsf:prototipo ${backlog.number}`, reason: `Story #${backlog.number} ainda não tem protótipo aprovado`, story: backlog.number };

  return { action: "run", command: "/fsf:release", reason: "Todas as stories estão concluídas" };
}

// PR de story em review. Com o Mr. Whiz instalado, o review é dele, no Actions (sessão nova): não há review manual.
function reviewStep(story, { whiz, automerge }) {
  const n = story.number;
  const pr = story.pr;
  const base = { story: n, pr };
  const reReview = `/fsf:whiz ${n} review`;
  if (story.review?.bloqueia) {
    return {
      ...base, action: "run", command: `/fsf:dev ${n}`,
      reason: `O review da fábrica apontou bloqueio no PR #${pr.number}: corrija no mesmo PR (o /fsf:dev continua no branch dele)${whiz ? ` e peça o review de novo com ${reReview}` : " e rode o /fsf:review de novo"}`,
    };
  }
  if (story.review) {
    if (automerge) {
      return {
        ...base, action: "wait", command: reReview,
        reason: `O review da fábrica liberou o PR #${pr.number} e o merge automático está ligado: o Mr. Whiz mergeia quando o CI do commit está verde. Se ele não mergeou, veja o resumo do job (CI vermelho ou label fsf:segurar) e rode ${reReview}.`,
      };
    }
    return { ...base, action: "merge", command: null, reason: `O review da fábrica liberou o PR #${pr.number} da story #${n}: revise o preview e mergeie (o merge é o gate)` };
  }
  if (whiz && story.fromWhiz) {
    return {
      ...base, action: "wait", command: reReview,
      reason: `O Mr. Whiz revisa o PR #${pr.number} no fim do job${automerge ? " e mergeia se o review não apontar bloqueio e o CI estiver verde" : ""}: acompanhe a aba Actions. ${reReview} é só para quando o review do Mr. Whiz não rodou ou o PR mudou depois dele.`,
    };
  }
  if (whiz) {
    return {
      ...base, action: "run", command: reReview,
      reason: `PR #${pr.number} da story #${n} aguarda review: o Mr. Whiz revisa no Actions, numa sessão sem contexto de quem escreveu${automerge ? ", e mergeia sem bloqueio e com o CI verde" : ""}`,
    };
  }
  return { ...base, action: "run", command: `/fsf:review ${pr.number}`, reason: `PR #${pr.number} da story #${n} aguarda review` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const cwd = resolve(process.argv[2] ?? process.cwd());
  process.stdout.write(JSON.stringify(collect(cwd), null, 2) + "\n");
}
