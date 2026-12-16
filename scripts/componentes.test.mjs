// Componentização dos produtos (0.14.0): no Fuça, a #8 escreveu carregando, erro e vazio dentro da própria tela,
// e o PR de protótipo teve de generalizá-los em src/components/estados. A fábrica passa a nascer com os
// componentes de estado, a obrigar as etapas a usá-los e a barrar import entre áreas de src/components.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import configs, { area, estadoReimplementado, estadosConfig, violacoes } from "../templates/app/eslint-rules/fsf-arch.mjs";
import { findRawStyleViolations } from "../templates/app/eslint-rules/fsf-ds.mjs";
import { COMPONENTES_DE_ESTADO, setup } from "./setup.mjs";
import { ensure } from "./ensure.mjs";

const raiz = new URL("../", import.meta.url);
const ler = (p) => readFileSync(new URL(p, raiz), "utf8");
const v = (arquivo, origem) => violacoes({ arquivo, origem });

test("área de src/components: genéricas, arquivo solto conta como comum, e o resto é a pasta", () => {
  assert.equal(area("src/components/ui/button"), "ui");
  assert.equal(area("src/components/estados/aviso-de-erro"), "estados");
  assert.equal(area("src/components/comum/valor-em-reais"), "comum");
  assert.equal(area("src/components/app-shell"), "comum");
  assert.equal(area("src/components/pedidos/lista-de-pedidos"), "pedidos");
  assert.equal(area("src/app/(app)/page.tsx"), null);
});

test("uma área não importa de outra: o que serve às duas sobe para comum", () => {
  assert.match(v("src/components/pedidos/lista.tsx", "@/components/clientes/cartao-do-cliente")[0], /outra área \(clientes\).*comum/);
  assert.match(v("src/components/pedidos/lista.tsx", "../clientes/cartao-do-cliente")[0], /outra área/, "relativo também");
  for (const ok of ["./item-do-pedido", "@/components/comum/valor-em-reais", "@/components/estados/estado-vazio", "@/components/ui/button", "@/components/app-shell"]) {
    assert.deepEqual(v("src/components/pedidos/lista.tsx", ok), [], ok);
  }
  // rotas e o domínio continuam livres para importar qualquer área
  assert.deepEqual(v("src/app/(app)/pedidos/page.tsx", "@/components/pedidos/lista"), []);
});

test("componente genérico não depende de área, de server action nem de mocks; ui não depende do produto", () => {
  assert.match(v("src/components/comum/cabecalho.tsx", "@/components/pedidos/lista")[0], /genérico.*por prop/);
  assert.match(v("src/components/estados/estado-vazio.tsx", "@/components/pedidos/lista")[0], /genérico/);
  assert.match(v("src/components/comum/cabecalho.tsx", "@/app/(app)/actions").join(" "), /não chama server action/);
  assert.match(v("src/components/estados/x.tsx", "@/lib/mocks/pedidos")[0], /mocks/);
  assert.match(v("src/components/ui/button.tsx", "@/components/estados/aviso-de-erro")[0], /primitivos/);
  assert.deepEqual(v("src/components/estados/x.tsx", "@/components/comum/y"), []);
  assert.deepEqual(v("src/components/ui/button.tsx", "@/lib/utils"), []);
  // a área continua podendo chamar as próprias actions
  assert.deepEqual(v("src/components/pedidos/lista.tsx", "@/app/(app)/pedidos/actions"), []);
});

const jsx = (name, attributes = []) => ({ type: "JSXOpeningElement", name: { type: "JSXIdentifier", name }, attributes });
const attr = (name, value) => ({ type: "JSXAttribute", name: { type: "JSXIdentifier", name }, value });

test("fsf-arch/estados barra Skeleton e Alert destructive na tela; o resto passa", () => {
  assert.match(estadoReimplementado(jsx("Skeleton", [attr("className", { type: "Literal", value: "h-4" })])), /CarregandoLista/);
  assert.match(estadoReimplementado(jsx("Alert", [attr("variant", { type: "Literal", value: "destructive" })])), /AvisoDeErro/);
  assert.match(estadoReimplementado(jsx("Alert", [attr("variant", { type: "JSXExpressionContainer", expression: { type: "Literal", value: "destructive" } })])), /AvisoDeErro/);
  assert.equal(estadoReimplementado(jsx("Alert")), null, "Alert informativo é conteúdo, não estado");
  assert.equal(estadoReimplementado(jsx("Alert", [attr("variant", { type: "Literal", value: "default" })])), null);
  assert.equal(estadoReimplementado(jsx("CarregandoLista")), null);
  assert.equal(estadoReimplementado({ type: "JSXOpeningElement", name: { type: "JSXMemberExpression", property: { name: "Skeleton" } }, attributes: [] }) !== null, true);
});

test("fsf-arch/estados: ligada em src/**/*.tsx, fora de estados, ui e da vitrine; entra no export default", () => {
  assert.deepEqual(estadosConfig.files, ["src/**/*.tsx"]);
  assert.deepEqual(estadosConfig.ignores, ["src/components/estados/**", "src/components/ui/**", "src/app/design/**"]);
  assert.equal(estadosConfig.rules["fsf-arch/estados"], "error");
  assert.ok(configs.includes(estadosConfig));
  const reports = [];
  const visitors = estadosConfig.plugins["fsf-arch"].rules.estados.create({ report: (r) => reports.push(r) });
  visitors.JSXOpeningElement(jsx("Skeleton"));
  assert.equal(reports.length, 1);
});

test("templates dos componentes de estado: só tokens do DS, textos por prop e só importam ui", () => {
  assert.deepEqual(COMPONENTES_DE_ESTADO.map(([, to]) => to), [
    "src/components/estados/aviso-de-erro.tsx", "src/components/estados/estado-vazio.tsx", "src/components/estados/carregando-lista.tsx",
  ]);
  for (const [from, to] of COMPONENTES_DE_ESTADO) {
    const fonte = ler(`templates/app/${from}`);
    for (const [, classes] of fonte.matchAll(/className="([^"]*)"/g)) assert.deepEqual(findRawStyleViolations(classes), [], `${from}: ${classes}`);
    for (const [, origem] of fonte.matchAll(/from "([^"]+)"/g)) assert.deepEqual(v(to, origem), [], `${from} → ${origem}`);
    assert.doesNotMatch(fonte, /mocks|actions/, from);
  }
  assert.match(ler("templates/app/components/estados/aviso-de-erro.tsx"), /^"use client";/, "o error.tsx é client e passa o retry()");
  assert.match(ler("templates/app/components/estados/aviso-de-erro.tsx"), /onTentarDeNovo\?: \(\) => void/);
  assert.match(ler("templates/app/components/estados/estado-vazio.tsx"), /children\?: ReactNode/);
  assert.match(ler("templates/app/components/estados/carregando-lista.tsx"), /aria-busy="true"/);
});

function meioApp() {
  const dir = mkdtempSync(join(tmpdir(), "fsf-comp-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", scripts: { dev: "next dev" }, dependencies: { next: "16.4.6" } }));
  writeFileSync(join(dir, "eslint.config.mjs"), 'import nextTs from "eslint-config-next/typescript";\nexport default defineConfig([\n  ...nextTs,\n]);\n');
  mkdirSync(join(dir, "src/app"), { recursive: true });
  return dir;
}

test("setup: o produto nasce com src/components/estados e o docs/arquitetura.md com as linhas de padrão", () => {
  const dir = meioApp();
  const r = setup({ cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  for (const [, to] of COMPONENTES_DE_ESTADO) assert.ok(existsSync(join(dir, to)), to);
  assert.ok(r.steps.some((s) => /componentes de estado/.test(s)));
  const arq = readFileSync(join(dir, "docs/arquitetura.md"), "utf8");
  assert.match(arq, /^\| Componentes de estado \|/m);
  assert.match(arq, /^\| Erro de rota \|.*AvisoDeErro.*retry/m);
  // o componente do produto não é sobrescrito numa segunda rodada
  writeFileSync(join(dir, "src/components/estados/estado-vazio.tsx"), "// meu\n");
  setup({ cwd: dir, "skip-install": true });
  assert.equal(readFileSync(join(dir, "src/components/estados/estado-vazio.tsx"), "utf8"), "// meu\n");
});

test("ensure componentes: produto antigo ganha os três, idempotente, e é avisado da regra de lint velha", () => {
  const dir = meioApp();
  mkdirSync(join(dir, "eslint-rules"));
  writeFileSync(join(dir, "eslint-rules/fsf-arch.mjs"), "// regra antiga, sem estados\n");
  const r = ensure("componentes", { cwd: dir, "skip-install": true });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.changed, COMPONENTES_DE_ESTADO.map(([, to]) => to).sort());
  assert.match(r.notes.join(" "), /fsf-arch\.mjs.*copie/);
  const de_novo = ensure("componentes", { cwd: dir, "skip-install": true });
  assert.deepEqual(de_novo.changed, []);
  writeFileSync(join(dir, "eslint-rules/fsf-arch.mjs"), ler("templates/app/eslint-rules/fsf-arch.mjs"));
  assert.deepEqual(ensure("componentes", { cwd: dir, "skip-install": true }).notes, []);
});

test("template da arquitetura: seção Componentes com as pastas e as regras, e as linhas de padrão já preenchidas", () => {
  const arq = ler("templates/arquitetura.md");
  assert.match(arq, /^## Componentes \(impostos pelo lint/m);
  for (const pasta of ["src/components/ui/", "src/components/estados/", "src/components/comum/", "src/components/<area>/"]) assert.ok(arq.includes(`| \`${pasta}\``), pasta);
  assert.match(arq, /Segundo uso sobe/);
  assert.match(arq, /fora do `"use client"`/);
  assert.doesNotMatch(arq, /_Nenhum ainda/);
  assert.match(arq, /^\| Componentes de estado \|.*\| setup \|$/m);
  assert.match(arq, /^\| Erro de rota \|.*\| setup \|$/m);
});

test("as etapas mandam usar src/components/estados e reusar componentes; o revisor aponta a reimplementação", () => {
  const prototipo = ler("skills/prototipo/SKILL.md");
  assert.match(prototipo, /carregando = `CarregandoLista`.*vazio = `EstadoVazio`.*erro = `AvisoDeErro`/);
  assert.match(prototipo, /Crie-o primeiro em `src\/components\/estados\/`/);
  assert.match(prototipo, /sobe para `src\/components\/comum\/`/);
  assert.match(prototipo, /### Componentes do produto/);
  assert.match(prototipo, /ensure\.mjs componentes\)/, "allowed-tools libera o ensure componentes");
  assert.doesNotMatch(prototipo, /Carregando = `Skeleton`/, "a instrução antiga mandava montar o Skeleton na tela");
  const dev = ler("skills/dev/SKILL.md");
  assert.match(dev, /lista vazia = `EstadoVazio`, fallback do Suspense = `CarregandoLista`, `error.tsx` = `AvisoDeErro`/);
  assert.match(dev, /ensure\.mjs componentes/);
  const spec = ler("skills/spec/SKILL.md");
  assert.match(spec, /os estados reais usam `src\/components\/estados\/`/);
  assert.match(spec, /`CarregandoLista` \|/);
  assert.doesNotMatch(spec, /Troque a linha `_Nenhum ainda/);
  const revisor = ler("agents/reviewer.md");
  assert.match(revisor, /9\. \*\*Componentização\*\*/);
  assert.match(revisor, /reimplementa um estado.*\*\*Importante\*\*/);
  assert.match(revisor, /\*\*duplica\*\*.*\*\*Importante\*\*/);
});
