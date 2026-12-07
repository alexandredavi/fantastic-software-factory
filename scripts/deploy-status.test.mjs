// Formatos reais da integração da Vercel, observados no dry-run da F6 (commit status "Vercel" + comentário do bot).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deployStatus } from "./deploy-status.mjs";

function repo(build = "node scripts/fsf/migrate.mjs && next build") {
  const dir = mkdtempSync(join(tmpdir(), "fsf-deploy-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { build } }));
  return dir;
}
const vercel = (state, id) => ({ context: "Vercel", state, target_url: `https://vercel.com/eu/app/${id}`, description: "Deployment has completed" });

beforeEach(() => {
  process.env.FSF_FAKE_GH = join(mkdtempSync(join(tmpdir(), "fsf-ghlog-")), "gh.log");
  delete process.env.FSF_FAKE_GH_API;
  delete process.env.FSF_FAKE_GH_PRS;
  // CLI da Vercel falsa: sem store nenhum (os testes nunca chamam a CLI de verdade).
  process.env.FSF_FAKE_VERCEL = JSON.stringify({ "/v1/storage/stores": { stores: [] } });
});

test("produção pelo status Vercel da main; preview pelo status do head e URL do comentário do bot", () => {
  process.env.FSF_FAKE_GH_API = JSON.stringify({
    "repos/{owner}/{repo}/commits/main/status": { statuses: [{ context: "ci", state: "success" }, vercel("success", "PROD")] },
    "repos/{owner}/{repo}/commits/sha27/status": { statuses: [vercel("success", "PREV")] },
    "repos/{owner}/{repo}/issues/27/comments?per_page=50": [
      { user: { login: "outra-pessoa" }, body: "https://nao-e-esse.vercel.app" },
      { user: { login: "vercel[bot]" }, body: "| Preview | [Visit](https://app-git-docs-no-ar-eu.vercel.app) |" },
    ],
    "repos/{owner}/{repo}/commits/sha28/status": { statuses: [] },
  });
  process.env.FSF_FAKE_GH_PRS = JSON.stringify([{ number: 27, headRefName: "docs/no-ar", headRefOid: "sha27", title: "docs" }, { number: 28, headRefName: "feat/9-x", headRefOid: "sha28", title: "feat" }]);
  const r = deployStatus({ cwd: repo() });
  assert.equal(r.ok, true);
  assert.equal(r.vercel, "conectada");
  assert.deepEqual(r.production, { ref: "main", state: "success", inspect: "https://vercel.com/eu/app/PROD", description: "Deployment has completed" });
  assert.deepEqual(r.previews, [
    { pr: 27, title: "docs", ref: "docs/no-ar", state: "success", url: "https://app-git-docs-no-ar-eu.vercel.app", inspect: "https://vercel.com/eu/app/PREV" },
    { pr: 28, title: "feat", ref: "feat/9-x", state: "sem deploy", url: null, inspect: null },
  ]);
  assert.deepEqual(r.notes, []);
});

test("sem status da Vercel em lugar nenhum: não conectada, com aviso; build sem migração também avisa", () => {
  process.env.FSF_FAKE_GH_API = JSON.stringify({ "repos/{owner}/{repo}/commits/main/status": { statuses: [] } });
  const r = deployStatus({ cwd: repo("next build") });
  assert.equal(r.vercel, "não conectada");
  assert.equal(r.production, null);
  assert.equal(r.notes.length, 2);
});

test("revisão F6: 'Vercel Preview Comments' verde não mascara o deploy que falhou; fork com branch main usa o SHA", () => {
  process.env.FSF_FAKE_GH_API = JSON.stringify({
    "repos/{owner}/{repo}/commits/main/status": { statuses: [vercel("success", "PROD")] },
    "repos/{owner}/{repo}/commits/forksha/status": { statuses: [{ context: "Vercel Preview Comments", state: "success" }, vercel("failure", "FORK")] },
    "repos/{owner}/{repo}/issues/30/comments?per_page=50": [],
  });
  process.env.FSF_FAKE_GH_PRS = JSON.stringify([{ number: 30, headRefName: "main", headRefOid: "forksha", title: "de um fork" }]);
  const r = deployStatus({ cwd: repo() });
  assert.equal(r.previews[0].state, "failure");
  assert.equal(r.previews[0].inspect, "https://vercel.com/eu/app/FORK");
  assert.equal(r.production.inspect, "https://vercel.com/eu/app/PROD");
});

test("Neon-Managed: avisa quando o GitHub não apaga o branch no merge (a limpeza do Neon depende disso)", () => {
  const rotas = (apaga) => JSON.stringify({ "repos/{owner}/{repo}/commits/main/status": { statuses: [vercel("success", "PROD")] }, "repos/{owner}/{repo}": { delete_branch_on_merge: apaga } });
  process.env.FSF_FAKE_GH_API = rotas(false);
  let r = deployStatus({ cwd: repo() });
  assert.equal(r.apagaBranchNoMerge, false);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /Automatically delete head branches/);

  process.env.FSF_FAKE_GH_API = rotas(true);
  r = deployStatus({ cwd: repo() });
  assert.equal(r.apagaBranchNoMerge, true);
  assert.deepEqual(r.notes, []);

  // Sem permissão para ler o repo: desconhecido, sem aviso falso.
  process.env.FSF_FAKE_GH_API = JSON.stringify({ "repos/{owner}/{repo}/commits/main/status": { statuses: [vercel("success", "PROD")] } });
  r = deployStatus({ cwd: repo() });
  assert.equal(r.apagaBranchNoMerge, null);
  assert.deepEqual(r.notes, []);
});

// Retro do Lida (2026-12-07): o banco de produção nasceu pelo Storage da Vercel e ninguém percebeu até os previews
// falharem. Formato real de /v1/storage/stores (CLI 54.15.1, observado no time do Lida, sem os secrets): o banco do
// Storage é um store "integration" com product.slug "neon" e capabilities.billable ("Billed via Vercel"); a integração
// Neon-Managed não aparece nessa lista.
const storeNeon = (name, projects) => ({
  id: `store_${name}`, type: "integration", name, billingState: "active", status: "available", ownership: "owned",
  capabilities: { billable: true, secretsSync: true, projects: true },
  metadata: { region: "gru1", auth: true },
  secrets: [{ name: "DATABASE_URL", tokenSetKey: "DATABASE_URL", length: 105 }],
  externalResourceId: "small-queen-00000000", externalResourceStatus: "ready",
  product: { id: "iap_x", name: "Neon", slug: "neon", integration: { id: "oac_x", name: "Neon", slug: "neon" } },
  projectsMetadata: projects.map(([projectId, name]) => ({ id: `spc_${name}`, projectId, name, environments: ["production", "preview", "development"], envVarPrefix: null })),
});
const rotasProd = JSON.stringify({ "repos/{owner}/{repo}/commits/main/status": { statuses: [vercel("success", "PROD")] }, "repos/{owner}/{repo}": { delete_branch_on_merge: true } });

test("Lida: banco do Storage da Vercel ligado ao projeto → aviso para trocar para a Neon-Managed, só com nomes", () => {
  process.env.FSF_FAKE_GH_API = rotasProd;
  process.env.FSF_FAKE_VERCEL = JSON.stringify({
    "/v1/storage/stores": { stores: [storeNeon("neon-pink-school", [["prj_lida", "lida"]]), storeNeon("outro-db", [["prj_outro", "outro"]]), { ...storeNeon("blob", [["prj_lida", "lida"]]), product: { name: "Blob", slug: "blob" } }] },
  });
  const dir = repo();
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "lida", scripts: { build: "node scripts/fsf/migrate.mjs && next build" } }));
  const r = deployStatus({ cwd: dir });
  assert.deepEqual(r.storage, { checked: true, vercelManaged: [{ name: "neon-pink-school", product: "Neon", projects: ["lida"] }] });
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /O banco é o do Storage da Vercel \(neon-pink-school, "Billed via Vercel"\): troque para a Neon-Managed/);
  assert.match(r.notes[0], /Produto que já usa o banco do Storage da Vercel/);
  // Nunca vaza segredo nem nome de variável do store.
  assert.doesNotMatch(JSON.stringify(r), /DATABASE_URL|small-queen|postgres/i);
});

test("Lida: o projeto também é achado pelo link local (.vercel/project.json), e o time vai na consulta", () => {
  process.env.FSF_FAKE_GH_API = rotasProd;
  process.env.FSF_FAKE_VERCEL = JSON.stringify({ "/v1/storage/stores?teamId=team_abc123": { stores: [storeNeon("neon-x", [["prj_123", "nome-na-vercel"]])] } });
  const dir = repo();
  mkdirSync(join(dir, ".vercel"));
  writeFileSync(join(dir, ".vercel/project.json"), JSON.stringify({ projectId: "prj_123", orgId: "team_abc123" }));
  const r = deployStatus({ cwd: dir });
  assert.equal(r.storage.vercelManaged[0].name, "neon-x");
});

test("Lida: banco do Storage desconectado (projectsMetadata vazio) ou Neon-Managed → sem aviso", () => {
  process.env.FSF_FAKE_GH_API = rotasProd;
  process.env.FSF_FAKE_VERCEL = JSON.stringify({ "/v1/storage/stores": { stores: [storeNeon("neon-pink-school", [])] } });
  const r = deployStatus({ cwd: repo() });
  assert.deepEqual(r.storage, { checked: true, vercelManaged: [] });
  assert.deepEqual(r.notes, []);
});

test("Lida: sem a CLI da Vercel (ou sem login), diz que não conferiu, sem falhar", () => {
  process.env.FSF_FAKE_GH_API = rotasProd;
  process.env.FSF_FAKE_VERCEL = JSON.stringify({ "/v1/storage/stores": { erro: "Error: No existing credentials found. Please run `vercel login`" } });
  let r = deployStatus({ cwd: repo() });
  assert.equal(r.ok, true);
  assert.equal(r.storage.checked, false);
  assert.match(r.notes[0], /não deu para conferir pela CLI da Vercel/);
  assert.match(r.notes[0], /vercel login/);

  process.env.FSF_FAKE_VERCEL = "{}";
  r = deployStatus({ cwd: repo() });
  assert.equal(r.ok, true);
  assert.equal(r.storage.checked, false);
});

