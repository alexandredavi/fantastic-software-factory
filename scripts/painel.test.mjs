// Testes do painel da fábrica (P1 do docs/painel.md): o modelo que a página desenha, a segurança do servidor local
// e a CLI. Rodar: node --test scripts/
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ESTATICOS,
  ETAPAS,
  PASTA_ESTATICA,
  acaoDaStory,
  celulasDaStory,
  comandoDoProximo,
  criarServidor,
  fundacaoDoProduto,
  montarPainel,
  normalizarExecucao,
} from "./painel.mjs";

const PR = (number) => ({ number, url: `https://github.com/acme/ponto/pull/${number}` });
const story = (number, stage, extra = {}) => ({ number, title: `Story ${number}`, stage, epic: 1, pr: null, ...extra });
const estados = (cels) => cels.map((c) => c.estado).join(" ");

const ARTEFATOS_OK = Object.fromEntries(["discovery", "app", "prd", "backlog", "designSystem", "deploy"].map((k) => [k, { merged: true }]));
const status = (extra = {}) => ({
  cwd: "/tmp/ponto",
  nome: "Ponto",
  defaultBranch: "main",
  github: "ok",
  artifacts: ARTEFATOS_OK,
  epics: [{ number: 1, title: "[C1] Registro de tempo", state: "OPEN" }],
  stories: [],
  whiz: false,
  automerge: false,
  whizSpec: false,
  whizLocal: null,
  next: null,
  avisos: [],
  ...extra,
});

test("cada estágio vira as seis etapas na ordem Protótipo, Spec, Dev, Testes, Review, Merge", () => {
  assert.deepEqual(ETAPAS, ["Protótipo", "Spec", "Dev", "Testes", "Review", "Merge"]);
  assert.equal(estados(celulasDaStory(story(1, "backlog"))), "fazer fazer fazer fazer fazer fazer");
  assert.equal(estados(celulasDaStory(story(1, "design-review", { pr: PR(3) }))), "voce fazer fazer fazer fazer fazer");
  assert.equal(estados(celulasDaStory(story(1, "design-approved"))), "ok fazer fazer fazer fazer fazer");
  assert.equal(estados(celulasDaStory(story(1, "spec-review", { pr: PR(3) }))), "ok voce fazer fazer fazer fazer");
  assert.equal(estados(celulasDaStory(story(1, "ready-for-dev"))), "ok ok fazer fazer fazer fazer");
  assert.equal(estados(celulasDaStory(story(1, "done"))), "ok ok ok ok ok ok");
  const gate = celulasDaStory(story(1, "spec-review", { pr: PR(3) }))[1];
  assert.equal(gate.url, "https://github.com/acme/ponto/pull/3");
  assert.equal(gate.nota, "PR #3");
});

test("com o Mr. Whiz no Actions, spec e dev ficam com ele; no modo local, 'nesta máquina'", () => {
  assert.deepEqual(celulasDaStory(story(1, "design-approved"), { whizSpec: true })[1], { estado: "whiz", nota: "Actions" });
  assert.deepEqual(celulasDaStory(story(1, "ready-for-dev"), { whiz: true })[2], { estado: "whiz", nota: "Actions" });
  const local = { story: 1, etapa: "dev" };
  assert.deepEqual(celulasDaStory(story(1, "ready-for-dev"), { local })[2], { estado: "whiz", nota: "nesta máquina" });
  // A story que é o próximo passo (rodar) mostra onde a pessoa entra.
  assert.equal(celulasDaStory(story(1, "backlog"), { proximo: { action: "run", story: 1 } })[0].estado, "voce");
});

test("story em review: testes, review e merge seguem o veredito do review da fábrica", () => {
  const base = { pr: PR(9), acceptanceTests: true };
  assert.equal(estados(celulasDaStory(story(1, "in-review", { ...base, review: null }))), "ok ok ok ok voce fazer");
  assert.equal(estados(celulasDaStory(story(1, "in-review", { ...base, review: { bloqueia: true } }))), "ok ok ok ok bloq fazer");
  assert.equal(estados(celulasDaStory(story(1, "in-review", { ...base, review: { bloqueia: false } }))), "ok ok ok ok ok voce");
  const auto = celulasDaStory(story(1, "in-review", { ...base, review: { bloqueia: false } }), { automerge: true });
  assert.deepEqual(auto[5], { estado: "whiz", nota: "merge automático", url: PR(9).url });
  const semTestes = celulasDaStory(story(1, "in-review", { pr: PR(9), acceptanceTests: false, review: null }));
  assert.deepEqual(semTestes[3], { estado: "voce", nota: "/fsf:testes 1" });
  const doWhiz = celulasDaStory(story(1, "in-review", { pr: PR(9), acceptanceTests: false, review: null, fromWhiz: true }), { whiz: true });
  assert.equal(estados(doWhiz), "ok ok ok whiz whiz fazer");
});

test("'Rodar aqui' só aparece quando não duplica trabalho", () => {
  assert.equal(acaoDaStory(story(1, "ready-for-dev")).aqui, "/fsf:whiz local 1");
  assert.equal(acaoDaStory(story(1, "design-approved")).aqui, "/fsf:whiz local 1");
  assert.equal(acaoDaStory(story(1, "in-review", { pr: PR(9), review: null })).aqui, "/fsf:whiz local 1 review");
  assert.equal(acaoDaStory(story(1, "in-review", { pr: PR(9), review: { bloqueia: true } })).aqui, "/fsf:whiz local 1 review");
  // Review que já liberou não se refaz; a story rodando no Actions ou o modo local ocupado também não.
  assert.equal(acaoDaStory(story(1, "in-review", { pr: PR(9), review: { bloqueia: false } })).aqui, null);
  assert.equal(acaoDaStory(story(1, "ready-for-dev"), { rodandoNoActions: true }).aqui, null);
  assert.equal(acaoDaStory(story(1, "ready-for-dev"), { local: { story: 2, etapa: "dev" } }).aqui, null);
  assert.equal(acaoDaStory(story(1, "backlog")).aqui, null);
  assert.equal(acaoDaStory(story(1, "done")).aqui, null);
});

test("ação da story: comando para copiar e o link do PR", () => {
  assert.deepEqual(acaoDaStory(story(4, "backlog")), { texto: "Ainda sem protótipo.", comando: "/fsf:prototipo 4", url: null, aqui: null });
  assert.equal(acaoDaStory(story(4, "ready-for-dev")).comando, "/fsf:dev 4");
  assert.equal(acaoDaStory(story(4, "ready-for-dev"), { whiz: true }).comando, null);
  assert.equal(acaoDaStory(story(4, "in-review", { pr: PR(9), acceptanceTests: true, review: null }), { whiz: true }).comando, "/fsf:whiz 4 review");
  assert.equal(acaoDaStory(story(4, "in-review", { pr: PR(9), acceptanceTests: true, review: null })).comando, "/fsf:review 9");
  const bloq = acaoDaStory(story(4, "in-review", { pr: PR(9), review: { bloqueia: true } }), { whiz: true });
  assert.equal(bloq.comando, "/fsf:dev 4");
  assert.equal(bloq.url, PR(9).url);
  assert.match(bloq.texto, /\/whiz <o que mudar>/);
});

test("o comando do próximo passo só é para copiar quando a ação é rodar (num merge, falta o merge)", () => {
  assert.equal(comandoDoProximo({ action: "run", command: "/fsf:prd" }), "/fsf:prd");
  assert.equal(comandoDoProximo({ action: "merge", command: "/fsf:deploy", pr: PR(31) }), null);
  assert.equal(comandoDoProximo({ action: "wait", command: "/fsf:dev 5" }), null);
  assert.equal(comandoDoProximo(null), null);
  const merge = acaoDaStory(story(6, "spec-review", { pr: PR(29) }), { proximo: { action: "merge", command: "/fsf:spec 6", story: 6, pr: PR(29), reason: "Revisar e mergear" } });
  assert.equal(merge.comando, null);
  assert.equal(merge.url, PR(29).url);
});

test("fundação: aprovado, PR ou branch aguardando o merge, próximo passo e a fazer", () => {
  const f = fundacaoDoProduto({
    artifacts: { discovery: { merged: true }, app: { pendingPr: PR(2) }, prd: { pendingBranch: "docs/prd" }, backlog: {}, designSystem: {}, deploy: {} },
    next: { action: "run", command: "/fsf:backlog" },
  });
  assert.deepEqual(f.map((x) => x.chave), ["discovery", "app", "prd", "backlog", "designSystem", "deploy"]);
  assert.deepEqual(f.map((x) => x.estado), ["ok", "voce", "voce", "voce", "fazer", "fazer"]);
  assert.equal(f[1].url, PR(2).url);
  assert.equal(f[2].nota, "branch docs/prd");
  assert.equal(f[3].nota, "próximo passo");
});

test("execuções do Actions: estados normalizados e ligadas à story só pelo evento issues", () => {
  assert.equal(normalizarExecucao({ status: "in_progress" }).estado, "rodando");
  assert.equal(normalizarExecucao({ status: "queued" }).estado, "rodando");
  assert.equal(normalizarExecucao({ status: "completed", conclusion: "success" }).estado, "sucesso");
  assert.equal(normalizarExecucao({ status: "completed", conclusion: "failure" }).estado, "falha");
  assert.equal(normalizarExecucao({ status: "completed", conclusion: "cancelled" }).estado, "cancelada");

  const s = status({ whiz: true, stories: [story(5, "ready-for-dev", { title: "Lançamento manual" })] });
  const p = montarPainel(s, {
    disponivel: true,
    lista: [
      { databaseId: 2, status: "in_progress", event: "issues", displayTitle: "Lançamento manual", url: "https://github.com/acme/ponto/actions/runs/2" },
      { databaseId: 1, status: "completed", conclusion: "failure", event: "workflow_dispatch", displayTitle: "Lançamento manual" },
    ],
  });
  assert.equal(p.whiz.rodandoNoActions, 1);
  assert.deepEqual(p.execucoes.map((e) => e.story), [5, null]);
  const st = p.epicos[0].stories[0];
  assert.deepEqual(st.execucoes.map((e) => e.id), [2]);
  assert.equal(st.acao.aqui, null, "rodando no Actions: nada de rodar aqui ao mesmo tempo");
});

test("stories agrupadas por épico, com [capacidade] separada do título e o grupo 'Sem épico'", () => {
  const p = montarPainel(status({
    epics: [{ number: 1, title: "[C1] Registro de tempo", state: "OPEN" }, { number: 2, title: "Relatórios", state: "CLOSED" }],
    stories: [story(4, "done"), story(5, "backlog"), story(7, "backlog", { epic: 2 }), story(8, "backlog", { epic: null }), story(9, "backlog", { epic: 99 })],
  }));
  assert.deepEqual(p.epicos.map((e) => [e.numero, e.cap, e.titulo, e.aberto]), [[1, "C1", "Registro de tempo", true], [2, null, "Relatórios", false], [null, null, "Sem épico", true]]);
  assert.deepEqual(p.epicos.map((e) => e.stories.map((s) => s.numero)), [[4, 5], [7], [8, 9]]);
  assert.deepEqual([p.epicos[0].concluidas, p.epicos[0].total], [1, 2]);
  assert.equal(p.produto.pasta, "ponto");
  assert.equal(p.whiz.execucoesDisponiveis, false);
});

test("'Aguardando você': próximo passo primeiro, depois gates da fundação, stories e avisos", () => {
  const p = montarPainel(status({
    artifacts: { ...ARTEFATOS_OK, deploy: { pendingPr: PR(31) }, designSystem: { pendingPr: PR(30) } },
    stories: [
      story(4, "in-review", { pr: PR(27), acceptanceTests: true, review: { bloqueia: false } }),
      story(6, "spec-review", { pr: PR(29) }),
      story(8, "in-review", { pr: PR(32), acceptanceTests: true, review: { bloqueia: true } }),
      story(9, "backlog"),
    ],
    next: { action: "merge", command: "/fsf:deploy", pr: PR(31), reason: "Revisar e mergear o PR #31 do /fsf:deploy" },
    avisos: ["Neon perto do limite"],
  }));
  assert.deepEqual(p.aguardando.map((a) => a.tipo), ["Próximo passo", "Gate", "Gate", "Gate", "Bloqueado", "Aviso"]);
  assert.deepEqual(p.aguardando.map((a) => a.story), [null, null, 4, 6, 8, null]);
  assert.equal(p.aguardando[0].comando, null, "merge: nada para rodar");
  assert.equal(p.aguardando[0].url, PR(31).url);
  assert.equal(p.aguardando[1].onde, "Fundação · Design system");
  assert.ok(!p.aguardando.some((a) => a.onde === "Fundação · Deploy"), "o deploy já é o próximo passo");
});

test("'Aguardando você' não repete a story que é o próximo passo, e o Mr. Whiz rodando não entra", () => {
  const p = montarPainel(status({
    whiz: true,
    stories: [story(6, "spec-review", { pr: PR(29) }), story(5, "ready-for-dev")],
    next: { action: "merge", command: "/fsf:spec 6", story: 6, pr: PR(29), reason: "Revisar e mergear o PR #29 da spec" },
  }));
  assert.deepEqual(p.aguardando.map((a) => [a.tipo, a.story]), [["Próximo passo", 6]]);
  const espera = montarPainel(status({ whiz: true, stories: [story(5, "ready-for-dev")], next: { action: "wait", command: "/fsf:dev 5", story: 5, reason: "O Mr. Whiz roda" } }));
  assert.deepEqual(espera.aguardando, []);
});

// --- Servidor ---

function pedir(porta, { caminho = "/", metodo = "GET", cabecalhos = {} } = {}) {
  return new Promise((ok, falha) => {
    const req = request({ host: "127.0.0.1", port: porta, path: caminho, method: metodo, headers: { host: `127.0.0.1:${porta}`, ...cabecalhos } }, (res) => {
      let corpo = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (corpo += d));
      res.on("end", () => ok({ codigo: res.statusCode, cabecalhos: res.headers, corpo }));
    });
    req.on("error", falha);
    req.end();
  });
}

async function comServidor(carregar, fn) {
  const server = criarServidor({ carregar });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    await fn(server.address().port);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
}

test("servidor: serve a página com CSP e o modelo em JSON, com cache e ?atualizar", async () => {
  let chamadas = 0;
  await comServidor(() => ({ versao: 1, chamada: ++chamadas }), async (porta) => {
    const pagina = await pedir(porta);
    assert.equal(pagina.codigo, 200);
    assert.match(pagina.cabecalhos["content-type"], /text\/html/);
    assert.match(pagina.cabecalhos["content-security-policy"], /default-src 'none'; script-src 'self'/);
    assert.equal(pagina.cabecalhos["x-content-type-options"], "nosniff");
    assert.equal(pagina.cabecalhos["cache-control"], "no-store");
    for (const caminho of Object.keys(ESTATICOS)) assert.equal((await pedir(porta, { caminho })).codigo, 200, caminho);

    const a = JSON.parse((await pedir(porta, { caminho: "/api/painel" })).corpo);
    const b = JSON.parse((await pedir(porta, { caminho: "/api/painel" })).corpo);
    const c = JSON.parse((await pedir(porta, { caminho: "/api/painel?atualizar=1" })).corpo);
    assert.deepEqual([a.painel.chamada, b.painel.chamada, c.painel.chamada], [1, 1, 2]);
  });
});

test("servidor: recusa outro Host (DNS rebinding), outra origem, outro site, escrita e caminho desconhecido", async () => {
  await comServidor(() => ({}), async (porta) => {
    assert.equal((await pedir(porta, { cabecalhos: { host: "evil.example:80" } })).codigo, 403);
    assert.equal((await pedir(porta, { cabecalhos: { host: `evil.example:${porta}` } })).codigo, 403);
    assert.equal((await pedir(porta, { caminho: "/api/painel", cabecalhos: { origin: "https://evil.example" } })).codigo, 403);
    assert.equal((await pedir(porta, { caminho: "/api/painel", cabecalhos: { "sec-fetch-site": "cross-site" } })).codigo, 403);
    assert.equal((await pedir(porta, { caminho: "/api/painel", cabecalhos: { origin: `http://127.0.0.1:${porta}` } })).codigo, 200);
    assert.equal((await pedir(porta, { cabecalhos: { host: `localhost:${porta}` } })).codigo, 200);
    assert.equal((await pedir(porta, { caminho: "/api/painel", metodo: "POST" })).codigo, 405);
    assert.equal((await pedir(porta, { caminho: "/../package.json" })).codigo, 404);
    assert.equal((await pedir(porta, { caminho: "/painel.mjs" })).codigo, 404);
  });
});

test("servidor: falha da coleta vira 502 com o erro, sem derrubar o servidor", async () => {
  await comServidor(() => {
    throw new Error("status.mjs falhou: sem git");
  }, async (porta) => {
    const r = await pedir(porta, { caminho: "/api/painel" });
    assert.equal(r.codigo, 502);
    assert.deepEqual(JSON.parse(r.corpo), { ok: false, erro: "status.mjs falhou: sem git" });
    assert.equal((await pedir(porta, { caminho: "/api/saude" })).codigo, 200);
  });
});

test("a interface só escreve texto: títulos de issue não viram HTML e só links https abrem", () => {
  const js = readFileSync(join(PASTA_ESTATICA, "app.js"), "utf8");
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.match(js, /u\.protocol === "https:"/);
  const html = readFileSync(join(PASTA_ESTATICA, "index.html"), "utf8");
  assert.doesNotMatch(html, /<script>|\sstyle=|\son[a-z]+=/, "a CSP só permite script e estilo dos arquivos");
});

// --- CLI ---

test("CLI json: o modelo do painel de um produto com a fixture do gh", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-painel-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  writeFileSync(join(dir, "README.md"), "# produto\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  const gh = join(dir, "..", `${dir.split(/[\\/]/).pop()}-gh.json`);
  writeFileSync(gh, JSON.stringify({
    issues: [
      { number: 1, title: "[C1] Registro de tempo", state: "OPEN", labels: [{ name: "type:epic" }], body: "" },
      { number: 2, title: "Iniciar o timer", state: "OPEN", labels: [{ name: "type:story" }], body: "**Épico:** #1" },
    ],
    prs: [],
  }));
  const runs = join(dir, "..", `${dir.split(/[\\/]/).pop()}-runs.json`);
  writeFileSync(runs, "[]");
  const out = execFileSync(process.execPath, [fileURLToPath(new URL("./painel.mjs", import.meta.url)), "json", dir], {
    env: { ...process.env, FSF_GH_FIXTURE: gh, FSF_RUNS_FIXTURE: runs, FSF_DIARIO: "0" },
    encoding: "utf8",
  });
  const p = JSON.parse(out);
  assert.equal(p.versao, 2);
  assert.equal(p.produto.github, "ok");
  assert.deepEqual(p.epicos.map((e) => [e.cap, e.stories.map((s) => s.numero)]), [["C1", [2]]]);
  assert.equal(p.proximo.command, "/fsf:discovery");
});
