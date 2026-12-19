import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openGate, gateMarker, parseGateMarker, buildBody } from "./gate.mjs";

const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

function productRepo({ remote = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "fsf-gate-"));
  const dir = join(root, "produto");
  mkdirSync(dir);
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.email", "t@example.com");
  sh(dir, "config", "user.name", "t");
  writeFileSync(join(dir, "README.md"), "# p\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "init");
  if (remote) {
    const bare = join(root, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
    sh(dir, "remote", "add", "origin", bare);
    sh(dir, "push", "-q", "-u", "origin", "main");
    sh(dir, "remote", "set-head", "origin", "main");
  }
  const log = join(root, "gh.log");
  process.env.FSF_FAKE_GH = log;
  return { dir, root, log, bare: join(root, "origin.git") };
}

function writeArtifact(dir, path = "docs/product/discovery.md") {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), "# Discovery\n");
  return path;
}

test("marcador de gate ida e volta", () => {
  assert.equal(gateMarker("spec", [12, 13]), "<!-- fsf:gate stage=spec stories=12,13 -->");
  assert.deepEqual(parseGateMarker(`texto\n${gateMarker("spec", [12, 13])}`), { stage: "spec", stories: [12, 13] });
  assert.deepEqual(parseGateMarker(gateMarker("discovery", [])), { stage: "discovery", stories: [] });
  assert.equal(parseGateMarker("sem marcador"), null);
});

test("corpo do PR: resumo + checklist da etapa + marcador", () => {
  const body = buildBody({ stage: "discovery", stories: [], summary: "Produto X para freelancers." });
  assert.match(body, /## Gate: discovery/);
  assert.match(body, /### Resumo\n\nProduto X para freelancers\./);
  assert.match(body, /### Checklist do revisor/);
  assert.match(body, /\/fsf:prd/);
  assert.ok(body.trimEnd().endsWith("<!-- fsf:gate stage=discovery -->"));
});

test("etapa sem checklist ainda gera corpo válido", () => {
  const body = buildBody({ stage: "inexistente", stories: [3] });
  assert.match(body, /## Gate: inexistente/);
  assert.match(body, /stories=3/);
});

test("argumentos obrigatórios", () => {
  assert.equal(openGate({ stage: "discovery" }).ok, false);
});

test("arquivo inexistente é erro", () => {
  const { dir } = productRepo();
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "t", paths: "docs/nao-existe.md" });
  assert.equal(r.ok, false);
  assert.match(r.error, /não encontrados/);
});

test("fora de um repo git: salva local, não falha", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-nogit-"));
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "t", paths: path });
  assert.equal(r.ok, true);
  assert.equal(r.opened, false);
  assert.match(r.reason, /Não é um repositório git/);
});

test("sem remoto: commita no branch, não abre PR", () => {
  const { dir } = productRepo({ remote: false });
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "docs(discovery): x", paths: path });
  assert.equal(r.ok, true);
  assert.equal(r.opened, false);
  assert.equal(r.committed, true);
  assert.equal(sh(dir, "branch", "--show-current"), "docs/discovery");
  assert.equal(sh(dir, "log", "-1", "--format=%s"), "docs(discovery): x");
});

test("com remoto: branch a partir do padrão, push e PR com marcador", () => {
  const { dir, log, bare } = productRepo();
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "docs(discovery): x", paths: path, stories: "" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.opened, true);
  assert.equal(r.url, "https://github.com/fake/produto/pull/1");
  assert.equal(r.baseBranch, "main");
  assert.match(execFileSync("git", ["ls-remote", bare], { encoding: "utf8" }), /refs\/heads\/docs\/discovery/);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const create = calls.find((c) => c[0] === "pr" && c[1] === "create");
  assert.ok(create, "gh pr create não foi chamado");
  assert.deepEqual(create.slice(2, 6), ["--base", "main", "--head", "docs/discovery"]);
  const body = readFileSync(create[create.indexOf("--body-file") + 1], "utf8");
  assert.match(body, /<!-- fsf:gate stage=discovery -->/);
});

test("rodar de novo sem mudanças não cria commit vazio", () => {
  const { dir } = productRepo({ remote: false });
  const path = writeArtifact(dir);
  openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "t", paths: path });
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "t", paths: path });
  assert.equal(r.committed, false);
  assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "2");
});

test("stories entram no marcador", () => {
  const { dir, log } = productRepo();
  const path = writeArtifact(dir, "docs/specs/12-timer.md");
  openGate({ cwd: dir, stage: "spec", branch: "docs/spec-12", title: "t", paths: path, stories: "12,13" });
  const create = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((c) => c[1] === "create");
  assert.match(readFileSync(create[create.indexOf("--body-file") + 1], "utf8"), /stories=12,13/);
  assert.ok(existsSync(join(dir, path)));
});

test("revisão: o gate não leva para o commit o que já estava no stage", () => {
  const { dir } = productRepo({ remote: false });
  writeFileSync(join(dir, "segredo.txt"), "x");
  sh(dir, "add", "segredo.txt");
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "t", paths: path });
  assert.equal(r.committed, true);
  const files = sh(dir, "show", "--name-only", "--format=", "HEAD").split("\n");
  assert.deepEqual(files, ["docs/product/discovery.md"]);
});

test("revisão: revisar um gate aberto a partir da main reaproveita o branch", () => {
  const { dir } = productRepo({ remote: false });
  const path = writeArtifact(dir);
  openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "v1", paths: path });
  sh(dir, "switch", "-q", "main");
  mkdirSync(join(dir, "docs/product"), { recursive: true });
  writeFileSync(join(dir, path), "# Discovery v2\n");
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "v2", paths: path });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.committed, true);
  assert.equal(sh(dir, "branch", "--show-current"), "docs/discovery");
  assert.equal(readFileSync(join(dir, path), "utf8"), "# Discovery v2\n");
  assert.equal(sh(dir, "log", "-1", "--format=%s"), "v2");
  assert.equal(sh(dir, "stash", "list"), "");
});

test("F3: --closes põe Closes #n no topo do corpo (PR de dev ligado à story)", () => {
  const body = buildBody({ stage: "dev", stories: [], summary: "x", closes: [12, 13] });
  assert.match(body, /^Closes #12\nCloses #13\n\n## Gate: dev/);
});

test("F3: --allow-missing ignora caminhos inexistentes (PR de dev com caminhos opcionais)", () => {
  const { dir } = productRepo({ remote: false });
  const path = writeArtifact(dir, "src/app/x.tsx");
  const r = openGate({ cwd: dir, stage: "dev", branch: "feat/12-x", title: "feat(#12): x", paths: `${path},drizzle,e2e`, "allow-missing": true, closes: "12" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.paths, [path]);
  assert.equal(openGate({ cwd: dir, stage: "dev", branch: "feat/12-x", title: "t", paths: "drizzle" }).ok, false);
  assert.equal(openGate({ cwd: dir, stage: "dev", branch: "feat/12-x", title: "t", paths: "drizzle", "allow-missing": true }).ok, false, "precisa de pelo menos um caminho");
});

test("revisão F3: --closes e --stories só aceitam números", () => {
  const { dir } = productRepo({ remote: false });
  const path = writeArtifact(dir);
  assert.match(openGate({ cwd: dir, stage: "dev", branch: "feat/1-x", title: "t", paths: path, closes: "abc" }).error, /só números/);
  assert.match(openGate({ cwd: dir, stage: "spec", branch: "docs/x", title: "t", paths: path, stories: "12,x" }).error, /só números/);
});

test("dry-run F6: caminho ignorado pelo .gitignore fica de fora em vez de quebrar o git add", () => {
  const { dir } = productRepo({ remote: false });
  writeFileSync(join(dir, ".gitignore"), "next-env.d.ts\n");
  writeFileSync(join(dir, "next-env.d.ts"), "// gerado\n");
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "setup", branch: "chore/setup", title: "t", paths: `${path},next-env.d.ts` });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.paths, [path]);
});

test("revisão F6: reabrir um gate com caminho ignorado não deixa stash nem index sujo", () => {
  const { dir } = productRepo({ remote: false });
  writeFileSync(join(dir, ".gitignore"), "next-env.d.ts\n");
  writeFileSync(join(dir, "next-env.d.ts"), "// gerado\n");
  const path = writeArtifact(dir);
  openGate({ cwd: dir, stage: "setup", branch: "chore/setup", title: "v1", paths: path });
  sh(dir, "switch", "-q", "main");
  mkdirSync(join(dir, "docs/product"), { recursive: true });
  writeFileSync(join(dir, path), "# v2\n");
  const r = openGate({ cwd: dir, stage: "setup", branch: "chore/setup", title: "v2", paths: `${path},next-env.d.ts` });
  assert.equal(r.ok, true, r.error);
  assert.equal(sh(dir, "stash", "list"), "");
  assert.equal(sh(dir, "log", "-1", "--format=%s"), "v2");
});

test("retro 2026-11-29: branch já existe no GitHub com trabalho de outra execução → não commita nem empurra", () => {
  const { dir, root, bare } = productRepo();
  // Outra execução (ex.: o Mr. Whiz) já empurrou feat/10-x.
  const outro = join(root, "outro");
  execFileSync("git", ["clone", "-q", bare, outro]);
  sh(outro, "config", "user.email", "bot@example.com");
  sh(outro, "config", "user.name", "bot");
  sh(outro, "switch", "-q", "-c", "feat/10-x");
  writeFileSync(join(outro, "a.txt"), "do Mr. Whiz\n");
  sh(outro, "add", "a.txt");
  sh(outro, "commit", "-q", "-m", "whiz");
  sh(outro, "push", "-q", "origin", "feat/10-x");
  const remotoAntes = sh(dir, "ls-remote", "origin", "refs/heads/feat/10-x");

  process.env.FSF_FAKE_GH_PRS = JSON.stringify([{ number: 42, url: "https://github.com/fake/produto/pull/42" }]);
  try {
    const path = writeArtifact(dir, "src/app/x.ts");
    const r = openGate({ cwd: dir, stage: "dev", branch: "feat/10-x", title: "feat(#10): x", paths: path });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.opened, false);
    assert.equal(r.committed, false);
    assert.equal(r.url, "https://github.com/fake/produto/pull/42");
    assert.match(r.reason, /feat\/10-x/);
    assert.equal(sh(dir, "branch", "--show-current"), "main", "não deveria trocar de branch");
    assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "1", "não deveria commitar");
    assert.equal(sh(dir, "ls-remote", "origin", "refs/heads/feat/10-x"), remotoAntes);
  } finally {
    delete process.env.FSF_FAKE_GH_PRS;
  }
});

test("retro 2026-11-29: branch remoto que já está no local (rodar o gate de novo) segue normal", () => {
  const { dir } = productRepo();
  const path = writeArtifact(dir, "src/app/x.ts");
  const r1 = openGate({ cwd: dir, stage: "dev", branch: "feat/10-x", title: "v1", paths: path });
  assert.equal(r1.opened, true, r1.error ?? r1.reason);
  writeFileSync(join(dir, path), "v2\n");
  const r2 = openGate({ cwd: dir, stage: "dev", branch: "feat/10-x", title: "v2", paths: path });
  assert.equal(r2.ok, true, r2.error);
  assert.equal(r2.committed, true);
  assert.equal(r2.opened, true);
});

// Revisão assistida: o gate de spec traz a verificação determinística no PR (a decisão continua da pessoa).
const SPEC_REAL = readFileSync(new URL("./spec-check-fixtures/timer-1.md", import.meta.url), "utf8");
const chamadas = (log) => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const corpoDoPr = (log) => {
  const create = chamadas(log).find((c) => c[0] === "pr" && c[1] === "create");
  return readFileSync(create[create.indexOf("--body-file") + 1], "utf8");
};
function specNoRepo(dir, conteudo = SPEC_REAL) {
  const path = "docs/specs/10-timer-iniciar-parar.md";
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, path), conteudo);
  return path;
}

test("revisão assistida: gate de spec põe a verificação no corpo, antes do checklist do revisor", () => {
  const { dir, log } = productRepo();
  const path = specNoRepo(dir);
  const r = openGate({ cwd: dir, stage: "spec", branch: "docs/spec-10-timer", stories: "10", title: "docs(spec): #10 Timer", paths: path });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.verificacao, { aprovadas: true, reprovados: [] });
  const body = corpoDoPr(log);
  assert.match(body, /O merge deste PR é a aprovação humana/);
  assert.match(body, /### Verificação automática \(spec-check\)[\s\S]*✅ tudo o que a máquina confere passou/);
  assert.match(body, /Para o seu julgamento/);
  assert.ok(body.indexOf("Verificação automática") < body.indexOf("### Checklist do revisor"));
});

test("revisão assistida: spec com item reprovado abre o PR do mesmo jeito e diz o que reprovou", () => {
  const { dir, log } = productRepo();
  const path = specNoRepo(dir, SPEC_REAL.replace("lista vazia aciona o convite (AC-10.4)", "lista vazia aciona o convite"));
  const r = openGate({ cwd: dir, stage: "spec", branch: "docs/spec-10-timer", stories: "10", title: "t", paths: path });
  assert.equal(r.opened, true);
  assert.equal(r.verificacao.aprovadas, false);
  assert.match(r.verificacao.reprovados[0], /regra de negócio aponta um AC.*listarProjetosParaTimer/);
  assert.match(corpoDoPr(log), /❌ `listarProjetosParaTimer` não aponta um AC da story/);
});

test("revisão assistida: outras etapas não mudam (sem verificação no corpo nem no JSON)", () => {
  const { dir, log } = productRepo();
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "t", paths: path });
  assert.equal(r.verificacao, undefined);
  assert.doesNotMatch(corpoDoPr(log), /Verificação automática/);
});

test("revisão assistida: revisar um gate de spec aberto comenta a verificação da versão nova", () => {
  const { dir, log } = productRepo();
  const path = specNoRepo(dir);
  const args = { cwd: dir, stage: "spec", branch: "docs/spec-10-timer", stories: "10", title: "t", paths: path };
  openGate(args);
  process.env.FSF_FAKE_GH_PRS = JSON.stringify([{ number: 1, url: "https://github.com/fake/produto/pull/1" }]);
  try {
    writeFileSync(join(dir, path), SPEC_REAL.replace("status: spec", "status: design"));
    const r = openGate(args);
    assert.equal(r.existed, true);
    const comment = chamadas(log).find((c) => c[0] === "pr" && c[1] === "comment");
    assert.ok(comment, "gh pr comment não foi chamado");
    assert.equal(comment[2], "https://github.com/fake/produto/pull/1");
    assert.match(readFileSync(comment[comment.indexOf("--body-file") + 1], "utf8"), /### Nova versão — Verificação automática[\s\S]*❌ status é "design"/);
    // Sem commit novo, nada a comentar.
    const antes = chamadas(log).filter((c) => c[1] === "comment").length;
    openGate(args);
    assert.equal(chamadas(log).filter((c) => c[1] === "comment").length, antes);
  } finally {
    delete process.env.FSF_FAKE_GH_PRS;
  }
});

test("retro 2026-11-29 (2): worktree em dia com origin/main e main local atrasada → o branch nasce de origin/main", () => {
  const { dir, root, bare } = productRepo();
  // O merge da story anterior acontece no GitHub; a main local (no checkout principal) fica atrás.
  const gh = join(root, "github");
  execFileSync("git", ["clone", "-q", bare, gh]);
  sh(gh, "config", "user.email", "gh@example.com");
  sh(gh, "config", "user.name", "gh");
  mkdirSync(join(gh, "src"), { recursive: true });
  writeFileSync(join(gh, "src/lista.tsx"), "v12\n");
  sh(gh, "add", "-A"); sh(gh, "commit", "-q", "-m", "feat(#12)"); sh(gh, "push", "-q", "origin", "main");
  // Sessão num worktree a partir de origin/main, mexendo no mesmo arquivo.
  sh(dir, "fetch", "-q", "origin");
  const wt = join(root, "wt");
  sh(dir, "worktree", "add", "-q", "-b", "sessao", wt, "origin/main");
  writeFileSync(join(wt, "src/lista.tsx"), "v13\n");
  const r = openGate({ cwd: wt, stage: "design", branch: "design/13-remover", title: "design(#13): x", paths: "src/lista.tsx", stories: "13" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.committed, true);
  assert.equal(sh(wt, "branch", "--show-current"), "design/13-remover");
  assert.equal(sh(wt, "merge-base", "--is-ancestor", "origin/main", "HEAD"), "", "o branch tem o merge da #12");
  assert.equal(sh(wt, "rev-list", "--count", "origin/main..HEAD"), "1", "só o commit do gate em cima de origin/main");
});

test("retro 2026-11-29 (2): main local à frente de origin (commit não empurrado) continua sendo a base", () => {
  const { dir } = productRepo();
  writeFileSync(join(dir, "local.txt"), "x\n");
  sh(dir, "add", "-A"); sh(dir, "commit", "-q", "-m", "local");
  const path = writeArtifact(dir);
  const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "docs(discovery): x", paths: path, stories: "" });
  assert.equal(r.ok, true, r.error);
  assert.equal(sh(dir, "merge-base", "--is-ancestor", "main", "HEAD"), "");
});

// Caminho removido do disco em --paths (visto na migração esteira → fsf da 0.6.0): o gate commita a remoção.
function comArquivoRastreado(dir, path = ".github/workflows/esteira-gates.yml") {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), "name: velho\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "produto antigo");
  if (sh(dir, "remote") !== "") sh(dir, "push", "-q", "origin", "main");
  return path;
}

test("caminho removido: caminho removido do disco entra no commit como remoção", () => {
  const { dir, bare } = productRepo();
  const velho = comArquivoRastreado(dir);
  rmSync(join(dir, velho));
  const novo = writeArtifact(dir, ".github/workflows/fsf-gates.yml");
  const r = openGate({ cwd: dir, stage: "setup", branch: "chore/fsf", title: "chore: migra", paths: `${novo},${velho}` });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.committed, true);
  assert.deepEqual(r.paths, [novo, velho]);
  const mudou = sh(dir, "show", "--name-status", "--format=", "HEAD").split("\n").sort();
  assert.deepEqual(mudou, [`A\t${novo}`, `D\t${velho}`]);
  assert.equal(sh(dir, "status", "--porcelain"), "");
  const remoto = execFileSync("git", ["ls-tree", "-r", "--name-only", "chore/fsf"], { cwd: bare, encoding: "utf8" });
  assert.doesNotMatch(remoto, /esteira-gates/, "a remoção foi empurrada");
  assert.match(remoto, /fsf-gates/);
});

test("caminho removido: pasta inteira removida (scripts/esteira) e remoção já no stage (git rm)", () => {
  const { dir } = productRepo({ remote: false });
  comArquivoRastreado(dir, "scripts/esteira/migrate.mjs");
  const outro = comArquivoRastreado(dir, "eslint-rules/esteira-ds.mjs");
  rmSync(join(dir, "scripts/esteira"), { recursive: true });
  sh(dir, "rm", "-q", outro);
  const novo = writeArtifact(dir, "scripts/fsf/migrate.mjs");
  const r = openGate({ cwd: dir, stage: "setup", branch: "chore/fsf", title: "t", paths: `${novo},scripts/esteira,${outro}` });
  assert.equal(r.ok, true, r.error);
  const mudou = sh(dir, "show", "--name-status", "--format=", "HEAD").split("\n").sort();
  assert.deepEqual(mudou, [`A\t${novo}`, `D\t${outro}`, "D\tscripts/esteira/migrate.mjs"]);
});

test("caminho removido: caminho que nunca foi rastreado continua sendo erro; --allow-missing mantém o removido", () => {
  const { dir } = productRepo({ remote: false });
  const velho = comArquivoRastreado(dir);
  rmSync(join(dir, velho));
  const r = openGate({ cwd: dir, stage: "setup", branch: "chore/fsf", title: "t", paths: `${velho},nunca-existiu.md` });
  assert.equal(r.ok, false);
  assert.match(r.error, /não encontrados: nunca-existiu\.md$/);
  const ok = openGate({ cwd: dir, stage: "setup", branch: "chore/fsf", title: "t", paths: `${velho},nunca-existiu.md`, "allow-missing": true });
  assert.equal(ok.ok, true, ok.error);
  assert.deepEqual(ok.paths, [velho]);
  assert.equal(sh(dir, "show", "--name-status", "--format=", "HEAD"), `D\t${velho}`);
});

test("caminho removido: revisar o gate a partir da main mantém a remoção e não deixa stash", () => {
  const { dir } = productRepo({ remote: false });
  const velho = comArquivoRastreado(dir);
  const novo = writeArtifact(dir, ".github/workflows/fsf-gates.yml");
  openGate({ cwd: dir, stage: "setup", branch: "chore/fsf", title: "v1", paths: novo });
  sh(dir, "switch", "-q", "main");
  rmSync(join(dir, velho));
  mkdirSync(join(dir, ".github/workflows"), { recursive: true });
  writeFileSync(join(dir, novo), "name: v2\n");
  const r = openGate({ cwd: dir, stage: "setup", branch: "chore/fsf", title: "v2", paths: `${novo},${velho}` });
  assert.equal(r.ok, true, r.error);
  assert.equal(sh(dir, "branch", "--show-current"), "chore/fsf");
  assert.equal(existsSync(join(dir, velho)), false);
  assert.equal(readFileSync(join(dir, novo), "utf8"), "name: v2\n");
  assert.equal(sh(dir, "show", "--name-status", "--format=", "HEAD").split("\n").sort().join(","), `D\t${velho},M\t${novo}`);
  assert.equal(sh(dir, "stash", "list"), "");
});

// Links do preview no PR de protótipo (alexandredavi/lida#39): o revisor abria o preview montando a URL na mão.
test("gate de protótipo: o PR já abre com Ver no preview, um link por rota e estado da spec no alias do branch", () => {
  const { dir, log } = productRepo();
  const spec = "docs/specs/12-aceitar-convite.md";
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, spec), "## Design\n\n### Estados\n| Estado | URL |\n|---|---|\n| Convite expirado | `convite/k7Qm2Rv9?estado=expirado` |\n");
  process.env.FSF_FAKE_GH_API = JSON.stringify({
    "repos/{owner}/{repo}/commits/main/status": { statuses: [{ context: "Vercel", state: "success", target_url: "https://vercel.com/alexandredavi/lida/8wjP" }] },
  });
  try {
    const r = openGate({ cwd: dir, stage: "prototipo", branch: "design/12-aceitar-convite", title: "chore(prototipo): #12 x", paths: spec, stories: "12", summary: "Rota /convite" });
    assert.equal(r.opened, true, r.error ?? r.reason);
  } finally { delete process.env.FSF_FAKE_GH_API; }
  const body = corpoDoPr(log);
  assert.match(body, /### Ver no preview/);
  assert.ok(body.includes("[`/convite/k7Qm2Rv9?estado=expirado`](https://lida-git-design-12-aceitar-convite-alexandredavi.vercel.app/convite/k7Qm2Rv9?estado=expirado)"));
  assert.match(body, /proteção da Vercel/);
});

test("Mr. Whiz v11 no produto: o PR de protótipo, spec e código diz como pedir uma mudança por comentário", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-gate-pedido-"));
  try {
    const sem = buildBody({ cwd: dir, stage: "dev", summary: "x" });
    assert.doesNotMatch(sem, /\/whiz/, "sem o Mr. Whiz, nada de /whiz");
    mkdirSync(join(dir, ".github/workflows"), { recursive: true });
    const atual = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
    // Mr. Whiz v10 (sem o gatilho de comentário): ainda sem a dica
    writeFileSync(join(dir, ".github/workflows/fsf-whiz.yml"), atual.replace(/^  issue_comment:\n    types: \[created\]\n/m, ""));
    assert.doesNotMatch(buildBody({ cwd: dir, stage: "dev", summary: "x" }), /\/whiz/);
    writeFileSync(join(dir, ".github/workflows/fsf-whiz.yml"), atual);
    for (const stage of ["prototipo", "spec", "dev"]) {
      const body = buildBody({ cwd: dir, stage, summary: "x" });
      assert.match(body, /comente neste PR `\/whiz <o que mudar>`/, stage);
      assert.ok(body.indexOf("/whiz") < body.indexOf("<!-- fsf:gate"), stage);
    }
    for (const stage of ["discovery", "prd", "backlog", "whiz"]) assert.doesNotMatch(buildBody({ cwd: dir, stage, summary: "x" }), /\/whiz </, stage);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("retro 2026-12-19: no GitHub Actions o gate não mexe no .git/config (a claude-code-action restaurava e avisava)", () => {
  // Toda sessão do Mr. Whiz que abria ou atualizava um PR terminava com "The session changed files that later steps
  // trust, so they were restored: .git/config": o push -u gravava branch.<nome>.remote/merge.
  const { dir } = productRepo();
  const path = writeArtifact(dir);
  const antes = readFileSync(join(dir, ".git/config"), "utf8");
  const anterior = process.env.GITHUB_ACTIONS;
  process.env.GITHUB_ACTIONS = "true";
  try {
    const r = openGate({ cwd: dir, stage: "discovery", branch: "docs/discovery", title: "docs(discovery): x", paths: path, stories: "" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.opened, true);
  } finally {
    if (anterior === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = anterior;
  }
  assert.equal(readFileSync(join(dir, ".git/config"), "utf8"), antes);
  // Fora do Actions, o push continua ligando o branch ao remoto (git pull funciona para a pessoa). O próprio CI do
  // plugin roda com GITHUB_ACTIONS=true: tira a variável só para esta parte.
  const local = productRepo();
  delete process.env.GITHUB_ACTIONS;
  try {
    openGate({ cwd: local.dir, stage: "discovery", branch: "docs/discovery", title: "docs(discovery): x", paths: writeArtifact(local.dir), stories: "" });
  } finally {
    if (anterior !== undefined) process.env.GITHUB_ACTIONS = anterior;
  }
  assert.match(readFileSync(join(local.dir, ".git/config"), "utf8"), /\[branch "docs\/discovery"\]/);
});

test("retro 2026-12-19: --comment-file comenta no PR aberto o que o commit novo mudou (rodada de achados)", () => {
  // Lida: "Story #19 · dev · achados 1" corrigiu no PR #68 sem dizer no PR o que corrigiu em cada achado. O --summary
  // não aparece num PR que já existe (o corpo não é reescrito).
  const { dir, log } = productRepo();
  const path = writeArtifact(dir, "src/x.ts");
  const args = { cwd: dir, stage: "dev", branch: "feat/19-reajustar", closes: "19", title: "feat(#19): x", paths: path };
  openGate(args);
  process.env.FSF_FAKE_GH_PRS = JSON.stringify([{ number: 68, url: "https://github.com/fake/produto/pull/68" }]);
  try {
    mkdirSync(join(dir, ".fsf"), { recursive: true });
    writeFileSync(join(dir, ".fsf/achados-corrigidos.md"), "## Achados corrigidos\n\n| Achado | O que mudou |\n|---|---|\n| #70 valor acima do integer | teto em lerReais |\n");
    writeFileSync(join(dir, path), "export const x = 2;\n");
    const r = openGate({ ...args, "comment-file": ".fsf/achados-corrigidos.md" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.existed, true);
    const comment = chamadas(log).find((c) => c[0] === "pr" && c[1] === "comment");
    assert.ok(comment, "gh pr comment não foi chamado");
    assert.equal(comment[2], "https://github.com/fake/produto/pull/68");
    const corpo = readFileSync(comment[comment.indexOf("--body-file") + 1], "utf8");
    assert.match(corpo, /^## Achados corrigidos\n/, "o corpo começa pelo título que o painel lê");
    assert.match(corpo, /#70 valor acima do integer/);
    assert.match(corpo, new RegExp(`\`${sh(dir, "rev-parse", "--short", "HEAD")}\``), "cita o commit");
    // Sem commit novo, nada a comentar; arquivo inexistente é erro de uso, antes de mexer no repo.
    const antes = chamadas(log).filter((c) => c[1] === "comment").length;
    openGate({ ...args, "comment-file": ".fsf/achados-corrigidos.md" });
    assert.equal(chamadas(log).filter((c) => c[1] === "comment").length, antes);
    assert.equal(openGate({ ...args, "comment-file": ".fsf/nao-existe.md" }).ok, false);
  } finally {
    delete process.env.FSF_FAKE_GH_PRS;
  }
});
