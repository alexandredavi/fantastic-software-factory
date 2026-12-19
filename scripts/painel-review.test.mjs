// Testes dos achados do review da fábrica no painel: a tabela de achados, o veredito, as rodadas de correção (commits
// e o comentário da rodada) e a célula do Review na linha de produção. Rodar: node --test scripts/
import { test } from "node:test";
import assert from "node:assert/strict";
import { achadosDaTabela, reprovadosDoParecer, resumoDosAchados, reviewDaFabrica, vereditoDoTexto } from "./painel-review.mjs";
import { montarPainel } from "./painel.mjs";

const HEAD = "133ad46f00d1e2b3c4d5e6f708192a3b4c5d6e7f";
const ANTIGO = "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432";

const review = (sha, bloqueia, achados, extra = "") =>
  [
    "## Review da fábrica — #19 Reajustar valor a partir de uma data",
    "",
    "### Achados",
    "",
    "| # | Gravidade | Onde | Problema | Cenário que falha | Correção sugerida |",
    "|---|---|---|---|---|---|",
    ...achados,
    "",
    "### Conferido e ok",
    "Lint, tipos e unidade.",
    "",
    "### Veredito",
    `Bloqueia o merge: ${bloqueia ? "sim — o check Vercel está vermelho" : "não — nada segura o merge"}`,
    extra,
    "",
    `<!-- fsf:review sha=${sha.slice(0, 7)} bloqueia=${bloqueia ? "sim" : "nao"} -->`,
  ].join("\n");

const R1 = review(ANTIGO, true, [
  "| 1 | **Bloqueia** | `src/valor.ts:40` | Reajuste aplica no dia errado | data = hoje → valor antigo | usar >= |",
  "| 2 | Importante | src/lista.tsx:12 | Lista sem estado vazio \\| sem aviso | nenhum valor → tela branca | EstadoVazio |",
  "| 3 | Menor | docs/specs/19.md | Nomes antigos | — | atualizar |",
]);
const R2 = review(HEAD, true, ["| 1 | Bloqueia | check Vercel | Deploy do preview falha | migração → CREATE TABLE falha | resetar branch do Neon |", "| 2 | Menor | docs/specs/19.md | Nomes antigos na spec | — | atualizar |"]);

const PR = {
  number: 68,
  url: "https://github.com/acme/lida/pull/68",
  headRefOid: HEAD,
  reviews: [
    { author: { login: "alexandredavi" }, body: R2, submittedAt: "2026-12-19T13:24:00Z", state: "COMMENTED" },
    { author: { login: "alexandredavi" }, body: "Ficou bom, só um detalhe.", submittedAt: "2026-12-19T09:00:00Z", state: "COMMENTED" },
    { author: { login: "alexandredavi" }, body: R1, submittedAt: "2026-12-18T23:46:00Z", state: "COMMENTED" },
  ],
  comments: [
    { author: { login: "fsf-whiz" }, body: "<!-- fsf:achados rodada=1 -->\n## Achados corrigidos\n\n- #1: reajuste vale a partir do dia (>=).\n- #2: lista com EstadoVazio.", createdAt: "2026-12-19T00:10:00Z", url: "https://github.com/acme/lida/pull/68#issuecomment-1" },
    { author: { login: "alexandredavi" }, body: "/whiz troca o texto do botão", createdAt: "2026-12-19T08:00:00Z" },
  ],
  commits: [
    { oid: ANTIGO, messageHeadline: "feat(#19): reajuste", committedDate: "2026-12-18T23:30:00Z", authors: [{ email: "fsf-whiz@users.noreply.github.com" }] },
    { oid: "aaaaaaa1111", messageHeadline: "fix(#19): reajuste a partir do dia (achado 1)", committedDate: "2026-12-19T00:05:00Z", authors: [{ email: "fsf-whiz@users.noreply.github.com" }] },
    { oid: "bbbbbbb2222", messageHeadline: "fix(#19): estado vazio na lista (achado 2)", committedDate: "2026-12-19T00:06:00Z", authors: [{ email: "FSF-Whiz@users.noreply.github.com" }] },
    { oid: HEAD, messageHeadline: "merge main", committedDate: "2026-12-19T13:00:00Z", authors: [{ email: "pessoa@exemplo.com" }] },
  ],
};

test("achadosDaTabela: só as linhas com gravidade, sem negrito, com a barra escapada dentro da célula", () => {
  assert.deepEqual(achadosDaTabela(R1), [
    { n: "1", gravidade: "Bloqueia", onde: "src/valor.ts:40", problema: "Reajuste aplica no dia errado" },
    { n: "2", gravidade: "Importante", onde: "src/lista.tsx:12", problema: "Lista sem estado vazio | sem aviso" },
    { n: "3", gravidade: "Menor", onde: "docs/specs/19.md", problema: "Nomes antigos" },
  ]);
  assert.deepEqual(achadosDaTabela("| Checagem | Resultado |\n|---|---|\n| CI | ✅ |"), [], "a tabela de checagens não é de achados");
  assert.deepEqual(achadosDaTabela("| 1 | 🔴 Bloqueia | a.ts | x | y | z |").map((a) => a.gravidade), ["Bloqueia"]);
  assert.deepEqual(achadosDaTabela(undefined), []);
});

test("vereditoDoTexto e resumoDosAchados", () => {
  assert.deepEqual(vereditoDoTexto(R1), { bloqueia: true, motivo: "o check Vercel está vermelho" });
  assert.deepEqual(vereditoDoTexto("Bloqueia o merge: **não** — tudo certo"), { bloqueia: false, motivo: "tudo certo" });
  assert.equal(vereditoDoTexto("sem veredito"), null);
  // O formato do review real do Lida: "sim. <motivo>".
  assert.deepEqual(vereditoDoTexto("Bloqueia o merge: sim. O código e os testes estão ok."), { bloqueia: true, motivo: "O código e os testes estão ok." });
  assert.deepEqual(vereditoDoTexto("Bloqueia o merge: não"), { bloqueia: false, motivo: null });
  assert.equal(resumoDosAchados(achadosDaTabela(R1)), "1 bloqueia · 1 importante · 1 menor");
  assert.equal(resumoDosAchados([{ gravidade: "Menor" }, { gravidade: "Menor" }]), "2 menores");
  assert.equal(resumoDosAchados([]), "");
});

test("reviewDaFabrica: o último review, se é do commit atual, e o que cada rodada corrigiu", () => {
  const r = reviewDaFabrica(PR);
  assert.deepEqual([r.tipo, r.sha, r.atual, r.bloqueia, r.motivo, r.revisoes, r.resumo], ["review", "133ad46", true, true, "o check Vercel está vermelho", 2, "1 bloqueia · 1 menor"]);
  assert.equal(r.achados[0].problema, "Deploy do preview falha");
  assert.equal(r.em, "2026-12-19T13:24:00Z");
  assert.equal(r.url, PR.url);
  // O comentário humano sem marcador não é review da fábrica; os commits antes do primeiro review não são rodada.
  assert.deepEqual(r.rodadas.map((x) => [x.n, x.commits.map((c) => c.oid), x.revisadoEm]), [[1, ["aaaaaaa", "bbbbbbb", "133ad46"], "2026-12-19T13:24:00Z"]]);
  assert.deepEqual(r.rodadas[0].commits.map((c) => c.whiz), [true, true, false], "o e-mail do Mr. Whiz sem diferenciar maiúsculas");
  assert.equal(r.rodadas[0].correcoes.length, 1);
  assert.match(r.rodadas[0].correcoes[0].texto, /^## Achados corrigidos/);
  assert.doesNotMatch(r.rodadas[0].correcoes[0].texto, /fsf:achados/, "o marcador sai do texto");
  assert.equal(r.rodadas[0].correcoes[0].url, PR.comments[0].url);

  // O PR mudou depois do review: o review é de um commit anterior.
  const mudou = reviewDaFabrica({ ...PR, headRefOid: "ccccccc3333", commits: [...PR.commits, { oid: "ccccccc3333", messageHeadline: "fix: preview", committedDate: "2026-12-19T14:00:00Z" }] });
  assert.equal(mudou.atual, false);
  assert.deepEqual(mudou.rodadas.map((x) => [x.n, x.commits.length, x.revisadoEm]), [[1, 3, "2026-12-19T13:24:00Z"], [2, 1, null]]);

  // Comentário da rodada sem marcador, mas com o título: vai para a rodada pelo horário.
  const semMarcador = reviewDaFabrica({ ...PR, comments: [{ body: "## Achados corrigidos\n- tudo", createdAt: "2026-12-19T13:30:00Z" }], headRefOid: HEAD });
  assert.deepEqual(semMarcador.rodadas.map((x) => [x.n, x.correcoes.length, x.commits.length]), [[1, 0, 3], [2, 1, 0]]);

  assert.equal(reviewDaFabrica({ ...PR, reviews: [{ body: "LGTM", submittedAt: "2026-12-19T00:00:00Z" }] }), null, "sem review da fábrica");
  assert.equal(reviewDaFabrica(null), null);
});

test("reviewDaFabrica: o parecer da spec lista os reprovados", () => {
  const parecer = "## Parecer da fábrica — spec da #20\n\n- ✅ ACs cobertos\n- ❌ Regra RN-2 sem teste no plano\n| Modelo | ❌ coluna sem índice |";
  assert.deepEqual(reprovadosDoParecer(parecer), ["❌ Regra RN-2 sem teste no plano", "Modelo ❌ coluna sem índice"]);
  const r = reviewDaFabrica({ number: 70, headRefOid: HEAD, reviews: [{ body: parecer, submittedAt: "2026-12-19T10:00:00Z" }], commits: [{ oid: HEAD, committedDate: "2026-12-19T09:00:00Z" }] });
  assert.deepEqual([r.tipo, r.sha, r.atual, r.bloqueia, r.resumo, r.achados[0].gravidade], ["parecer", null, true, null, "2 reprovados", "Reprovado"]);
});

test("montarPainel: cada story com PR ganha os achados, e a célula do Review diz quantos o review do commit atual apontou", () => {
  const status = {
    nome: "Lida",
    github: "ok",
    epics: [{ number: 1, title: "[C1] Valores", state: "OPEN" }],
    stories: [
      { number: 19, title: "Reajustar valor", epic: 1, stage: "in-review", pr: { number: 68, url: PR.url }, review: { bloqueia: true }, acceptanceTests: true },
      { number: 20, title: "Lançar horas", epic: 1, stage: "in-review", pr: { number: 71, url: "https://github.com/acme/lida/pull/71" }, acceptanceTests: true },
      { number: 21, title: "Sem PR", epic: 1, stage: "backlog" },
    ],
  };
  const prs = [PR, { number: 71, headRefOid: HEAD, reviews: [{ body: review(ANTIGO, false, ["| 1 | Menor | a.ts | x | y | z |"]), submittedAt: "2026-12-19T10:00:00Z" }], commits: [] }];
  const p = montarPainel(status, { disponivel: false, lista: [] }, new Date("2026-12-19T14:00:00Z"), prs);
  const [s19, s20, s21] = p.epicos[0].stories;
  assert.equal(s19.revisao.resumo, "1 bloqueia · 1 menor");
  assert.equal(s19.celulas.find((c) => c.etapa === "Review").nota, "PR #68 · 1 bloqueia · 1 menor");
  assert.equal(s20.revisao.atual, false, "review de outro commit");

  assert.doesNotMatch(String(s20.celulas.find((c) => c.etapa === "Review").nota), /menor/, "achados de um commit antigo não vão para a célula");
  assert.equal(s21.revisao, null);
  // Sem os PRs (sem GitHub), nada muda.
  const sem = montarPainel(status, { disponivel: false, lista: [] }, new Date("2026-12-19T14:00:00Z"));
  assert.equal(sem.epicos[0].stories[0].revisao, null);
  assert.equal(sem.epicos[0].stories[0].celulas.find((c) => c.etapa === "Review").nota, "PR #68");
});
