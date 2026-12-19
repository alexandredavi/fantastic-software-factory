import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensure, installWorkflow, patchNextConfig } from "./ensure.mjs";

const NEXT_CONFIG = `import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
};

export default nextConfig;
`;
const CI = readFileSync(new URL("../templates/app/workflows/ci.yml", import.meta.url), "utf8");

function app() {
  const dir = mkdtempSync(join(tmpdir(), "fsf-ensure-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", scripts: { dev: "next dev" }, dependencies: { next: "16.4.6" } }, null, 2));
  writeFileSync(join(dir, "next.config.ts"), NEXT_CONFIG);
  mkdirSync(join(dir, ".github/workflows"), { recursive: true });
  writeFileSync(join(dir, ".github/workflows/ci.yml"), CI);
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  return dir;
}
const read = (dir, p) => readFileSync(join(dir, p), "utf8");

test("next.config recebe serverExternalPackages, sem duplicar e respeitando lista existente", () => {
  const out = patchNextConfig(NEXT_CONFIG);
  assert.match(out, /const nextConfig: NextConfig = \{\n  serverExternalPackages: \["@electric-sql\/pglite"\],/);
  assert.equal(patchNextConfig(out), out);
  assert.match(patchNextConfig('const nextConfig = {\n  serverExternalPackages: ["sharp"],\n};'), /\["@electric-sql\/pglite", "sharp"\]/);
  assert.throws(() => patchNextConfig("module.exports = require('./x');"), /Não reconheci/);
});

test("workflow: cria quando falta e nunca sobrescreve o do produto", () => {
  assert.equal(installWorkflow(null, "ci.yml").action, "create");
  assert.equal(installWorkflow(CI, "ci.yml").action, "keep");
  assert.equal(installWorkflow(CI.replace(/\n/g, "\r\n"), "ci.yml").action, "keep", "CRLF do Windows");
  assert.equal(installWorkflow(CI + "\n  extra:\n    runs-on: x\n", "ci.yml").action, "keep");
});

test("workflow do Mr. Whiz antigo no produto: não sobrescreve, mas diz como atualizar; mais novo: avisa do plugin velho", () => {
  const atual = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
  const v = Number(/\(v(\d+)\)/.exec(atual)[1]);
  const velho = installWorkflow(atual.replace(`(v${v})`, `(v${v - 1})`), "fsf-whiz.yml");
  assert.equal(velho.action, "outdated");
  assert.match(velho.note, new RegExp(`v${v - 1}; este plugin traz a v${v}`));
  assert.match(velho.note, /copie templates\/app\/workflows\/fsf-whiz\.yml do plugin por cima de \.github\/workflows\/fsf-whiz\.yml/);
  const novo = installWorkflow(atual.replace(`(v${v})`, `(v${v + 1})`), "fsf-whiz.yml");
  assert.equal(novo.action, "warn");
  assert.equal(installWorkflow(atual, "fsf-whiz.yml").action, "keep");
});

test("fsf-gates sem versão no produto (de antes da v2): diz como atualizar; igual ao do plugin: nada", () => {
  const atual = readFileSync(new URL("../templates/app/workflows/fsf-gates.yml", import.meta.url), "utf8");
  assert.match(atual.split("\n").slice(0, 6).join("\n"), /\(v2\)/);
  const antigo = atual.replace(/ \(v\d+\)/, "").replace(/\n      # v2:[\s\S]*$/, "\n");
  const r = installWorkflow(antigo, "fsf-gates.yml");
  assert.equal(r.action, "outdated");
  assert.match(r.note, /de antes da numeração das versões; este plugin traz a v2/);
  assert.equal(installWorkflow(atual, "fsf-gates.yml").action, "keep");
  // workflow sem versão no plugin (ci.yml) continua sem aviso
  assert.equal(installWorkflow(CI + "\n  extra:\n    runs-on: x\n", "ci.yml").action, "keep");
});

test("ensure db: arquivos, script, next.config e .gitignore; sem rota de reset enquanto não há testes", () => {
  const dir = app();
  const r = ensure("db", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  for (const p of ["src/db/index.ts", "src/db/local.ts", "src/db/schema.ts", "src/db/testing.ts", "drizzle.config.ts"]) assert.ok(existsSync(join(dir, p)), p);
  assert.equal(existsSync(join(dir, "src/app/api/e2e/reset/route.ts")), false);
  assert.equal(JSON.parse(read(dir, "package.json")).scripts["db:generate"], "drizzle-kit generate");
  assert.match(read(dir, "next.config.ts"), /serverExternalPackages/);
  assert.match(read(dir, ".gitignore"), /\.fsf\//);
  assert.ok(r.paths.includes("next.config.ts"));
});

test("ensure tests depois de db: rota de reset, scripts, CI e gitignore de relatórios", () => {
  const dir = app();
  ensure("db", { cwd: dir, "skip-install": true });
  const r = ensure("tests", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  for (const p of ["vitest.config.ts", "playwright.config.ts", "e2e/support.ts", "scripts/fsf/traceability.mjs", "src/app/api/e2e/reset/route.ts"]) assert.ok(existsSync(join(dir, p)), p);
  const s = JSON.parse(read(dir, "package.json")).scripts;
  assert.equal(s.test, "vitest run");
  assert.equal(s["test:e2e"], "playwright test");
  assert.match(read(dir, ".github/workflows/ci.yml"), /test:e2e/);
  assert.ok(existsSync(join(dir, "scripts/fsf/migracoes.mjs")));
  assert.equal(s.migracoes, "node scripts/fsf/migracoes.mjs");
  assert.match(read(dir, ".gitignore"), /test-results\//);
});

test("ensure é idempotente e não sobrescreve arquivo do produto", () => {
  const dir = app();
  ensure("db", { cwd: dir, "skip-install": true });
  writeFileSync(join(dir, "src/db/schema.ts"), "export const minhaTabela = 1;\n");
  const r = ensure("db", { cwd: dir, "skip-install": true });
  assert.deepEqual(r.changed, []);
  assert.equal(read(dir, "src/db/schema.ts"), "export const minhaTabela = 1;\n");
});

test("camada desconhecida e repo sem app dão erro", () => {
  assert.equal(ensure("xyz", { cwd: app() }).ok, false);
  assert.match(ensure("db", { cwd: mkdtempSync(join(tmpdir(), "fsf-ensure-vazio-")) }).error, /setup/);
});

test("revisão F3: next.config com export default direto e .mjs são aceitos", () => {
  assert.match(patchNextConfig("export default {\n  reactStrictMode: true,\n};\n"), /export default \{\n  serverExternalPackages: \["@electric-sql\/pglite"\],/);
  const dir = app();
  writeFileSync(join(dir, "next.config.mjs"), "export default {\n};\n");
  rmSync(join(dir, "next.config.ts"));
  const r = ensure("db", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.match(read(dir, "next.config.mjs"), /serverExternalPackages/);
});

test("revisão F3: next.config irreconhecível falha ANTES de escrever qualquer arquivo", () => {
  const dir = app();
  writeFileSync(join(dir, "next.config.ts"), "module.exports = require('./outra-config');\n");
  const r = ensure("db", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, false);
  assert.match(r.error, /serverExternalPackages/);
  assert.equal(existsSync(join(dir, "src/db/index.ts")), false);
  assert.equal(JSON.parse(read(dir, "package.json")).scripts["db:generate"], undefined);
});

test("F4: ensure deploy — migrate.mjs, runbook e build que migra antes (idempotente)", () => {
  const dir = app();
  const pkg = JSON.parse(read(dir, "package.json"));
  pkg.scripts.build = "next build";
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  const r = ensure("deploy", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.ok(existsSync(join(dir, "scripts/fsf/migrate.mjs")));
  assert.match(read(dir, "docs/deploy.md"), /## Rollback/);
  assert.equal(JSON.parse(read(dir, "package.json")).scripts.build, "node scripts/fsf/migrate.mjs && next build");
  ensure("deploy", { cwd: dir, "skip-install": true });
  assert.equal(JSON.parse(read(dir, "package.json")).scripts.build, "node scripts/fsf/migrate.mjs && next build");
});

test("F4: ensure release — workflow, config e manifest com a versão do app", () => {
  const dir = app();
  const pkg = JSON.parse(read(dir, "package.json"));
  pkg.version = "0.3.0";
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  const r = ensure("release", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.match(read(dir, ".github/workflows/release-please.yml"), /release-please-action@v5/);
  assert.equal(JSON.parse(read(dir, "release-please-config.json")).packages["."]["release-type"], "node");
  assert.deepEqual(JSON.parse(read(dir, ".release-please-manifest.json")), { ".": "0.3.0" });
  assert.ok(r.paths.includes(".release-please-manifest.json"));
});

test("dry-run F6: release-please sem prefixo de componente na tag (v0.2.0, não app-v0.2.0)", () => {
  const cfg = JSON.parse(readFileSync(new URL("../templates/app/release-please-config.json", import.meta.url), "utf8"));
  assert.equal(cfg.packages["."]["include-component-in-tag"], false);
});

test("F5: ensure whiz — instala o workflow do Mr. Whiz; CI e gates do setup ficam como estão", () => {
  const dir = app();
  writeFileSync(join(dir, ".github/workflows/fsf-gates.yml"), readFileSync(new URL("../templates/app/workflows/fsf-gates.yml", import.meta.url), "utf8"));
  const r = ensure("whiz", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.match(read(dir, ".github/workflows/fsf-whiz.yml"), /anthropics\/claude-code-action@v1/);
  assert.match(read(dir, ".github/workflows/fsf-gates.yml"), /gh workflow run fsf-whiz\.yml/);
  assert.match(read(dir, ".github/workflows/ci.yml"), /workflow_dispatch:/);
  assert.ok(!r.changed.includes(".github/workflows/ci.yml") && !r.changed.includes(".github/workflows/fsf-gates.yml"));
  assert.deepEqual(r.notes, []);
});

test("F5: workflows customizados não são sobrescritos", () => {
  const dir = app();
  writeFileSync(join(dir, ".github/workflows/ci.yml"), "name: ci\n# meu CI\n");
  writeFileSync(join(dir, ".github/workflows/fsf-gates.yml"), "name: fsf-gates\n# meu\n");
  const r = ensure("whiz", { cwd: dir, "skip-install": true });
  assert.equal(read(dir, ".github/workflows/ci.yml"), "name: ci\n# meu CI\n");
  assert.equal(read(dir, ".github/workflows/fsf-gates.yml"), "name: fsf-gates\n# meu\n");
  // o ci.yml não tem versão no plugin: nada a dizer. O fsf-gates sem versão é de antes da v2: só o aviso.
  assert.equal(r.notes.length, 1, r.notes.join("\n"));
  assert.match(r.notes[0], /^O fsf-gates\.yml do produto é de antes da numeração das versões/);
});

test("dry-run F5: o Mr. Whiz libera só o bot github-actions e usa o token do Mr. Whiz", () => {
  const dir = app();
  const r = ensure("whiz", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  const wf = read(dir, ".github/workflows/fsf-whiz.yml");
  assert.equal((wf.match(/allowed_bots: github-actions/g) || []).length, 5, "dev, testes, spec, ajuste da spec (rodada de achados, v12) e review");
  assert.doesNotMatch(wf, /allowed_bots: "\*"|allowed_bots: \*/);
  assert.match(wf, /FSF_WHIZ_TOKEN/);
  assert.match(wf, /name: Esperar o CI do PR[\s\S]*name: Review/);
  assert.match(wf, /steps.pre.outputs.skip/);
  assert.match(wf, /name: fsf-diario/);
  assert.match(wf, /Bash\(npx shadcn@4\.23\.1 view:\*\)/);
  assert.match(wf, /vars\.FSF_AUTOMERGE == 'dev'/);
  assert.match(wf, /prompt: "\/fsf:spec /);
  // o token nunca fica no env do job inteiro (npm ci, dependências)
  assert.ok(!wf.split("steps:")[0].includes("secrets.FSF_WHIZ_TOKEN"), "token no env do job");
});

// claude_args de cada passo do Mr. Whiz, pela skill que o passo chama (dev, testes, review). O passo que só atende um
// pedido por comentário (prompt terminado em --pedido) vira "<skill>:pedido".
const argsPorEtapa = (wf) => Object.fromEntries([...wf.matchAll(/prompt: "\/fsf:(\w+)([^\n]*)\n\s*claude_args: ([^\n]*)/g)]
  .map(([, etapa, resto, a]) => [/ --(?:pedido|\$\{\{ env\.MODO \}\})"$/.test(resto) ? `${etapa}:pedido` : etapa, a]));

test("Mr. Whiz: só o passo de review libera gh issue create (um achado Importante vira issue)", () => {
  const atual = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
  const porEtapa = argsPorEtapa(atual);
  assert.deepEqual(Object.keys(porEtapa).sort(), ["dev", "prototipo:pedido", "review", "spec", "spec:pedido", "testes"]);
  assert.match(porEtapa.review, /--allowedTools "[^"]*Bash\(gh issue create:\*\)[^"]*"/);
  // nada além de criar: o review não edita, fecha nem comenta issues
  assert.doesNotMatch(porEtapa.review, /gh issue (edit|close|delete|comment|reopen|transfer)|Bash\(gh issue:\*\)|Bash\(gh:\*\)/);
  for (const etapa of ["dev", "testes", "spec", "spec:pedido", "prototipo:pedido"]) assert.doesNotMatch(porEtapa[etapa], /gh issue/, etapa);
  // o review continua sem aceitar edições automaticamente
  assert.doesNotMatch(porEtapa.review, /acceptEdits|bypassPermissions/);
});

// Passos do workflow: nome → bloco de texto até o próximo "- name:"/"- uses:" no mesmo nível.
const passo = (wf, nome) => {
  const i = wf.indexOf(`- name: ${nome}`);
  assert.ok(i >= 0, `sem o passo ${nome}`);
  const resto = wf.slice(i + 1);
  const fim = resto.search(/\n      - (name|uses|if):/);
  return wf.slice(i, fim < 0 ? undefined : i + 1 + fim);
};

test("Mr. Whiz v8: o merge automático é um passo de shell, travado pela variável, pelo veredito do review e pelo CI", () => {
  const wf = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
  // o modelo nunca recebe merge nem aprovação
  for (const [etapa, a] of Object.entries(argsPorEtapa(wf))) assert.doesNotMatch(a, /gh pr merge|--approve|gh api|Bash\(gh:\*\)|gh pr:\*/, etapa);
  const merge = passo(wf, "Merge automático");
  assert.doesNotMatch(merge, /claude-code-action/);
  assert.match(merge, /if: steps\.pre\.outputs\.skip != 'true' && env\.ETAPA == 'dev' && steps\.pr\.outputs\.number != '' && vars\.FSF_AUTOMERGE == 'dev'/);
  assert.match(merge, /<!-- fsf:review sha=\$sha bloqueia=nao -->/);
  assert.match(merge, /select\(\.submittedAt >= \$t\)/, "só vale o review publicado neste job");
  assert.match(merge, /completed\/success/, "só com o CI do commit verde");
  assert.match(merge, /fsf:segurar/);
  assert.match(merge, /gh pr merge "\$PR" --squash --match-head-commit "\$sha"/);
  // o token da pessoa só aparece no merge; a leitura usa o github.token
  assert.match(merge, /MERGE_TOKEN: \$\{\{ secrets\.FSF_WHIZ_TOKEN \}\}/);
  assert.match(merge, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  const codigo = wf.replace(/^\s*#.*\n/gm, "");
  assert.equal((codigo.match(/gh pr merge/g) || []).length, 1, "gh pr merge só no passo de merge");
  // o merge vem depois do review, e o review recebe o número do PR
  assert.ok(wf.indexOf("- name: Review") < wf.indexOf("- name: Merge automático"));
  assert.match(passo(wf, "Review"), /prompt: "\/fsf:review \$\{\{ steps\.pr\.outputs\.number \|\| steps\.spec_pr\.outputs\.number \}\}"/);
  // somente_review pula o dev e os testes
  for (const nome of ["Dev", "Testes de aceite"]) assert.match(passo(wf, nome), /steps\.pre\.outputs\.so_review != 'true'/, nome);
});

test("ensure whiz: o Mr. Whiz customizado fica como está, sem aviso", () => {
  const dir = app();
  const wfPath = join(dir, ".github/workflows/fsf-whiz.yml");
  const atual = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
  const custom = atual.replace("timeout-minutes: 90", "timeout-minutes: 120");
  assert.notEqual(custom, atual);
  writeFileSync(wfPath, custom);
  const r = ensure("whiz", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.equal(read(dir, ".github/workflows/fsf-whiz.yml"), custom);
  assert.ok(!r.notes.some((n) => n.includes("fsf-whiz.yml")));
});

test("Mr. Whiz v9: a etapa spec roda /fsf:spec e o parecer, e nunca mergeia o PR da spec", () => {
  const wf = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
  assert.match(wf, /etapa:\n\s*description:[^\n]*\n\s*type: choice\n\s*options: \[dev, spec\]\n\s*default: dev/);
  assert.match(wf, /ETAPA_IN: \$\{\{ github\.event\.inputs\.etapa \|\| 'dev' \}\}/, "a label ready-for-dev continua sendo a etapa dev");
  const spec = passo(wf, "Spec técnica");
  assert.match(spec, /env\.ETAPA == 'spec'/);
  assert.match(spec, /steps\.pre\.outputs\.so_review != 'true'/);
  // a spec só escreve documento e abre o PR pelo gate.mjs: sem npm, gh nem merge
  assert.match(argsPorEtapa(wf).spec, /--allowedTools "Bash\(node:\*\),Bash\(git status:\*\)"/);
  // dev, testes, npm ci, navegador, espera do CI e merge só na etapa dev
  for (const nome of ["Dev", "Testes de aceite", "Esperar o CI do PR", "Merge automático"]) assert.match(passo(wf, nome), /env\.ETAPA == 'dev'/, nome);
  // (o pedido por comentário também instala: ele pode mexer nas telas, mesmo num PR de spec)
  assert.match(wf, /\(env\.ETAPA == 'dev' \|\| env\.MODO == 'pedido'\)\n\s*run: npm ci/);
  assert.match(wf, /\(env\.ETAPA == 'dev' \|\| env\.MODO == 'pedido'\)\n\s*run: npx playwright install/);
  // o PR da spec é achado pelo branch docs/spec-N-* e vai para o review (parecer de gate de spec)
  assert.match(wf, /spec\) prefixo="docs\/spec-\$\{STORY\}-" ;;/);
  const prSpec = passo(wf, "PR da spec");
  assert.doesNotMatch(prSpec, /gh pr merge|claude-code-action/);
  assert.ok(wf.indexOf("- name: Spec técnica") < wf.indexOf("- name: PR da spec"));
  assert.ok(wf.indexOf("- name: PR da spec") < wf.indexOf("- name: Review"));
  assert.match(passo(wf, "Review"), /steps\.spec_pr\.outputs\.number != ''/);
});

test("gates v3: protótipo aprovado dispara o Mr. Whiz na etapa spec, a menos que FSF_WHIZ_SPEC=manual", () => {
  const wf = readFileSync(new URL("../templates/app/workflows/fsf-gates.yml", import.meta.url), "utf8");
  assert.match(wf, /WHIZ_SPEC: \$\{\{ vars\.FSF_WHIZ_SPEC \}\}/);
  assert.match(wf, /if \[ "\$WHIZ_SPEC" = "manual" \]/);
  assert.match(wf, /gh workflow run fsf-whiz\.yml --repo "\$REPO" -f story="\$n" -f etapa=spec/);
  // a spec aprovada continua disparando a etapa dev (sem -f etapa)
  assert.match(wf, /"\$stage" = "spec" \][\s\S]*gh workflow run fsf-whiz\.yml --repo "\$REPO" -f story="\$n"\n/);
});

test("retro 2026-11-29 (2): workflow do produto mais novo que o do plugin → não mexe e avisa para atualizar o plugin", () => {
  const dir = app();
  const wfPath = join(dir, ".github/workflows/fsf-whiz.yml");
  const atual = readFileSync(new URL("../templates/app/workflows/fsf-whiz.yml", import.meta.url), "utf8");
  const n = Number(/\(v(\d+)\)/.exec(atual)[1]);
  // Uma versão futura do Mr. Whiz, instalada por um plugin mais novo (com um passo que este plugin não conhece).
  const futura = atual.replace(`(v${n})`, `(v${n + 1})`).replace("timeout-minutes: 90", "timeout-minutes: 95");
  writeFileSync(wfPath, futura);
  let r = ensure("whiz", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.equal(read(dir, ".github/workflows/fsf-whiz.yml"), futura, "nunca rebaixa o workflow");
  const aviso = r.notes.find((x) => x.includes("fsf-whiz.yml"));
  assert.ok(aviso, "sem aviso de plugin mais velho");
  assert.match(aviso, new RegExp(`v${n + 1}.*v${n}`));
  assert.match(aviso, /\/plugin update/);

});

test("retro 2026-12-19: migrate.mjs de antes da v2 no produto → o dev (ensure db) diz como trazer a conferência do histórico", () => {
  const dir = app();
  mkdirSync(join(dir, "scripts/fsf"), { recursive: true });
  // O migrate.mjs que o Lida tem: sem número de versão no cabeçalho.
  writeFileSync(join(dir, "scripts/fsf/migrate.mjs"), "#!/usr/bin/env node\n// Aplica as migrações do Drizzle (./drizzle) no Neon, no começo do build da Vercel.\n");
  const r = ensure("db", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  const nota = r.notes.find((n) => n.includes("scripts/fsf/migrate.mjs"));
  assert.ok(nota, `sem aviso do migrate.mjs: ${JSON.stringify(r.notes)}`);
  assert.match(nota, /templates\/app\/fsf\/migrate\.mjs/);
  assert.match(read(dir, "scripts/fsf/migrate.mjs"), /Aplica as migrações/, "não sobrescreve o do produto");
  // Em dia (o do plugin): sem aviso; sem migrate.mjs (sem /fsf:deploy): sem aviso.
  writeFileSync(join(dir, "scripts/fsf/migrate.mjs"), readFileSync(new URL("../templates/app/fsf/migrate.mjs", import.meta.url), "utf8"));
  assert.equal(ensure("db", { cwd: dir, "skip-install": true }).notes.some((n) => n.includes("migrate.mjs")), false);
  rmSync(join(dir, "scripts/fsf/migrate.mjs"));
  assert.equal(ensure("db", { cwd: dir, "skip-install": true }).notes.some((n) => n.includes("migrate.mjs")), false);
});
