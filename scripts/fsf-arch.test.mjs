import { test } from "node:test";
import assert from "node:assert/strict";
import { camada, resolver, violacoes } from "../templates/app/eslint-rules/fsf-arch.mjs";
import configs, { semEslintDisable } from "../templates/app/eslint-rules/fsf-arch.mjs";

const v = (arquivo, origem, soTipo = false) => violacoes({ arquivo, origem, soTipo });

// Todos os imports do Pauta (fsf-dryrun, main em a371edf: stories 8, 9 e 10), fora os primitivos do shadcn.
// O código que a fábrica já entregou passa sem mudança: a regra trava o padrão, não reescreve o produto.
const PAUTA = [
  ["src/app/(app)/actions.ts", "./aparelho"], ["src/app/(app)/actions.ts", "@/db"],
  ["src/app/(app)/actions.ts", "@/lib/domain/tarefas"], ["src/app/(app)/actions.ts", "@/lib/types/tarefa", true],
  ["src/app/(app)/actions.ts", "next/cache"], ["src/app/(app)/actions.ts", "next/headers"],
  ["src/app/(app)/error.tsx", "@/components/hoje/aviso-do-aparelho"], ["src/app/(app)/error.tsx", "@/components/ui/alert"],
  ["src/app/(app)/layout.tsx", "@/components/app-shell"],
  ["src/app/(app)/page.tsx", "./aparelho"], ["src/app/(app)/page.tsx", "@/components/hoje/lista-de-hoje"],
  ["src/app/(app)/page.tsx", "@/db"], ["src/app/(app)/page.tsx", "@/lib/domain/dia"], ["src/app/(app)/page.tsx", "@/lib/domain/tarefas"],
  ["src/app/(app)/page.tsx", "next/headers"], ["src/app/(app)/page.tsx", "next/server"], ["src/app/(app)/page.tsx", "react"],
  ["src/app/(app)/privacidade/page.tsx", "@/components/privacidade/conteudo-da-privacidade"], ["src/app/(app)/privacidade/page.tsx", "next", true],
  ["src/app/api/e2e/reset/route.ts", "@/db/schema"], ["src/app/api/e2e/reset/route.ts", "@/db"],
  ["src/app/api/e2e/reset/route.ts", "drizzle-orm/pg-core"], ["src/app/api/e2e/reset/route.ts", "drizzle-orm"],
  ["src/app/layout.tsx", "@/lib/utils"], ["src/app/layout.tsx", "next/font/google"],
  ["src/components/app-shell.tsx", "next/link"], ["src/components/hoje/aviso-do-aparelho.tsx", "@/components/ui/alert"],
  ["src/components/hoje/lista-de-hoje.tsx", "@/app/(app)/actions"], ["src/components/hoje/lista-de-hoje.tsx", "@/components/ui/button"],
  ["src/components/hoje/lista-de-hoje.tsx", "@/lib/types/tarefa", true], ["src/components/hoje/lista-de-hoje.tsx", "react"],
  ["src/db/index.ts", "./schema"], ["src/db/index.ts", "drizzle-orm/pg-core", true], ["src/db/index.ts", "drizzle-orm/neon-http"],
  ["src/db/index.ts", "@neondatabase/serverless"], ["src/db/index.ts", "./local"],
  ["src/db/local.ts", "./index", true], ["src/db/local.ts", "@electric-sql/pglite"], ["src/db/local.ts", "drizzle-orm/pglite/migrator"],
  ["src/db/schema.ts", "drizzle-orm/pg-core"], ["src/db/testing.ts", "./local"],
  ["src/lib/domain/dia.test.ts", "./dia"], ["src/lib/domain/dia.test.ts", "vitest"],
  ["src/lib/domain/tarefas.test.ts", "@/db/schema"], ["src/lib/domain/tarefas.test.ts", "@/db/testing"],
  ["src/lib/domain/tarefas.ts", "./dia"], ["src/lib/domain/tarefas.ts", "@/db/schema"], ["src/lib/domain/tarefas.ts", "@/db", true],
  ["src/lib/domain/tarefas.ts", "@/lib/types/tarefa", true], ["src/lib/domain/tarefas.ts", "drizzle-orm"],
];

test("o código do Pauta (stories 8, 9 e 10) passa sem nenhuma violação", () => {
  for (const [arquivo, origem, soTipo] of PAUTA) assert.deepEqual(v(arquivo, origem, soTipo), [], `${arquivo} → ${origem}`);
});

test("resolve o alias @/ e caminhos relativos para o caminho do repo", () => {
  assert.equal(resolver("src/lib/domain/x.ts", "@/db"), "src/db");
  assert.equal(resolver("src/lib/domain/x.ts", "@/db/index.ts"), "src/db");
  assert.equal(resolver("src/lib/domain/x.ts", "../../app/(app)/actions"), "src/app/(app)/actions");
  assert.equal(resolver("src/components/a/b.tsx", "./c"), "src/components/a/c");
  assert.equal(resolver("src/lib/domain/x.ts", "next/server"), null);
  assert.equal(camada("src/lib/domain"), "domain");
  assert.equal(camada("src/components/ui/button"), "ui");
  assert.equal(camada("src/app/api/e2e/reset/route.ts"), "infra");
});

test("domínio não depende do framework, de rotas, de telas nem de mocks", () => {
  for (const origem of ["next/server", "next/cache", "next", "react", "react-dom/client"]) {
    assert.match(v("src/lib/domain/tarefas.ts", origem)[0], /framework/, origem);
  }
  assert.match(v("src/lib/domain/tarefas.ts", "@/app/(app)/actions")[0], /rotas/);
  assert.match(v("src/lib/domain/tarefas.ts", "../../app/(app)/actions")[0], /rotas/, "relativo também");
  assert.match(v("src/lib/domain/tarefas.ts", "@/components/hoje/lista-de-hoje")[0], /telas/);
  assert.match(v("src/lib/domain/tarefas.ts", "@/components/ui/button")[0], /telas/);
  assert.match(v("src/lib/domain/tarefas.ts", "@/lib/mocks/tarefas")[0], /mocks/);
  assert.match(v("src/lib/domain/tarefas.ts", "next", true)[0], /framework/, "nem só o tipo");
});

test("domínio recebe o db por parâmetro: de @/db só import type", () => {
  assert.deepEqual(v("src/lib/domain/tarefas.ts", "@/db", true), []);
  assert.match(v("src/lib/domain/tarefas.ts", "@/db")[0], /por parâmetro/);
  assert.match(v("src/lib/domain/tarefas.ts", "../../db")[0], /por parâmetro/);
  assert.match(v("src/lib/domain/tarefas.ts", "@/db/local")[0], /só em src\/db/);
});

test("consulta ao banco mora no domínio: drizzle-orm e o schema fora dele são barrados", () => {
  assert.match(v("src/app/(app)/actions.ts", "drizzle-orm")[0], /só no domínio/);
  assert.match(v("src/app/(app)/actions.ts", "@/db/schema")[0], /só no domínio/);
  assert.match(v("src/app/(app)/page.tsx", "drizzle-orm/pg-core")[0], /só no domínio/);
  assert.match(v("src/components/hoje/lista-de-hoje.tsx", "@/db/schema")[0], /só no domínio/);
  assert.match(v("src/lib/types/tarefa.ts", "drizzle-orm")[0], /só no domínio/);
  // Derivar um tipo do schema ($inferSelect) não consulta nada.
  assert.deepEqual(v("src/lib/types/tarefa.ts", "@/db/schema", true), []);
  assert.deepEqual(v("src/app/(app)/actions.ts", "drizzle-orm", true), []);
});

test("drivers do banco só em src/db; o banco de teste só em teste", () => {
  assert.match(v("src/app/(app)/page.tsx", "@neondatabase/serverless")[0], /só em src\/db/);
  assert.match(v("src/lib/domain/tarefas.ts", "@electric-sql/pglite")[0], /só em src\/db/);
  assert.match(v("src/lib/domain/tarefas.ts", "@/db/testing")[0], /só em testes/);
  assert.deepEqual(v("src/lib/domain/tarefas.test.ts", "@/db/testing"), []);
  assert.deepEqual(v("src/db/testing.ts", "./local"), []);
});

test("telas não acessam o banco e de src/app só importam server actions", () => {
  assert.match(v("src/components/hoje/lista-de-hoje.tsx", "@/db")[0], /não acessam o banco/);
  assert.match(v("src/components/hoje/lista-de-hoje.tsx", "@/app/(app)/aparelho")[0], /só importam server actions/);
  assert.match(v("src/components/hoje/lista-de-hoje.tsx", "@/app/(app)/page")[0], /só importam server actions/);
  assert.deepEqual(v("src/components/hoje/lista-de-hoje.tsx", "@/app/(app)/actions"), []);
  assert.deepEqual(v("src/components/hoje/lista-de-hoje.tsx", "@/lib/domain/dia"), [], "função pura do domínio na tela pode");
});

test("fora de src/ e dentro de src/db não há restrição", () => {
  assert.deepEqual(v("e2e/8-abrir.spec.ts", "drizzle-orm"), []);
  assert.deepEqual(v("src/db/index.ts", "@neondatabase/serverless"), []);
});

/** Roda o visitante da regra com um contexto falso, como o ESLint faria. */
function lint(filename, nodes, cwd = "/repo") {
  const reports = [];
  const regra = configs[0].plugins["fsf-arch"].rules.camadas;
  const visitors = regra.create({ cwd, filename, report: (r) => reports.push(r) });
  for (const node of nodes) visitors[node.type](node);
  return reports;
}
const lit = (value) => ({ type: "Literal", value });

test("a regra reporta pelo AST: import, import type, export from e import()", () => {
  const r = lint("/repo/src/lib/domain/tarefas.ts", [
    { type: "ImportDeclaration", source: lit("next/server"), specifiers: [{ importKind: "value" }] },
    { type: "ImportDeclaration", importKind: "type", source: lit("@/db"), specifiers: [{}] },
    { type: "ImportDeclaration", source: lit("@/db"), specifiers: [{ importKind: "type" }] },
    { type: "ImportDeclaration", source: lit("@/db"), specifiers: [{ importKind: "value" }] },
    { type: "ExportNamedDeclaration", source: lit("@/app/(app)/actions"), specifiers: [{}] },
    { type: "ImportExpression", source: lit("@/components/hoje/lista-de-hoje") },
    { type: "ImportExpression", source: { type: "TemplateLiteral" } },
  ]);
  assert.deepEqual(r.map((x) => x.data.origem), ["next/server", "@/db", "@/app/(app)/actions", "@/components/hoje/lista-de-hoje"]);
  assert.ok(r.every((x) => x.messageId === "camada" && x.data.motivo));
});

test("a regra acha o caminho do repo também com barras do Windows", () => {
  const r = lint("C:\\repo\\src\\lib\\domain\\tarefas.ts", [
    { type: "ImportDeclaration", source: lit("react"), specifiers: [{}] },
  ], "C:\\repo");
  assert.equal(r.length, 1);
});

test("bloco do eslint.config: regra ligada em src e eslint-disable sem efeito fora do shadcn", () => {
  assert.equal(configs[0].rules["fsf-arch/camadas"], "error");
  assert.deepEqual(configs[0].files, ["src/**/*.{ts,tsx}"]);
  assert.equal(semEslintDisable.linterOptions.noInlineConfig, true);
  assert.deepEqual(semEslintDisable.ignores, ["src/components/ui/**"]);
  assert.ok(configs.includes(semEslintDisable));
});

test("export default nomeado: o lint do produto (import/no-anonymous-default-export) não avisa no arquivo da fábrica", async () => {
  const { readFileSync } = await import("node:fs");
  const fonte = readFileSync(new URL("../templates/app/eslint-rules/fsf-arch.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(fonte, /^export default\s*[[{(]/m, "export default de array/objeto literal gera aviso no lint do produto");
  assert.ok(Array.isArray(configs) && configs.length === 4);
});

// Retro 2026-11-29 (3): o e2e AC-14.3 comparava o innerText inteiro da lista e do body. A story seguinte
// (um contador de progresso) quebrava o teste sem contradizer o AC. O teste confere o que o AC diz, no elemento.
import { textoInteiro, aceiteConfig } from "../templates/app/eslint-rules/fsf-arch.mjs";

const id = (name) => ({ type: "Identifier", name });
const membro = (obj, prop) => ({ type: "MemberExpression", object: obj, property: id(prop), computed: false });
const chamada = (callee, args = []) => ({ type: "CallExpression", callee, arguments: args });
const aguarda = (arg) => ({ type: "AwaitExpression", argument: arg });

test("aceite: barra page.locator(\"body\") e expect sobre o texto lido do elemento", () => {
  // page.locator("body")
  assert.match(textoInteiro(chamada(membro(id("page"), "locator"), [lit("body")])), /página inteira/);
  // expect(await lista.innerText())
  assert.match(textoInteiro(chamada(id("expect"), [aguarda(chamada(membro(id("lista"), "innerText")))])), /toHaveText|toContainText/);
  // expect(await page.locator("li").textContent())
  assert.ok(textoInteiro(chamada(id("expect"), [aguarda(chamada(membro(chamada(membro(id("page"), "locator"), [lit("li")]), "textContent")))])));
  // expect(await itens.allInnerTexts())
  assert.ok(textoInteiro(chamada(id("expect"), [aguarda(chamada(membro(id("itens"), "allInnerTexts")))])));
});

test("aceite: asserções web-first e o texto lido como valor esperado passam", () => {
  // await expect(item).toHaveText("Pagar boleto")
  assert.equal(textoInteiro(chamada(id("expect"), [id("item")])), null);
  // page.locator("li")
  assert.equal(textoInteiro(chamada(membro(id("page"), "locator"), [lit("li")])), null);
  // toContainText(await aviso.innerText()): o e2e da #13, que lê o texto como valor esperado
  assert.equal(textoInteiro(chamada(membro(chamada(id("expect"), [id("x")]), "toContainText"), [aguarda(chamada(membro(id("aviso"), "innerText")))])), null);
  // o innerText solto, fora de expect, não é asserção
  assert.equal(textoInteiro(chamada(membro(id("lista"), "innerText"))), null);
});

test("aceite: a regra vale em e2e/ e entra no export default", () => {
  assert.deepEqual(aceiteConfig.files, ["e2e/**/*.ts"]);
  assert.equal(aceiteConfig.rules["fsf-arch/aceite"], "error");
  assert.ok(configs.includes(aceiteConfig));
});
