// Testes determinísticos do coletor de status. Rodar: node --test scripts/
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collect, nextStep, readSpecFrontmatter } from "./status.mjs";

function repo({ files = [], gh = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fsf-status-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  writeFileSync(join(dir, "README.md"), "# produto\n");
  for (const f of files) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), "conteúdo\n");
  }
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  if (gh) {
    const fixture = join(dir, "..", `${dir.split(/[\\/]/).pop()}-gh.json`);
    writeFileSync(fixture, JSON.stringify(gh));
    process.env.FSF_GH_FIXTURE = fixture;
  } else {
    delete process.env.FSF_GH_FIXTURE;
  }
  return dir;
}

const story = (number, labels = [], state = "OPEN") => ({ number, title: `Story ${number}`, state, labels: ["type:story", ...labels].map((name) => ({ name })) });
const PRODUCT = ["package.json", "docs/product/discovery.md", "docs/product/prd.md"];
const BACKLOG = [...PRODUCT, "docs/specs/10-timer.md"];
const DS = [...BACKLOG, "docs/design/README.md"];
// Produto com o /fsf:deploy instalado: o caso comum nos testes de story. Sem ele, o deploy vem antes do dev.
const ALL = [...DS, "docs/deploy.md"];

test("repo vazio sugere /fsf:discovery: o nome do produto vem antes do app", () => {
  const s = collect(repo({ gh: { issues: [], prs: [] } }));
  assert.equal(s.next.command, "/fsf:discovery");
  assert.equal(s.next.action, "run");
  assert.match(s.next.reason, /nome do produto/);
});

test("pasta vazia, sem git nem GitHub → /fsf:discovery (e não /fsf:setup)", () => {
  delete process.env.FSF_GH_FIXTURE;
  const dir = mkdtempSync(join(tmpdir(), "fsf-status-vazia-"));
  const s = collect(dir);
  assert.equal(s.defaultBranch, null);
  assert.equal(s.next.command, "/fsf:discovery");
  assert.equal(s.nome, null);
});

test("discovery aprovado sem app → /fsf:setup, com o nome do produto", () => {
  const dir = repo({ files: ["docs/product/discovery.md"], gh: { issues: [], prs: [] } });
  writeFileSync(join(dir, "docs/product/discovery.md"), "# Discovery — Ritmo\n");
  const s = collect(dir);
  assert.equal(s.next.command, "/fsf:setup");
  assert.equal(s.nome, "Ritmo");
});

test("discovery feito sem GitHub → /fsf:setup avisa que oferece criar o repositório", () => {
  const s = nextStep({ discovery: { merged: true, path: "docs/product/discovery.md" }, app: { merged: false, path: "package.json" }, prd: { merged: false } }, [], false);
  assert.equal(s.command, "/fsf:setup");
  assert.match(s.reason, /criá-lo com o nome do produto/);
});
test("app montado e nada mais → /discovery", () => {
  const s = collect(repo({ files: ["package.json"], gh: { issues: [], prs: [] } }));
  assert.equal(s.next.command, "/fsf:discovery");
});

test("discovery em PR aberto pede merge, não rodar de novo", () => {
  const gh = { issues: [], prs: [{ number: 3, url: "u", headRefName: "docs/discovery", body: "", files: [{ path: "docs/product/discovery.md" }] }] };
  const s = collect(repo({ files: ["package.json"], gh }));
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.pr.number, 3);
});

test("arquivo só no working tree (não commitado) não conta como mergeado", () => {
  const dir = repo({ files: ["package.json"], gh: { issues: [], prs: [] } });
  mkdirSync(join(dir, "docs/product"), { recursive: true });
  writeFileSync(join(dir, "docs/product/discovery.md"), "rascunho\n");
  assert.equal(collect(dir).next.command, "/fsf:discovery");
});

test("discovery e prd prontos, sem stories → /backlog", () => {
  const s = collect(repo({ files: PRODUCT, gh: { issues: [], prs: [] } }));
  assert.equal(s.next.command, "/fsf:backlog");
});

test("sem GitHub, depois do PRD pede para conectar o GitHub (action github, sem comando)", () => {
  const s = nextStep({ app: { merged: true }, discovery: { merged: true }, prd: { merged: true }, designSystem: { merged: false } }, [], false);
  assert.equal(s.action, "github");
  assert.equal(s.command, null);
  assert.match(s.reason, /\/fsf:backlog/);
});

test("nenhum next usa action setup: o nome colide com o comando /fsf:setup", () => {
  const casos = [
    [{ app: { merged: false }, discovery: { merged: false }, prd: { merged: false } }, [], false],
    [{ app: { merged: true }, discovery: { merged: true }, prd: { merged: true }, designSystem: { merged: false } }, [], false],
    [{ app: { merged: true }, discovery: { merged: true }, prd: { merged: true }, designSystem: { merged: false } }, [], true],
  ];
  for (const args of casos) assert.notEqual(nextStep(...args).action, "setup");
});

test("issues criadas mas specs em PR aberto → mergear o PR do backlog", () => {
  const gh = { issues: [story(10)], prs: [{ number: 4, url: "u", headRefName: "docs/backlog", body: "", files: [{ path: "docs/specs/10-timer.md" }] }] };
  const s = collect(repo({ files: PRODUCT, gh }));
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.command, "/fsf:backlog");
  assert.equal(s.next.pr.number, 4);
});

test("issues criadas sem specs nem PR → rodar /backlog de novo", () => {
  const s = collect(repo({ files: PRODUCT, gh: { issues: [story(10)], prs: [] } }));
  assert.equal(s.next.command, "/fsf:backlog");
  assert.equal(s.next.action, "run");
});

test("stories sem design system → /design-system", () => {
  const s = collect(repo({ files: BACKLOG, gh: { issues: [story(10)], prs: [] } }));
  assert.equal(s.next.command, "/fsf:design-system");
});

test("estágios das stories e prioridade do próximo passo", () => {
  const gh = {
    issues: [story(10), story(11, ["design:approved"]), story(12, ["spec:approved", "ready-for-dev"]), story(13, [], "CLOSED"), { number: 1, title: "Épico", state: "OPEN", labels: [{ name: "type:epic" }] }],
    prs: [],
  };
  const s = collect(repo({ files: ALL, gh }));
  assert.deepEqual(s.summary, { epics: 1, stories: 4, backlog: 1, designReview: 0, designApproved: 1, specReview: 0, readyForDev: 1, inReview: 0, done: 1 });
  assert.equal(s.next.command, "/fsf:dev 12");
});

test("PR com Closes # coloca a story em review e review vem primeiro", () => {
  const gh = {
    issues: [story(12, ["ready-for-dev"]), story(14, ["ready-for-dev"])],
    prs: [{ number: 20, url: "u", headRefName: "feat/12-timer", body: "Closes #12", files: [] }],
  };
  const s = collect(repo({ files: ALL, gh }));
  assert.equal(s.stories.find((x) => x.number === 12).stage, "in-review");
  assert.equal(s.next.command, "/fsf:review 20");
});

test("branch feat/<issue>-slug também liga o PR à story", () => {
  const gh = { issues: [story(15, ["ready-for-dev"])], prs: [{ number: 21, url: "u", headRefName: "feat/15-relatorio", body: "", files: [] }] };
  assert.equal(collect(repo({ files: ALL, gh })).stories[0].stage, "in-review");
});

test("tudo concluído → /release", () => {
  const s = collect(repo({ files: ALL, gh: { issues: [story(10, [], "CLOSED")], prs: [] } }));
  assert.equal(s.next.command, "/fsf:release");
});

const gatePr = (number, stage, stories) => ({ number, url: `u${number}`, headRefName: `design/${stories[0]}-x`, body: `Gate\n\n<!-- fsf:gate stage=${stage} stories=${stories.join(",")} -->`, files: [] });

test("protótipo em PR de gate aberto: story em design-review e o próximo passo é o merge", () => {
  const gh = { issues: [story(10), story(11)], prs: [gatePr(30, "prototipo", [10])] };
  const s = collect(repo({ files: ALL, gh }));
  assert.equal(s.stories[0].stage, "design-review");
  assert.deepEqual(s.stories[0].pr, { number: 30, url: "u30" });
  assert.equal(s.stories[1].stage, "backlog");
  assert.equal(s.summary.designReview, 1);
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.command, "/fsf:prototipo 10");
  assert.equal(s.next.pr.number, 30);
});

test("spec em PR de gate aberto: spec-review tem prioridade sobre protótipos pendentes", () => {
  const gh = { issues: [story(10, ["design:approved"]), story(11)], prs: [gatePr(31, "spec", [10]), gatePr(32, "prototipo", [11])] };
  const s = collect(repo({ files: ALL, gh }));
  assert.equal(s.stories[0].stage, "spec-review");
  assert.equal(s.next.command, "/fsf:spec 10");
});

test("PR de gate não é confundido com PR de dev (não vira in-review)", () => {
  const pr = { ...gatePr(33, "prototipo", [12]), body: "Closes #12\n<!-- fsf:gate stage=prototipo stories=12 -->" };
  const s = collect(repo({ files: ALL, gh: { issues: [story(12)], prs: [pr] } }));
  assert.equal(s.stories[0].stage, "design-review");
});

test("design system em PR aberto pede merge antes do protótipo", () => {
  const gh = { issues: [story(10)], prs: [{ number: 5, url: "u5", headRefName: "design/system", body: "", files: [{ path: "docs/design/README.md" }] }] };
  const s = collect(repo({ files: BACKLOG, gh }));
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.command, "/fsf:design-system");
});

test("revisão F2: PR de revisão do protótipo aberto vence a label design:approved", () => {
  const s = collect(repo({ files: ALL, gh: { issues: [story(10, ["design:approved"])], prs: [gatePr(40, "prototipo", [10])] } }));
  assert.equal(s.stories[0].stage, "design-review");
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.pr.number, 40);
});

test("revisão F2: dois gates abertos na mesma story — o de spec prevalece em qualquer ordem", () => {
  for (const prs of [[gatePr(41, "prototipo", [10]), gatePr(42, "spec", [10])], [gatePr(42, "spec", [10]), gatePr(41, "prototipo", [10])]]) {
    const s = collect(repo({ files: ALL, gh: { issues: [story(10, ["design:approved"])], prs } }));
    assert.equal(s.stories[0].stage, "spec-review");
    assert.equal(s.stories[0].pr.number, 42);
  }
});

test("F3: specs aprovadas listadas do branch padrão com o status do frontmatter", () => {
  const dir = repo({ files: ALL, gh: { issues: [], prs: [] } });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), "---\nissue: 10\nepic: 2\nslug: timer\nstatus: spec\n---\n# x\n");
  execFileSync("git", ["commit", "-qam", "spec aprovada"], { cwd: dir });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), "---\nissue: 10\nslug: timer\nstatus: dev\n---\n");
  const s = collect(dir);
  assert.deepEqual(s.specs, [{ path: "docs/specs/10-timer.md", issue: 10, slug: "timer", status: "spec" }]);
});

test("F3: story em review sem teste de aceite no branch do PR → /fsf:testes; com teste → /fsf:review", () => {
  const dir = repo({ files: ALL, gh: { issues: [story(12, ["ready-for-dev"])], prs: [{ number: 50, url: "u50", headRefName: "feat/12-timer", body: "Closes #12", files: [] }] } });
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("switch", "-q", "-c", "feat/12-timer");
  writeFileSync(join(dir, "README.md"), "# dev\n");
  g("commit", "-qam", "dev sem teste");
  let s = collect(dir);
  assert.equal(s.stories[0].acceptanceTests, false);
  assert.equal(s.next.command, "/fsf:testes 12");
  mkdirSync(join(dir, "e2e"), { recursive: true });
  writeFileSync(join(dir, "e2e/12-timer.spec.ts"), 'test("AC-12.1 — x", () => {});\n');
  g("add", "-A");
  g("commit", "-qm", "testes");
  s = collect(dir);
  assert.equal(s.stories[0].acceptanceTests, true);
  assert.equal(s.next.command, "/fsf:review 50");
});

test("revisão F3: frontmatter com BOM, aspas e comentário; status ausente = null", () => {
  assert.equal(readSpecFrontmatter("﻿---\nissue: 3\nstatus: spec\n---\n").status, "spec");
  assert.equal(readSpecFrontmatter('---\nstatus: "dev" # x\n---\n').status, "dev");
  assert.equal(readSpecFrontmatter("---\nissue: 3\n---\n").status, null);
});

test("revisão F3: só título de test() com o AC conta como teste de aceite no branch do PR", () => {
  const dir = repo({ files: ALL, gh: { issues: [story(12, ["ready-for-dev"])], prs: [{ number: 51, url: "u51", headRefName: "feat/12-x", body: "Closes #12", files: [] }] } });
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("switch", "-q", "-c", "feat/12-x");
  mkdirSync(join(dir, "e2e"), { recursive: true });
  writeFileSync(join(dir, "e2e/12-x.spec.ts"), "// TODO: escrever o teste do AC-12.1\n");
  g("add", "-A");
  g("commit", "-qm", "só comentário");
  assert.equal(collect(dir).stories[0].acceptanceTests, false);
});

test("retro 2026-11-29: com o Mr. Whiz instalado, story pronta para dev → esperar o Mr. Whiz, não rodar o dev local", () => {
  const gh = { issues: [story(12, ["spec:approved", "ready-for-dev"])], prs: [] };
  const antes = process.env.GITHUB_WORKFLOW;
  delete process.env.GITHUB_WORKFLOW;
  try {
    const s = collect(repo({ files: [...ALL, ".github/workflows/fsf-whiz.yml"], gh }));
    assert.equal(s.whiz, true);
    assert.equal(s.next.action, "wait");
    assert.equal(s.next.story, 12);
    assert.equal(s.next.command, "/fsf:dev 12 --local");
    assert.match(s.next.reason, /Mr. Whiz/);
    // Retro 2026-12-02: spec aprovada antes de o Mr. Whiz ser instalado → disparo à mão no Actions.
    assert.match(s.next.reason, /antes de o Mr\. Whiz ser instalado/);
    assert.match(s.next.reason, /\/fsf:whiz 12[^ ]/);
    // Dentro do próprio Mr. Whiz (GitHub Actions), o dev segue normalmente.
    process.env.GITHUB_WORKFLOW = "fsf-whiz";
    const noWhiz = collect(repo({ files: [...ALL, ".github/workflows/fsf-whiz.yml"], gh }));
    assert.equal(noWhiz.next.action, "run");
    assert.equal(noWhiz.next.command, "/fsf:dev 12");
  } finally {
    if (antes === undefined) delete process.env.GITHUB_WORKFLOW; else process.env.GITHUB_WORKFLOW = antes;
  }
});

test("retro 2026-11-29: sem o Mr. Whiz, story pronta para dev → /fsf:dev", () => {
  const gh = { issues: [story(12, ["spec:approved", "ready-for-dev"])], prs: [] };
  const s = collect(repo({ files: ALL, gh }));
  assert.equal(s.whiz, false);
  assert.equal(s.next.action, "run");
  assert.equal(s.next.command, "/fsf:dev 12");
});

// Merge automático (Mr. Whiz v8): o review do PR de código é da IA, no Actions; a pessoa não roda review à mão.
const SHA = "a".repeat(40);
const devPr = (extra = {}) => ({ number: 60, url: "u60", headRefName: "feat/12-x", headRefOid: SHA, body: "Closes #12", files: [], ...extra });
const comTeste = (gh, files = ALL) => {
  const dir = repo({ files, gh });
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("switch", "-q", "-c", "feat/12-x");
  mkdirSync(join(dir, "e2e"), { recursive: true });
  writeFileSync(join(dir, "e2e/12-x.spec.ts"), 'test("AC-12.1 — x", () => {});\n');
  g("add", "-A");
  g("commit", "-qm", "testes");
  g("switch", "-q", "main");
  return dir;
};
const WHIZ = [...ALL, ".github/workflows/fsf-whiz.yml"];
const review = (sha, bloqueia, submittedAt = "2026-11-29T17:19:00Z") => ({ body: `## Review\n\n<!-- fsf:review sha=${sha} bloqueia=${bloqueia} -->`, submittedAt });
const whizCommit = { authors: [{ email: "fsf-whiz@users.noreply.github.com" }] };

test("automerge: o veredito vale só para o commit atual do PR, e o review mais recente vence", async () => {
  const { reviewVerdict } = await import("./status.mjs");
  assert.equal(reviewVerdict(devPr()), null);
  assert.deepEqual(reviewVerdict(devPr({ reviews: [review(SHA, "nao")] })), { bloqueia: false });
  assert.deepEqual(reviewVerdict(devPr({ reviews: [review(SHA, "sim", "2026-11-29T17:00:00Z"), review(SHA, "nao", "2026-11-29T18:00:00Z")] })), { bloqueia: false });
  assert.deepEqual(reviewVerdict(devPr({ reviews: [review(SHA, "nao", "2026-11-29T18:00:00Z"), review(SHA, "sim", "2026-11-29T17:00:00Z")] })), { bloqueia: false });
  // revisão de um commit anterior não vale para o commit novo
  assert.equal(reviewVerdict(devPr({ reviews: [review("b".repeat(40), "nao")] })), null);
  // grafia diferente não libera
  assert.equal(reviewVerdict(devPr({ reviews: [{ body: `<!-- fsf:review sha=${SHA} bloqueia=não -->` }] })), null);
});

test("automerge: com o Mr. Whiz, PR do Mr. Whiz ainda sem review → esperar o Mr. Whiz, não rodar /fsf:review à mão", () => {
  const gh = { issues: [story(12, ["ready-for-dev"])], prs: [devPr({ commits: [whizCommit] })], variables: [{ name: "FSF_AUTOMERGE", value: "dev" }] };
  const s = collect(comTeste(gh, WHIZ));
  assert.equal(s.automerge, true);
  assert.equal(s.next.action, "wait");
  assert.equal(s.next.command, "/fsf:whiz 12 review");
  assert.match(s.next.reason, /mergeia/);
});

test("automerge: com o Mr. Whiz, PR feito à mão sem review → o review roda no Actions (/fsf:whiz N review)", () => {
  const gh = { issues: [story(12, ["ready-for-dev"])], prs: [devPr({ commits: [{ authors: [{ email: "pessoa@example.com" }] }] })] };
  const s = collect(comTeste(gh, WHIZ));
  assert.equal(s.automerge, false);
  assert.equal(s.next.action, "run");
  assert.equal(s.next.command, "/fsf:whiz 12 review");
});

test("automerge: review com bloqueio → corrigir com /fsf:dev e pedir o review de novo no Actions", () => {
  const gh = { issues: [story(12, ["ready-for-dev"])], prs: [devPr({ reviews: [review(SHA, "sim")], commits: [whizCommit] })] };
  const s = collect(comTeste(gh, WHIZ));
  assert.equal(s.next.action, "run");
  assert.equal(s.next.command, "/fsf:dev 12");
  assert.match(s.next.reason, /\/fsf:whiz 12 review/);
});

test("automerge: review liberou — com FSF_AUTOMERGE=dev espera o Mr. Whiz; sem ela, o merge é da pessoa", () => {
  const prs = [devPr({ reviews: [review(SHA, "nao")], commits: [whizCommit] })];
  const ligado = collect(comTeste({ issues: [story(12, ["ready-for-dev"])], prs, variables: [{ name: "FSF_AUTOMERGE", value: "dev" }] }, WHIZ));
  assert.equal(ligado.next.action, "wait");
  const desligado = collect(comTeste({ issues: [story(12, ["ready-for-dev"])], prs, variables: [{ name: "FSF_AUTOMERGE", value: "off" }] }, WHIZ));
  assert.equal(desligado.automerge, false);
  assert.equal(desligado.next.action, "merge");
  assert.equal(desligado.next.pr.number, 60);
});

test("automerge: sem o Mr. Whiz, a variável não liga nada e o review continua sendo o /fsf:review", () => {
  const gh = { issues: [story(12, ["ready-for-dev"])], prs: [devPr()], variables: [{ name: "FSF_AUTOMERGE", value: "dev" }] };
  const s = collect(comTeste(gh));
  assert.equal(s.automerge, false);
  assert.equal(s.next.command, "/fsf:review 60");
});

// Spec pelo Mr. Whiz (v9): com o protótipo aprovado, o Mr. Whiz escreve a spec no Actions; o merge do PR da spec é da pessoa.
const WF = (f) => readFileSync(new URL(`../templates/app/workflows/${f}`, import.meta.url), "utf8");
const comWhizInstalado = (gh, conteudo) => {
  const dir = repo({ files: WHIZ, gh });
  writeFileSync(join(dir, ".github/workflows/fsf-whiz.yml"), conteudo);
  execFileSync("git", ["commit", "-qam", "whiz"], { cwd: dir, stdio: "ignore" });
  return dir;
};
const semGithubWorkflow = (fn) => {
  const antes = process.env.GITHUB_WORKFLOW;
  delete process.env.GITHUB_WORKFLOW;
  try { return fn(); } finally { if (antes === undefined) delete process.env.GITHUB_WORKFLOW; else process.env.GITHUB_WORKFLOW = antes; }
};

test("Mr. Whiz v9: story com protótipo aprovado → esperar o Mr. Whiz escrever a spec, não rodar /fsf:spec", () => semGithubWorkflow(() => {
  const gh = { issues: [story(12, ["design:approved"])], prs: [] };
  const s = collect(comWhizInstalado(gh, WF("fsf-whiz.yml")));
  assert.equal(s.whizSpec, true);
  assert.equal(s.rodandoNoWhiz, false);
  assert.equal(s.next.action, "wait");
  assert.equal(s.next.story, 12);
  assert.equal(s.next.command, "/fsf:spec 12 --local");
  assert.match(s.next.reason, /Mr. Whiz/);
  assert.match(s.next.reason, /merge do PR da spec continua sendo seu/);
  // Retro 2026-12-02: protótipo aprovado antes de o Mr. Whiz ser instalado nunca dispara a spec sozinho.
  assert.match(s.next.reason, /antes de o Mr\. Whiz ser instalado/);
  assert.match(s.next.reason, /\/fsf:whiz 12 spec/);
}));

test("Mr. Whiz v9: dentro do próprio Mr. Whiz, a spec roda (e o status avisa que ninguém responde)", () => {
  const antes = process.env.GITHUB_WORKFLOW;
  process.env.GITHUB_WORKFLOW = "fsf-whiz";
  try {
    const s = collect(comWhizInstalado({ issues: [story(12, ["design:approved"])], prs: [] }, WF("fsf-whiz.yml")));
    assert.equal(s.rodandoNoWhiz, true);
    assert.equal(s.next.action, "run");
    assert.equal(s.next.command, "/fsf:spec 12");
  } finally {
    if (antes === undefined) delete process.env.GITHUB_WORKFLOW; else process.env.GITHUB_WORKFLOW = antes;
  }
});

test("Mr. Whiz v9: FSF_WHIZ_SPEC=manual → /fsf:spec à mão", () => semGithubWorkflow(() => {
  const manual = { issues: [story(12, ["design:approved"])], prs: [], variables: [{ name: "FSF_WHIZ_SPEC", value: "manual" }] };
  const s = collect(comWhizInstalado(manual, WF("fsf-whiz.yml")));
  assert.equal(s.whizSpec, false);
  assert.equal(s.next.action, "run");
  assert.equal(s.next.command, "/fsf:spec 12");

}));

test("Mr. Whiz v9: PR da spec aberto → o merge é da pessoa, mesmo com o Mr. Whiz e o merge automático", () => semGithubWorkflow(() => {
  const gate = { number: 70, url: "u70", headRefName: "docs/spec-12-x", body: "<!-- fsf:gate stage=spec stories=12 -->", files: [{ path: "docs/specs/12-x.md" }] };
  const gh = { issues: [story(12, ["design:approved"])], prs: [gate], variables: [{ name: "FSF_AUTOMERGE", value: "dev" }] };
  const s = collect(comWhizInstalado(gh, WF("fsf-whiz.yml")));
  assert.equal(s.stories[0].stage, "spec-review");
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.command, "/fsf:spec 12");
}));

// Retro do Lida (2026-12-07): a primeira story com login foi ao dev sem o /fsf:deploy. O banco nasceu pelo Storage da
// Vercel, as migrações de produção eram à mão, e o Neon Free esgotou as 10 branches nos previews.
test("Lida: story pronta para dev sem o /fsf:deploy → /fsf:deploy antes do dev, com o motivo", () => {
  const s = collect(repo({ files: DS, gh: { issues: [story(10, ["spec:approved", "ready-for-dev"])], prs: [] } }));
  assert.equal(s.artifacts.deploy.merged, false);
  assert.equal(s.next.action, "run");
  assert.equal(s.next.command, "/fsf:deploy");
  assert.match(s.next.reason, /antes do próximo dev/);
  assert.match(s.next.reason, /#10 está em ready-for-dev/);
  assert.match(s.next.reason, /docs\/deploy\.md/);
  assert.match(s.next.reason, /scripts\/fsf\/migrate\.mjs/);
  assert.match(s.next.reason, /Storage da Vercel/);
  assert.match(s.next.reason, /Neon-Managed/);
  assert.match(s.next.reason, /Resource provisioning failed/);
});

test("Lida: story em review ou concluída sem o /fsf:deploy também cobra o deploy (antes do review e do release)", () => {
  const emReview = { issues: [story(10, ["ready-for-dev"])], prs: [devPr({ number: 61, headRefName: "feat/10-x", body: "Closes #10" })] };
  const dir = repo({ files: DS, gh: emReview });
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("switch", "-q", "-c", "feat/10-x");
  mkdirSync(join(dir, "e2e"), { recursive: true });
  writeFileSync(join(dir, "e2e/10-x.spec.ts"), 'test("AC-10.1 — x", () => {});\n');
  g("add", "-A");
  g("commit", "-qm", "testes");
  g("switch", "-q", "main");
  const r = collect(dir);
  assert.equal(r.stories[0].stage, "in-review");
  assert.equal(r.next.command, "/fsf:deploy");
  assert.match(r.next.reason, /#10 está em in-review/);

  const done = collect(repo({ files: DS, gh: { issues: [story(10, [], "CLOSED")], prs: [] } }));
  assert.equal(done.next.command, "/fsf:deploy");
});

test("Lida: sem teste de aceite no PR, o /fsf:testes continua antes (o /fsf:review lê esse next)", () => {
  const gh = { issues: [story(12, ["ready-for-dev"])], prs: [{ number: 50, url: "u50", headRefName: "feat/12-timer", body: "Closes #12", files: [] }] };
  const dir = repo({ files: DS, gh });
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("switch", "-q", "-c", "feat/12-timer");
  writeFileSync(join(dir, "README.md"), "# dev\n");
  g("commit", "-qam", "dev sem teste");
  assert.equal(collect(dir).next.command, "/fsf:testes 12");
});

test("Lida: spec em status dev sem o /fsf:deploy → /fsf:deploy, mesmo sem a label na issue", () => {
  const dir = repo({ files: DS, gh: { issues: [story(10, ["design:approved"])], prs: [] } });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), "---\nissue: 10\nslug: timer\nstatus: dev\n---\n");
  execFileSync("git", ["commit", "-qam", "spec em dev"], { cwd: dir });
  const s = collect(dir);
  assert.equal(s.next.command, "/fsf:deploy");
  assert.match(s.next.reason, /spec em status: dev/);
});

test("Lida: antes do dev, o deploy não é cobrado (protótipo e spec seguem)", () => {
  for (const labels of [[], ["design:approved"]]) {
    const s = collect(repo({ files: DS, gh: { issues: [story(10, labels)], prs: [], variables: [{ name: "FSF_WHIZ_SPEC", value: "manual" }] } }));
    assert.notEqual(s.next.command, "/fsf:deploy");
  }
});

// Retro do Fuça (2026-12-18): produto sem banco (conteúdo versionado). Toda story tinha "Modelo de dados: Não se
// aplica", e mesmo assim o status apontou /fsf:deploy em 9 etapas (dev e spec). A pessoa seguia pela regra da skill
// ("story que não toca o banco segue"), mas o next parecia um bloqueio.
const SEM_BANCO = (n, status) => `---\nissue: ${n}\nslug: x\nstatus: ${status}\n---\n## Técnica\n\n### Modelo de dados\n\nNão se aplica: esta story não usa banco. O conteúdo fica em \`src/content/x.ts\`.\n\n### Regras de negócio\n`;

test("Fuça: story sem banco (Modelo de dados: Não se aplica) segue para o /fsf:dev sem cobrar o deploy", () => {
  const dir = repo({ files: DS, gh: { issues: [story(10, ["spec:approved", "ready-for-dev"])], prs: [] } });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), SEM_BANCO(10, "spec"));
  execFileSync("git", ["commit", "-qam", "spec sem banco"], { cwd: dir });
  const s = collect(dir);
  assert.equal(s.artifacts.deploy.merged, false);
  assert.equal(s.specs[0].semBanco, true);
  assert.equal(s.next.command, "/fsf:dev 10");
});

test("Fuça: stories concluídas sem banco não cobram o deploy; a primeira com modelo de dados cobra", () => {
  const dir = repo({ files: DS, gh: { issues: [story(10, [], "CLOSED"), story(11, ["spec:approved", "ready-for-dev"])], prs: [] } });
  writeFileSync(join(dir, "docs/specs/10-timer.md"), SEM_BANCO(10, "done"));
  writeFileSync(join(dir, "docs/specs/11-y.md"), SEM_BANCO(11, "spec"));
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "specs sem banco"], { cwd: dir });
  assert.equal(collect(dir).next.command, "/fsf:dev 11");

  writeFileSync(join(dir, "docs/specs/11-y.md"), "---\nissue: 11\nslug: y\nstatus: spec\n---\n## Técnica\n\n### Modelo de dados\n\n| Tabela | Coluna | Tipo | Regras |\n|---|---|---|---|\n| carro (nova) | id | uuid | pk |\n");
  execFileSync("git", ["commit", "-qam", "spec com banco"], { cwd: dir });
  const s = collect(dir);
  assert.equal(s.next.command, "/fsf:deploy");
  assert.match(s.next.reason, /#11 está em ready-for-dev/);
});

test("Lida: só a migração no build (scripts/fsf/migrate.mjs) já conta como deploy instalado", () => {
  const s = collect(repo({ files: [...DS, "scripts/fsf/migrate.mjs"], gh: { issues: [story(10, ["ready-for-dev"])], prs: [] } }));
  assert.equal(s.artifacts.deploy.merged, true);
  assert.equal(s.next.command, "/fsf:dev 10");
});

test("Lida: PR do /fsf:deploy aberto → mergear antes do dev; com o Mr. Whiz, o deploy também vem antes da espera", () => semGithubWorkflow(() => {
  const prDeploy = { number: 80, url: "u80", headRefName: "chore/deploy", body: "", files: [{ path: "scripts/fsf/migrate.mjs" }, { path: "docs/deploy.md" }] };
  const s = collect(repo({ files: DS, gh: { issues: [story(10, ["ready-for-dev"])], prs: [prDeploy] } }));
  assert.equal(s.next.action, "merge");
  assert.equal(s.next.command, "/fsf:deploy");
  assert.equal(s.next.pr.number, 80);
  assert.match(s.next.reason, /antes do próximo dev/);

  const whiz = collect(repo({ files: [...DS, ".github/workflows/fsf-whiz.yml"], gh: { issues: [story(10, ["ready-for-dev"])], prs: [] } }));
  assert.equal(whiz.next.command, "/fsf:deploy");
}));

test("Lida: nextStep chamado sem artifacts.deploy (formato antigo) não cobra o deploy", () => {
  const a = { discovery: { merged: true }, app: { merged: true }, prd: { merged: true }, backlog: { merged: true }, designSystem: { merged: true } };
  assert.equal(nextStep(a, [{ number: 10, stage: "ready-for-dev" }], true).command, "/fsf:dev 10");
});

// Retro do Lida (2026-12-07): o plano gratuito do Neon tem 10 branches; produção e vercel-dev ficam com 2, e cada PR
// aberto tem o seu preview/*. Aviso no status (não bloqueia), só com o gh.
const prAberto = (n, extra = {}) => ({ number: n, url: `u${n}`, headRefName: `feat/${n}-x`, body: "", files: [], ...extra });

test("Neon: com 7 PRs abertos ou mais, o status avisa do limite de branches, sem mudar o próximo passo", async () => {
  const { PRS_ABERTOS_AVISO, NEON_BRANCHES_GRATIS, NEON_BRANCHES_FIXOS } = await import("./status.mjs");
  assert.equal(PRS_ABERTOS_AVISO, NEON_BRANCHES_GRATIS - NEON_BRANCHES_FIXOS - 1);
  assert.equal(PRS_ABERTOS_AVISO, 7);
  const seis = collect(repo({ files: ALL, gh: { issues: [story(10, [], "CLOSED")], prs: [1, 2, 3, 4, 5, 6].map((n) => prAberto(n)), closedPrs: [], branches: ["main"] } }));
  assert.deepEqual(seis.avisos, []);
  assert.equal(seis.neon.prsAbertos, 6);

  const prs = [1, 2, 3, 4, 5, 6, 7].map((n) => prAberto(n));
  const sete = collect(repo({ files: ALL, gh: { issues: [story(10, [], "CLOSED")], prs, closedPrs: [], branches: ["main"] } }));
  assert.equal(sete.avisos.length, 1);
  assert.match(sete.avisos[0], /^7 PRs abertos/);
  assert.match(sete.avisos[0], /Resource provisioning failed/);
  assert.equal(sete.next.command, "/fsf:release", "o aviso não bloqueia");

  // PR de fork não ganha preview com banco: não conta.
  const fork = collect(repo({ files: ALL, gh: { issues: [], prs: [...prs.slice(0, 6), prAberto(8, { isCrossRepository: true })], closedPrs: [], branches: [] } }));
  assert.deepEqual(fork.avisos, []);
});

test("Neon: PR fechado com o branch ainda no GitHub segura o preview/* para sempre → aviso com a lista", () => {
  const gh = {
    issues: [story(10, [], "CLOSED")],
    prs: [prAberto(20, { headRefName: "feat/20-aberto" })],
    closedPrs: [
      { number: 11, headRefName: "feat/11-sem-merge" },
      { number: 12, headRefName: "feat/12-apagado" },
      { number: 13, headRefName: "feat/20-aberto" }, // reaberto noutro PR: o branch é do PR aberto
      { number: 14, headRefName: "main" },
      { number: 15, headRefName: "patch-1", isCrossRepository: true },
    ],
    branches: ["main", "feat/11-sem-merge", "feat/20-aberto", "patch-1"],
  };
  const s = collect(repo({ files: ALL, gh }));
  assert.deepEqual(s.neon.branchesOrfaos, [{ pr: 11, branch: "feat/11-sem-merge" }]);
  assert.equal(s.avisos.length, 1);
  assert.match(s.avisos[0], /#11 \(feat\/11-sem-merge\)/);
  assert.match(s.avisos[0], /Delete branch/);
});

test("Neon: sem o /fsf:deploy (sem banco nos previews) ou sem ler os branches, não avisa", () => {
  const prs = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => prAberto(n));
  const semDeploy = collect(repo({ files: DS, gh: { issues: [], prs, closedPrs: [{ number: 9, headRefName: "x" }], branches: ["x"] } }));
  assert.equal(semDeploy.neon, null);
  assert.deepEqual(semDeploy.avisos, []);
  const semBranches = collect(repo({ files: ALL, gh: { issues: [], prs: [], closedPrs: [{ number: 9, headRefName: "x" }] } }));
  assert.equal(semBranches.neon.branchesOrfaos, null);
  assert.deepEqual(semBranches.avisos, []);
});

test("cada story traz o número do épico, lido do corpo que o /fsf:backlog escreve", () => {
  const epico = { number: 1, title: "[C1] Registro de tempo", state: "OPEN", labels: [{ name: "type:epic" }], body: "**Capacidade:** C1" };
  const com = { ...story(2), body: "**Como** pessoa, **quero** x, **para** y.\n\n**Épico:** #1\n\n### Critérios de aceite" };
  const sem = { ...story(3), body: "sem épico" };
  const s = collect(repo({ files: ALL, gh: { issues: [epico, com, sem], prs: [] } }));
  assert.deepEqual(s.epics, [{ number: 1, title: "[C1] Registro de tempo", state: "OPEN" }]);
  assert.equal(s.stories.find((x) => x.number === 2).epic, 1);
  assert.equal(s.stories.find((x) => x.number === 3).epic, null);
});

// Retro 2026-12-19 (Lida): o dev da #19 e o da #18 começaram no Actions com 2 minutos de diferença. As duas specs criavam
// a tabela valor_hora e o domínio src/lib/domain/valores-hora.ts: duas migrações 0007, 10 arquivos em conflito, o
// preview quebrado e três rodadas a mais. Nada avisou antes de rodar.
import { recursosDaSpec, esperaDaStory } from "./status.mjs";

const specLida = (issue, tabelas, dominio = "valores-hora", status = "spec") => `---
issue: ${issue}
slug: s${issue}
status: ${status}
---

## Produto

#### AC-${issue}.1 — algo

## Técnica

### Modelo de dados
| Tabela | Coluna | Tipo | Regras |
|---|---|---|---|
${tabelas.map((t) => `| \`${t}\` (nova) | \`id\` | text | PK |\n| | \`x\` | text | not null |`).join("\n")}
| \`projeto\`, \`user\` (existentes) | — | — | Sem mudança. |

### Regras de negócio
- \`registrar(db, {})\` em \`src/lib/domain/${dominio}.ts\` — grava
- \`ler(db)\` em \`src/lib/domain/pessoas.ts\` — já existe
`;

test("recursosDaSpec: tabelas novas ou alteradas do Modelo de dados e arquivos de domínio que ainda não existem", () => {
  const r = recursosDaSpec(specLida(19, ["valor_hora"]), (p) => p === "src/lib/domain/pessoas.ts");
  assert.deepEqual(r, { tabelas: ["valor_hora"], arquivos: ["src/lib/domain/valores-hora.ts"] });
  const alterada = "## Técnica\n\n### Modelo de dados\n| Tabela | Coluna | Tipo | Regras |\n|---|---|---|---|\n| `user` (existente) | `fuso` (nova) | text | nullable |\n";
  assert.deepEqual(recursosDaSpec(alterada).tabelas, ["user"]);
  assert.deepEqual(recursosDaSpec("## Técnica\n\n### Modelo de dados\n_Não se aplica._\n"), { tabelas: [], arquivos: [] });
});

test("esperaDaStory: com a mesma tabela, espera quem tem PR aberto ou, sem PR, a story de número menor", () => {
  const specs = [
    { issue: 18, status: "spec", recursos: { tabelas: ["valor_hora"], arquivos: ["src/lib/domain/valores-hora.ts"] } },
    { issue: 19, status: "spec", recursos: { tabelas: ["valor_hora"], arquivos: ["src/lib/domain/valores-hora.ts"] } },
    { issue: 20, status: "spec", recursos: { tabelas: ["apontamento"], arquivos: [] } },
  ];
  const corrida = [{ number: 18, stage: "ready-for-dev" }, { number: 19, stage: "ready-for-dev" }, { number: 20, stage: "ready-for-dev" }];
  const e19 = esperaDaStory(corrida[1], corrida, specs);
  assert.equal(e19.story, 18);
  assert.deepEqual(e19.em, ["valor_hora", "src/lib/domain/valores-hora.ts"]);
  assert.equal(esperaDaStory(corrida[0], corrida, specs), null, "a menor segue: as duas execuções decidem igual");
  assert.equal(esperaDaStory(corrida[2], corrida, specs), null, "sem sobreposição, roda em paralelo");
  // A #19 já abriu o PR: agora é a #18 que espera o merge dela.
  const comPr = [{ number: 18, stage: "ready-for-dev" }, { number: 19, stage: "in-review", pr: { number: 68 } }];
  assert.deepEqual([esperaDaStory(comPr[0], comPr, specs).story, esperaDaStory(comPr[0], comPr, specs).pr], [19, 68]);
  // Já mergeada (spec em dev no branch padrão) ou ainda sem spec aprovada: não segura ninguém.
  assert.equal(esperaDaStory(corrida[1], corrida, [{ ...specs[0], status: "dev" }, specs[1]]), null);
  assert.equal(esperaDaStory(corrida[1], corrida, [specs[1]]), null);
});

test("collect: a story que espera vem marcada e o próximo passo é a que pode seguir", () => {
  const dir = repo({ files: ALL, gh: { issues: [story(18, ["ready-for-dev"]), story(19, ["ready-for-dev"])], prs: [] } });
  writeFileSync(join(dir, "docs/specs/18-definir.md"), specLida(18, ["valor_hora"]));
  writeFileSync(join(dir, "docs/specs/19-reajustar.md"), specLida(19, ["valor_hora"]));
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "specs"], { cwd: dir });
  const s = collect(dir);
  const s19 = s.stories.find((x) => x.number === 19);
  assert.equal(s19.espera?.story, 18);
  assert.match(s19.espera.motivo, /valor_hora/);
  assert.equal(s.stories.find((x) => x.number === 18).espera, undefined);
  assert.equal(s.next.command, "/fsf:dev 18");
});
