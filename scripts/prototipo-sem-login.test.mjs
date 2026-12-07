// Lida #44 (story #13): as telas de protótipo dentro do grupo (app) exigiam login. No preview da Vercel a pessoa
// revisora entrava com um usuário real (e o preview usa o banco de produção), e o capturas.mjs não fotografava as
// telas internas. O produto nasce com o modo protótipo: fora da produção, tela interna com ?estado= abre sem login.
// O padrão mora no docs/arquitetura.md do produto (template), o /fsf:dev da story de login o implementa e o
// /fsf:prototipo conta com ele.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const secao = (md, titulo) => {
  const ini = md.indexOf(`## ${titulo}`);
  assert.ok(ini >= 0, `falta a seção ${titulo}`);
  const fim = md.indexOf("\n## ", ini + 3);
  return md.slice(ini, fim < 0 ? undefined : fim);
};

test("arquitetura: o modo protótipo apaga o cabeçalho antes de decidir, confere o modo antes da sessão e nunca vale em produção", () => {
  const md = secao(read("templates/arquitetura.md"), "Login e modo protótipo");
  assert.match(md, /return process\.env\.VERCEL_ENV !== "production";/);

  const proxy = /export function proxy[\s\S]*?\n}\n/.exec(md)?.[0] ?? "";
  const apaga = proxy.indexOf("cabecalhos.delete(CABECALHO_PROTOTIPO)");
  const cookie = proxy.indexOf("getSessionCookie(request)");
  const marca = proxy.indexOf('cabecalhos.set(CABECALHO_PROTOTIPO, "1")');
  assert.ok(apaga >= 0 && cookie > apaga && marca > cookie, "o proxy apaga o cabeçalho vindo do navegador antes de olhar o cookie e só depois marca");
  assert.match(proxy, /prototipoSemLoginPermitido\(\) && request\.nextUrl\.searchParams\.has\("estado"\)/);
  assert.match(proxy, /NextResponse\.redirect\(new URL\("\/entrar"/);

  const layout = /async function ShellComSessao[\s\S]*?\n}\n/.exec(md)?.[0] ?? "";
  const modo = layout.indexOf("prototipoSemLoginPermitido()");
  const sessao = layout.indexOf("obterPessoaAtual()");
  assert.ok(modo >= 0 && sessao > modo, "o layout confere o modo antes de ler a sessão");
  assert.match(layout, /if \(prototipo\) return <AppShell pessoa=\{PESSOA_DO_PROTOTIPO\}>/);
  assert.match(layout, /if \(!pessoa\) redirect\("\/entrar"\)/);

  assert.match(md, /Toda server action continua exigindo sessão/);
  assert.match(md, /Página real confere a sessão antes de ler o banco/);
  assert.match(read("templates/arquitetura.md"), /\*\*Protótipo sem login fora da produção\*\*/, "a regra aparece em Regras da fábrica");
});

test("dev: a story que cria o login implementa o modo protótipo, e produto antigo copia a seção do template", () => {
  const linha = read("skills/dev/SKILL.md").split("\n").find((l) => l.startsWith("**Story que cria o login**")) ?? "";
  assert.match(linha, /modo protótipo/);
  assert.match(linha, /"Login e modo protótipo" de `docs\/arquitetura\.md`/);
  assert.match(linha, /apaga o cabeçalho vindo do navegador antes de decidir/);
  assert.match(linha, /confere o modo \*\*antes\*\* de ler a sessão/);
  assert.match(linha, /VERCEL_ENV=production/);
  assert.match(linha, /\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/arquitetura\.md/);
});

test("protótipo: telas internas com ?estado= abrem sem login, só com mocks, e ninguém manda entrar no produto", () => {
  const md = read("skills/prototipo/SKILL.md");
  const linha = md.split("\n").find((l) => l.startsWith("- **Telas internas sem login**")) ?? "";
  assert.match(linha, /\*\*sem login\*\*/);
  assert.match(linha, /\*\*só mocks\*\*/);
  assert.match(linha, /server actions continuam exigindo sessão/);
  assert.match(linha, /Produto com login e sem `src\/lib\/prototipo\.ts`/);
  assert.match(md, /--paths src,<caminho da spec>,docs\/arquitetura\.md,/, "o modo acrescentado num produto antigo vai no PR");
  assert.doesNotMatch(md, /o login no produto\b|entre (antes )?como gestor/);
  assert.match(md, /no produto, ninguém precisa entrar/);

  const gate = read("templates/gates/prototipo.md");
  assert.match(gate, /Não precisei entrar no produto/);
  assert.doesNotMatch(gate, /gestor|entre antes/);
});
