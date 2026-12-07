// Links do preview da Vercel no PR de protótipo: extração das rotas da seção Design da spec, montagem das URLs,
// endereço do preview (comentário da Vercel, evento, alias de reserva), o job do workflow fsf-preview e a seção no
// corpo do PR aberto pelo gate. Caso real: alexandredavi/lida#39, protótipo da #12 (aceitar convite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MARCADOR, extrairRotas, normalizarRota, montarUrl, aliasDoBranch, projetoDoPainel, urlDoComentarioVercel,
  alvoDoEvento, storiesDoPrototipo, secaoPreview, nomeDoProduto, rodar, celulas,
} from "../templates/app/fsf/preview-links.mjs";
import { previewDoGate, buildBody } from "./gate.mjs";
import { ensure } from "./ensure.mjs";

const BASE = "https://lida-git-design-12-aceitar-convite-alexandredavi.vercel.app";

// Seção Design da spec da #12, como está no lida (textos do "Como" encurtados).
const SPEC_12 = `---
status: design
---
# #12 Aceitar convite

## Produto

- AC-12.1 …

## Design

### Rotas
- \`/convite/[token]\`: a página que o link do e-mail abre.
- \`src/proxy.ts\`: \`convite/\` entrou nas exceções do matcher.

### Como ver cada critério
| AC | Onde | Como |
|---|---|---|
| AC-12.1 | \`/convite/qualquer-token\` → \`/time?estado=aceito\` | Digite a mesma senha nos dois campos. No preview, o \`/time\` exige sessão. |
| AC-12.2 | \`/convite/qualquer-token?estado=expirado\` e \`?estado=usado\` | Aparece "Este convite não vale mais". |
| AC-12.3 | \`/convite/qualquer-token\` | Digite uma senha com menos de 8 caracteres. |

### Estados
| Estado | URL |
|---|---|
| Padrão (convite válido) | \`/convite/k7Qm2Rv9\` |
| Convite expirado | \`/convite/k7Qm2Rv9?estado=expirado\` |
| Convite já usado | \`/convite/k7Qm2Rv9?estado=usado\` |
| Carregando | \`/convite/k7Qm2Rv9?estado=carregando\` (o servidor conferindo o link) |
| Erro | \`/convite/k7Qm2Rv9?estado=erro\` |
| Vazio | Não se aplica: a página mostra um convite ou diz que ele não vale. |
| Depois do aceite | \`/time?estado=aceito\` (simulação, exige estar logado) |

### Componentes do DS
\`Button\`, \`Input\`, \`Alert\`.

## Técnica

| Estado | URL |
|---|---|
| Fora da Design | \`/nao-entra\` |
`;

const ROTAS_12 = {
  criterios: [
    { rotulo: "AC-12.1", rotas: ["/convite/qualquer-token", "/time?estado=aceito"] },
    { rotulo: "AC-12.2", rotas: ["/convite/qualquer-token?estado=expirado", "/convite/qualquer-token?estado=usado"] },
    { rotulo: "AC-12.3", rotas: ["/convite/qualquer-token"] },
  ],
  estados: [
    { rotulo: "Padrão (convite válido)", rotas: ["/convite/k7Qm2Rv9"] },
    { rotulo: "Convite expirado", rotas: ["/convite/k7Qm2Rv9?estado=expirado"] },
    { rotulo: "Convite já usado", rotas: ["/convite/k7Qm2Rv9?estado=usado"] },
    { rotulo: "Carregando", rotas: ["/convite/k7Qm2Rv9?estado=carregando"] },
    { rotulo: "Erro", rotas: ["/convite/k7Qm2Rv9?estado=erro"] },
    { rotulo: "Depois do aceite", rotas: ["/time?estado=aceito"] },
  ],
};

// Comentário do vercel[bot] no PR, no formato real: metadado [vc] em base64 + tabela com o link "Preview".
function comentarioVercel({ previewUrl = "lida-git-design-12-aceitar-convite-alexandredavi.vercel.app", nome = "lida", login = "vercel[bot]" } = {}) {
  const meta = Buffer.from(JSON.stringify({ isMonorepo: true, type: "github", projects: [{ name: nome, inspectorUrl: "https://vercel.com/alexandredavi/lida/8wjP", previewUrl, nextCommitStatus: "DEPLOYED" }] })).toString("base64");
  return {
    user: { login, type: "Bot" },
    body: `[vc]: #EkeqmuSh9MRhboEskzVWcGAVgySBrF7pYD5Eva34q6o=:${meta}\nThe latest updates on your projects.\n\n| Project | Deployment | Actions | Updated |\n| :--- | :----- | :------ | :------ |\n| [${nome}](https://vercel.com/alexandredavi/${nome}) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/alexandredavi/lida/8wjP) | [Preview](https://${previewUrl}) | Dec 5, 2026 |\n`,
  };
}

test("extrai as rotas das tabelas Como ver cada critério e Estados da seção Design (caso da #12)", () => {
  assert.deepEqual(extrairRotas(SPEC_12), ROTAS_12);
});

test("extração: coluna Onde/URL manda; sem ela, todas as colunas depois da primeira; rota sem / inicial e ?estado= relativo", () => {
  const spec = `## Design

### Como ver cada critério
| AC | Como |
|---|---|
| AC-1.1 | Abra \`inicio?estado=vazio\` e depois \`?estado=erro\`; o botão \`Button\` não é rota |
| AC-1.2 | Em \`registros/novo\`, veja \`src/app/registros/page.tsx\` |
| **AC-1.3** | \`/a\\|b\` não quebra a tabela; \`/time\` |

### Estados
| Estado | URL |
|---|---|
| Vazio | \`time?estado=vazio\` |
`;
  assert.deepEqual(extrairRotas(spec), {
    criterios: [
      { rotulo: "AC-1.1", rotas: ["/inicio?estado=vazio", "/inicio?estado=erro"] },
      { rotulo: "AC-1.2", rotas: ["/registros/novo"] },
      { rotulo: "AC-1.3", rotas: ["/time"] },
    ],
    estados: [{ rotulo: "Vazio", rotas: ["/time?estado=vazio"] }],
  });
});

test("extração: spec sem seção Design, sem as tabelas ou com títulos sem acento", () => {
  assert.deepEqual(extrairRotas("# Spec\n\n## Produto\n"), { criterios: [], estados: [] });
  assert.deepEqual(extrairRotas("## Design\n\n### Rotas\n- `/x`\n"), { criterios: [], estados: [] });
  const semAcento = "## Design\n\n### Como ver cada criterio\n| AC | Onde |\n|---|---|\n| AC-2.1 | `/x` |\n";
  assert.deepEqual(extrairRotas(semAcento).criterios, [{ rotulo: "AC-2.1", rotas: ["/x"] }]);
  assert.deepEqual(extrairRotas(SPEC_12.replace(/\n/g, "\r\n")), ROTAS_12, "spec com CRLF (Windows)");
});

test("células: | dentro de crases e \\| escapado não partem a célula", () => {
  assert.deepEqual(celulas("| a | `x|y` | c \\| d |"), ["a", "`x|y`", "c | d"]);
});

test("normalizarRota: barra inicial, ?estado=, relativo à rota anterior e o que não é rota", () => {
  assert.equal(normalizarRota("/convite/k7Qm2Rv9?estado=expirado"), "/convite/k7Qm2Rv9?estado=expirado");
  assert.equal(normalizarRota("convite/k7Qm2Rv9"), "/convite/k7Qm2Rv9");
  assert.equal(normalizarRota("convite/k7Qm2Rv9?estado=expirado"), "/convite/k7Qm2Rv9?estado=expirado");
  assert.equal(normalizarRota("time?estado=vazio"), "/time?estado=vazio");
  assert.equal(normalizarRota("?estado=usado", "/convite/x?estado=expirado"), "/convite/x?estado=usado");
  assert.equal(normalizarRota("?estado=usado"), null, "query solta sem rota antes");
  assert.equal(normalizarRota("/"), "/");
  assert.equal(normalizarRota("/convite/[token]"), "/convite/[token]");
  for (const nao of ["Button", "secondary", "src/proxy.ts", "src/lib/mocks/convite.ts", "docs/specs/12-x.md", "/api/x.json",
    "estado === \"aceito\"", "//evil.example.com/x", "https://evil.example.com/x", "localhost:3000/x", "inicio", "", null]) {
    assert.equal(normalizarRota(nao), null, String(nao));
  }
});

test("montarUrl: base com ou sem esquema, rota sem / inicial, ?estado= preservado e nunca outro host", () => {
  assert.equal(montarUrl(BASE, "/convite/k7Qm2Rv9?estado=expirado"), `${BASE}/convite/k7Qm2Rv9?estado=expirado`);
  assert.equal(montarUrl("lida-git-design-12-aceitar-convite-alexandredavi.vercel.app", "convite/k7Qm2Rv9"), `${BASE}/convite/k7Qm2Rv9`);
  assert.equal(montarUrl(`${BASE}/`, "time?estado=aceito"), `${BASE}/time?estado=aceito`);
  assert.equal(montarUrl(BASE, "//evil.example.com/x"), null);
  assert.equal(montarUrl(BASE, "https://evil.example.com"), null);
  assert.equal(montarUrl("http://lida.vercel.app", "/x"), null, "só https");
  assert.equal(montarUrl("", "/x"), null);
});

test("alias do branch (reserva): só o caso sem ambiguidade na regra da Vercel", () => {
  assert.equal(aliasDoBranch({ projeto: "lida", escopo: "alexandredavi", branch: "design/12-aceitar-convite" }), BASE);
  assert.equal(aliasDoBranch({ projeto: "lida", escopo: "alexandredavi", branch: "design/12-Aceitar" }), null, "maiúscula");
  assert.equal(aliasDoBranch({ projeto: "lida", escopo: "alexandredavi", branch: "feat/12_x" }), null, "sublinhado");
  assert.equal(aliasDoBranch({ projeto: "lida", escopo: "alexandredavi", branch: "design//12" }), null);
  const longo = "design/12-aceitar-convite-com-um-nome-bem-comprido";
  assert.ok(`lida-git-${longo.replace("/", "-")}-alexandredavi`.length > 63);
  assert.equal(aliasDoBranch({ projeto: "lida", escopo: "alexandredavi", branch: longo }), null, "label acima de 63: a Vercel encurta sem regra documentada");
  assert.equal(aliasDoBranch({ projeto: "lida", branch: "design/1-x" }), null);
});

test("escopo e projeto da Vercel pelo link do painel (target_url do status)", () => {
  assert.deepEqual(projetoDoPainel("https://vercel.com/alexandredavi/lida/8wjPeCB6qyab6YsbkWBNbCL9uU7d"), { escopo: "alexandredavi", projeto: "lida" });
  assert.equal(projetoDoPainel("https://example.com/a/b/c"), null);
  assert.equal(projetoDoPainel(null), null);
});

test("URL do preview no comentário do vercel[bot]: metadado, link, outro projeto e comentário de gente", () => {
  assert.equal(urlDoComentarioVercel([{ user: { login: "alguem" }, body: "oi" }, comentarioVercel()], "lida"), BASE);
  assert.equal(urlDoComentarioVercel([comentarioVercel()]), BASE, "sem projeto: um só no metadado");
  // Metadado ilegível: cai no link "Preview" da tabela.
  const semMeta = comentarioVercel();
  semMeta.body = semMeta.body.replace(/^\[vc\]: .*$/m, "[vc]: #x:@@@");
  assert.equal(urlDoComentarioVercel([semMeta], "lida"), BASE);
  // Ninguém além do app da Vercel define o endereço.
  assert.equal(urlDoComentarioVercel([comentarioVercel({ login: "vercel" }), comentarioVercel({ login: "fulano" })], "lida"), null);
  assert.equal(urlDoComentarioVercel([], "lida"), null);
  assert.equal(urlDoComentarioVercel(null, "lida"), null);
});

test("evento: status Vercel pronto e deployment_status de Preview pronto; o resto não", () => {
  const status = { state: "success", context: "Vercel", sha: "58f0eb5", target_url: "https://vercel.com/alexandredavi/lida/8wjP" };
  assert.deepEqual(alvoDoEvento("status", status), { sha: "58f0eb5", painel: "https://vercel.com/alexandredavi/lida/8wjP" });
  assert.ok(alvoDoEvento("status", { ...status, context: "Vercel – lida" }));
  assert.equal(alvoDoEvento("status", { ...status, state: "pending" }), null);
  assert.equal(alvoDoEvento("status", { ...status, context: "Vercel Preview Comments" }), null);
  assert.equal(alvoDoEvento("status", { ...status, context: "ci/outro" }), null);
  const dep = { deployment: { sha: "abc", environment: "Preview" }, deployment_status: { state: "success", environment_url: "https://lida-abc123-alexandredavi.vercel.app" } };
  assert.deepEqual(alvoDoEvento("deployment_status", dep), { sha: "abc", base: "https://lida-abc123-alexandredavi.vercel.app", painel: null });
  assert.equal(alvoDoEvento("deployment_status", { ...dep, deployment: { sha: "abc", environment: "Production" } }), null);
  assert.equal(alvoDoEvento("pull_request", {}), null);
});

test("stories do PR de protótipo pelo marcador do gate", () => {
  assert.deepEqual(storiesDoPrototipo("x\n<!-- fsf:gate stage=prototipo stories=12,13 -->\n"), [12, 13]);
  assert.equal(storiesDoPrototipo("<!-- fsf:gate stage=spec stories=12 -->"), null);
  assert.equal(storiesDoPrototipo(null), null);
});

test("comentário da #12: um link por rota e estado, aviso de acesso da Vercel e do modo protótipo no Lida", () => {
  const md = secaoPreview({ base: BASE, origem: "deploy", sha: "58f0eb52633d55946a493f9831b032258fcf4263", specs: [{ caminho: "docs/specs/12-aceitar-convite.md", ...ROTAS_12 }], produto: "Lida", comentario: true });
  assert.ok(md.startsWith(MARCADOR));
  assert.match(md, /Preview da Vercel do commit `58f0eb5`: https:\/\/lida-git-design-12-aceitar-convite-alexandredavi\.vercel\.app/);
  assert.ok(md.includes(`- AC-12.2: [\`/convite/qualquer-token?estado=expirado\`](${BASE}/convite/qualquer-token?estado=expirado) · [\`/convite/qualquer-token?estado=usado\`](${BASE}/convite/qualquer-token?estado=usado)`));
  assert.ok(md.includes(`- Convite expirado: [\`/convite/k7Qm2Rv9?estado=expirado\`](${BASE}/convite/k7Qm2Rv9?estado=expirado)`));
  assert.equal([...md.matchAll(/\]\(https:\/\//g)].length, 11, "5 links dos critérios + 6 dos estados (a base, sem colchetes, não conta)");
  assert.match(md, /proteção da Vercel/);
  assert.match(md, /conta da Vercel/);
  assert.match(md, /No Lida, ninguém precisa entrar/);
  assert.match(md, /sem `\?estado=` pede o login no Lida/);
});

// Lida #44: o aviso mandava entrar no app para ver as telas internas, e o preview usa o banco de produção.
// Com o modo protótipo do produto, os links com ?estado= abrem sem login, e a produção nunca entra no modo.
test("aviso de acesso: os links com ?estado= abrem sem login no produto; sem ?estado= e em produção, o login vale", () => {
  const md = secaoPreview({ base: BASE, origem: "deploy", specs: [{ caminho: "docs/specs/13-x.md", criterios: [{ rotulo: "AC-13.1", rotas: ["/time?estado=padrao"] }], estados: [] }], produto: "Lida" });
  const acesso = md.split("\n").find((l) => l.startsWith("> **Acesso.**")) ?? "";
  assert.match(acesso, /os links com `\?estado=` abrem a simulação do protótipo sem login/);
  assert.match(acesso, /só dados mock \(nada é gravado\)/);
  assert.match(acesso, /em produção o modo protótipo não existe/);
  assert.doesNotMatch(acesso, /também pedem login|entre (antes|como)/, "nada de mandar a pessoa revisora entrar no app");
});

test("seção sem endereço: rotas sem link e onde achar o preview; rota dinâmica nunca vira link; spec sem rotas é dita", () => {
  const md = secaoPreview({ specs: [{ caminho: "docs/specs/12-x.md", criterios: [{ rotulo: "AC-12.1", rotas: ["/convite/[token]", "/x"] }], estados: [] }] });
  assert.doesNotMatch(md, /\]\(https/);
  assert.match(md, /`\/convite\/\[token\]` \(troque o segmento entre colchetes por um valor\)/);
  assert.match(md, /workflow `fsf-preview`/);
  assert.match(md, /login no app/);
  const comBase = secaoPreview({ base: BASE, origem: "deploy", specs: [{ caminho: "a", criterios: [{ rotulo: "AC", rotas: ["/convite/[token]"] }], estados: [] }] });
  assert.doesNotMatch(comBase, /\]\(https/);
  assert.match(secaoPreview({ base: BASE, origem: "deploy", specs: [{ caminho: "docs/specs/9-x.md", criterios: [], estados: [] }] }), /não lista rotas entre crases/);
  assert.match(secaoPreview({ base: BASE, origem: "previsto", specs: [] }), /Endereço previsto/);
});

test("nome do produto pelo package.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-preview-nome-"));
  assert.equal(nomeDoProduto(dir), null);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "lida" }));
  assert.equal(nomeDoProduto(dir), "Lida");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@org/meu-app" }));
  assert.equal(nomeDoProduto(dir), "Meu app");
});

// gh falso para o job: responde a API a partir de um mapa e registra as escritas.
function ghFalso(rotas) {
  const escritas = [];
  const gh = (args, input) => {
    if (args.includes("--method")) { escritas.push({ metodo: args[args.indexOf("--method") + 1], caminho: args[3], corpo: JSON.parse(input).body }); return "{}"; }
    const caminho = args.find((a, i) => i > 0 && !a.startsWith("-") && args[i - 1] !== "-H");
    if (!(caminho in rotas)) throw new Error(`HTTP 404: ${caminho}`);
    const r = rotas[caminho];
    return typeof r === "string" ? r : JSON.stringify(r);
  };
  return { gh, escritas };
}

function eventoNoDisco(evento) {
  const dir = mkdtempSync(join(tmpdir(), "fsf-preview-evento-"));
  writeFileSync(join(dir, "evento.json"), JSON.stringify(evento));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "lida" }));
  return { dir, env: { GITHUB_EVENT_PATH: join(dir, "evento.json"), GITHUB_EVENT_NAME: "status", GITHUB_REPOSITORY: "alexandredavi/lida" } };
}

const SHA = "58f0eb52633d55946a493f9831b032258fcf4263";
const PR_39 = { number: 39, state: "open", body: "## Gate: prototipo\n\n<!-- fsf:gate stage=prototipo stories=12 -->\n", head: { sha: SHA, ref: "design/12-aceitar-convite", repo: { full_name: "alexandredavi/lida" } } };
const STATUS = { state: "success", context: "Vercel", sha: SHA, target_url: "https://vercel.com/alexandredavi/lida/8wjPeCB6qyab6YsbkWBNbCL9uU7d" };
const rotasDoRepo = (comentarios, pr = PR_39) => ({
  [`repos/alexandredavi/lida/commits/${SHA}/pulls`]: [pr],
  [`repos/alexandredavi/lida/contents/docs/specs?ref=${SHA}`]: [{ name: "11-convidar.md" }, { name: "12-aceitar-convite.md" }, { name: "120-outra.md" }],
  [`repos/alexandredavi/lida/contents/docs/specs/12-aceitar-convite.md?ref=${SHA}`]: SPEC_12,
  "repos/alexandredavi/lida/issues/39/comments?per_page=100": comentarios,
});

test("job: deploy pronto → comenta no PR de protótipo os links na URL do comentário da Vercel", () => {
  const { dir, env } = eventoNoDisco(STATUS);
  const { gh, escritas } = ghFalso(rotasDoRepo([comentarioVercel()]));
  const r = rodar(env, dir, gh);
  assert.deepEqual(r.feito, [{ pr: 39, acao: "criado", base: BASE, origem: "deploy" }]);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0].metodo, "POST");
  assert.equal(escritas[0].caminho, "repos/alexandredavi/lida/issues/39/comments");
  assert.ok(escritas[0].corpo.includes(`(${BASE}/convite/k7Qm2Rv9?estado=expirado)`));
  assert.match(escritas[0].corpo, /login no Lida/);
});

test("job: push novo atualiza o mesmo comentário; corpo igual não escreve", () => {
  const { dir, env } = eventoNoDisco(STATUS);
  const antigo = { id: 777, user: { login: "github-actions[bot]" }, body: `${MARCADOR}\n\nversão velha` };
  const a = ghFalso(rotasDoRepo([comentarioVercel(), antigo]));
  assert.equal(rodar(env, dir, a.gh).feito[0].acao, "atualizado");
  assert.equal(a.escritas[0].metodo, "PATCH");
  assert.equal(a.escritas[0].caminho, "repos/alexandredavi/lida/issues/comments/777");
  const igual = { ...antigo, body: a.escritas[0].corpo };
  const b = ghFalso(rotasDoRepo([comentarioVercel(), igual]));
  assert.equal(rodar(env, dir, b.gh).feito[0].acao, "igual");
  assert.equal(b.escritas.length, 0);
});

test("job: sem o comentário da Vercel, usa o alias do branch (escopo e projeto do target_url)", () => {
  const { dir, env } = eventoNoDisco(STATUS);
  const { gh, escritas } = ghFalso(rotasDoRepo([]));
  assert.equal(rodar(env, dir, gh).feito[0].origem, "calculado");
  assert.ok(escritas[0].corpo.includes(`(${BASE}/time?estado=aceito)`));
});

test("job: não mexe em PR que não é de protótipo, em deploy de commit antigo, em PR de fork nem em status pendente", () => {
  const casos = [
    { ...PR_39, body: "<!-- fsf:gate stage=spec stories=12 -->" },
    { ...PR_39, head: { ...PR_39.head, sha: "outro" } },
    { ...PR_39, head: { ...PR_39.head, repo: { full_name: "fork/lida" } } },
    { ...PR_39, state: "closed" },
  ];
  for (const pr of casos) {
    const { dir, env } = eventoNoDisco(STATUS);
    const { gh, escritas } = ghFalso(rotasDoRepo([comentarioVercel()], pr));
    assert.deepEqual(rodar(env, dir, gh).feito, []);
    assert.equal(escritas.length, 0);
  }
  const { dir, env } = eventoNoDisco({ ...STATUS, state: "pending" });
  assert.deepEqual(rodar(env, dir, ghFalso({}).gh).feito, []);
});

test("gate de protótipo: corpo com Ver no preview, endereço previsto pelo deploy da main e as rotas da spec", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-preview-gate-"));
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, "docs/specs/12-aceitar-convite.md"), SPEC_12);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "lida" }));
  const opts = { stage: "prototipo", branch: "design/12-aceitar-convite", paths: ["src", "docs/specs/12-aceitar-convite.md", "package.json"], baseBranch: "main" };
  const vistos = [];
  const preview = previewDoGate(dir, { ...opts, painelDaMain: (ref) => { vistos.push(ref); return STATUS.target_url; } });
  assert.deepEqual(vistos, ["main"]);
  assert.match(preview, /Endereço previsto do preview deste branch: https:\/\/lida-git-design-12-aceitar-convite-alexandredavi\.vercel\.app/);
  assert.ok(preview.includes(`(${BASE}/convite/k7Qm2Rv9?estado=usado)`));
  const body = buildBody({ cwd: dir, stage: "prototipo", stories: [12], summary: "Rota /convite", preview });
  assert.ok(body.indexOf("### Ver no preview") > body.indexOf("### Resumo"));
  assert.ok(body.indexOf("### Ver no preview") < body.indexOf("### Checklist do revisor"));
  assert.ok(body.trimEnd().endsWith("<!-- fsf:gate stage=prototipo stories=12 -->"));

  // Sem deploy da main (ou gh fora do ar): as rotas vão sem link e o comentário do fsf-preview traz os links.
  const semVercel = previewDoGate(dir, { ...opts, painelDaMain: () => null });
  assert.doesNotMatch(semVercel, /\]\(https/);
  assert.match(semVercel, /`\/convite\/k7Qm2Rv9\?estado=expirado`/);
  assert.equal(previewDoGate(dir, { ...opts, painelDaMain: () => { throw new Error("gh"); } }).includes("fsf-preview"), true);
  assert.equal(previewDoGate(dir, { ...opts, stage: "spec" }), null);
});

test("ensure preview: instala o workflow e o script, é idempotente e avisa script antigo", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsf-preview-ensure-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "lida", scripts: {} }));
  const r = ensure("preview", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.paths, [".github/workflows/fsf-preview.yml", "scripts/fsf/preview-links.mjs"]);
  assert.deepEqual(r.notes, []);
  assert.deepEqual(ensure("preview", { cwd: dir, "skip-install": true }).changed, []);
  const script = join(dir, "scripts/fsf/preview-links.mjs");
  writeFileSync(script, readFileSync(script, "utf8").replace("(v2)", "(v1)"));
  assert.match(ensure("preview", { cwd: dir, "skip-install": true }).notes.join("\n"), /preview-links\.mjs do produto é a v1; este plugin traz a v2/);
  assert.ok(existsSync(join(dir, ".github/workflows/fsf-preview.yml")));
});

test("workflow fsf-preview: só ler o repo e comentar no PR, roda o script da branch padrão, status e deployment_status", () => {
  const yml = readFileSync(new URL("../templates/app/workflows/fsf-preview.yml", import.meta.url), "utf8");
  const perms = /^permissions:\n((?: {2}.+\n)+)/m.exec(yml)?.[1].trim().split("\n").map((l) => l.trim()).sort();
  assert.deepEqual(perms, ["contents: read", "pull-requests: write"]);
  assert.doesNotMatch(yml.replace(/^permissions:[\s\S]*?\n\n/m, ""), /permissions:/, "nenhum job pede mais permissões");
  assert.match(yml, /^on:\n {2}status:\n {2}deployment_status:\n/m);
  assert.match(yml, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.match(yml, /persist-credentials: false/);
  assert.match(yml, /github\.event\.state == 'success' && startsWith\(github\.event\.context, 'Vercel'\)/);
  assert.match(yml, /node scripts\/fsf\/preview-links\.mjs/);
  assert.doesNotMatch(yml, /pull_request_target|github\.event\.pull_request\.head/);
});
