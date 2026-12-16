// Regra de lint da fábrica: a arquitetura é imposta, não sugerida.
// Cada camada só importa o que pode. As camadas são as da spec técnica da fábrica:
//
//   src/lib/domain/**  regras de negócio: recebem o `db` por parâmetro, sem framework, sem tela.
//   src/db/**          acesso ao banco (getDb, schema, PGlite/Neon): só ele conhece os drivers.
//   src/app/**         rotas, server components e server actions: chamam getDb() e o domínio.
//   src/components/**  telas: recebem dados por prop e chamam server actions. Não tocam no banco.
//
// O que a regra barra (cada motivo vira a mensagem do lint):
//   1. domínio importando next, react, rotas (src/app), telas (src/components) ou mocks do protótipo;
//   2. domínio importando valor de @/db (getDb): só `import type { Db }`, o db chega por parâmetro;
//   3. drizzle-orm e @/db/schema fora do domínio e de src/db: consulta ao banco mora no domínio
//      (`import type`, para derivar um tipo do schema, pode);
//   4. drivers do banco (Neon, PGlite) e @/db/local fora de src/db; @/db/testing só em teste;
//   5. telas importando @/db, ou de src/app algo que não seja um actions.ts;
//   6. componentização (src/components): uma área importando de outra área (o que serve a duas áreas
//      mora em src/components/comum), e um componente genérico (ui, estados, comum) dependendo de uma
//      área, de src/app ou de mocks (o genérico recebe dados, textos e ações por prop).
//
// E, em src/**/*.tsx (regra fsf-arch/estados), a tela que reimplementa um estado: <Skeleton> ou
//   <Alert variant="destructive"> fora de src/components/estados (e de ui e da vitrine /design).
//   Carregando, vazio e erro vêm de src/components/estados; formato novo de estado entra lá primeiro.
//
// E, em e2e/ (regra fsf-arch/aceite), o teste de aceite que compara o texto inteiro:
//   page.locator("body") e expect(await x.innerText() | textContent() | allInnerTexts() | allTextContents()).
//   Um teste assim quebra com qualquer texto novo na tela, mesmo sem contradizer o AC, e não espera o
//   estado (sem retry). O teste confere o que o AC diz, no elemento: toHaveText, toContainText,
//   not.toContainText, toBeVisible.
//
// Resolve sozinha o alias @/ e os caminhos relativos (sem dependência nova).
// Instalado por /fsf:setup (e pelo ensure.mjs nos produtos antigos) em eslint-rules/fsf-arch.mjs
// e registrado em eslint.config.mjs.

import { posix } from "node:path";

// Infra instalada pela própria fábrica, que precisa do banco cru (zera as tabelas no E2E).
const INFRA = new Set(["src/app/api/e2e/reset/route.ts"]);

const FRAMEWORK = /^(?:next|react|react-dom)(?:\/|$)/;
const ORM = /^drizzle-orm(?:\/|$)/;
const DRIVERS = /^(?:@neondatabase\/|@electric-sql\/pglite(?:\/|$))/;

const semExtensao = (p) => p.replace(/\.(?:tsx?|mjs|js)$/, "").replace(/\/index$/, "");

/** Caminho do repo (src/...) que o import alcança, ou null para pacote externo. */
export function resolver(arquivo, origem) {
  if (origem.startsWith("@/")) return semExtensao(posix.join("src", origem.slice(2)));
  if (origem.startsWith(".")) return semExtensao(posix.normalize(posix.join(posix.dirname(arquivo), origem)));
  return null;
}

const dentro = (p, pasta) => p === pasta || p.startsWith(pasta + "/");

/** Camada de um arquivo ou módulo do repo (caminho relativo, com /). */
export function camada(caminho) {
  if (INFRA.has(caminho)) return "infra";
  if (dentro(caminho, "src/lib/domain")) return "domain";
  if (dentro(caminho, "src/db")) return "db";
  if (dentro(caminho, "src/app")) return "app";
  if (dentro(caminho, "src/components/ui")) return "ui";
  if (dentro(caminho, "src/components")) return "components";
  if (dentro(caminho, "src/lib")) return "lib";
  return "outro";
}

const ehTeste = (arquivo) => /\.test\.tsx?$/.test(arquivo);

// Pastas de src/components que servem a qualquer tela. O resto (src/components/<area>/) é de uma área só.
const GENERICAS = new Set(["ui", "estados", "comum"]);

/**
 * Área de um arquivo de src/components: "ui", "estados", "comum" (também os arquivos soltos na raiz,
 * como o app-shell) ou o nome da pasta da área. null fora de src/components.
 */
export function area(caminho) {
  if (!dentro(caminho, "src/components")) return null;
  const partes = caminho.split("/").slice(2);
  if (partes.length <= 1) return "comum";
  return partes[0];
}

/**
 * Violações de um import. Puro e testável.
 * @param {{ arquivo: string, origem: string, soTipo?: boolean }} imp
 *   arquivo: o arquivo que importa, relativo ao repo (src/...); origem: o texto do import;
 *   soTipo: true se o import só traz tipos (`import type` ou todos os nomes com `type`).
 * @returns {string[]} motivos
 */
export function violacoes({ arquivo, origem, soTipo = false }) {
  const de = camada(arquivo);
  if (de === "db" || de === "infra" || de === "outro") return [];
  const alvo = resolver(arquivo, origem);
  const motivos = [];

  if (alvo === null) {
    if (de === "domain" && FRAMEWORK.test(origem)) motivos.push(`o domínio não depende do framework (${origem}): regra de negócio é função pura que recebe o db`);
    if (ORM.test(origem) && de !== "domain" && !soTipo) motivos.push(`${origem} só no domínio (src/lib/domain) e em src/db: consulta ao banco é regra de negócio`);
    if (DRIVERS.test(origem)) motivos.push(`${origem} só em src/db: o resto do app usa getDb()`);
    return motivos;
  }

  const ac = camada(alvo);
  const paraDb = alvo === "src/db";
  const paraSchema = alvo === "src/db/schema";
  const paraLocal = alvo === "src/db/local";
  const paraTesting = alvo === "src/db/testing";

  if (de === "domain") {
    if (ac === "app") motivos.push("o domínio não importa rotas nem server actions (src/app): quem chama o domínio é a action");
    if (ac === "components" || ac === "ui") motivos.push("o domínio não importa telas (src/components)");
    if (alvo.startsWith("src/lib/mocks")) motivos.push("o domínio não importa mocks do protótipo (src/lib/mocks)");
    if (paraDb && !soTipo) motivos.push("o domínio recebe o db por parâmetro: de @/db, só `import type { Db }` (nada de getDb)");
  }
  if (paraSchema && de !== "domain" && !soTipo) motivos.push("@/db/schema só no domínio (src/lib/domain) e em src/db: consulta ao banco é regra de negócio");
  if (paraLocal) motivos.push("@/db/local só em src/db: o resto do app usa getDb()");
  if (paraTesting && !ehTeste(arquivo)) motivos.push("@/db/testing só em testes (*.test.ts)");
  if (de === "components" || de === "ui") {
    if (paraDb) motivos.push("telas não acessam o banco: recebem dados por prop do server component");
    if (ac === "app" && posix.basename(alvo) !== "actions") motivos.push("de src/app, telas só importam server actions (actions.ts)");
    const deArea = area(arquivo);
    const paraArea = area(alvo);
    if (paraArea && paraArea !== deArea && !GENERICAS.has(paraArea)) {
      motivos.push(GENERICAS.has(deArea)
        ? `componente genérico (src/components/${deArea}) não depende de uma área (${paraArea}): recebe dados, textos e ações por prop`
        : `a área ${deArea} não importa de outra área (${paraArea}): o que serve às duas vai para src/components/comum`);
    }
    if (deArea === "ui" && paraArea && paraArea !== "ui") motivos.push("os primitivos do DS (src/components/ui) não dependem de outros componentes do produto");
    if (GENERICAS.has(deArea) && deArea !== "ui") {
      if (ac === "app") motivos.push(`componente genérico (src/components/${deArea}) não chama server action: recebe a ação por prop`);
      if (alvo.startsWith("src/lib/mocks")) motivos.push(`componente genérico (src/components/${deArea}) não importa mocks: recebe os dados por prop`);
    }
  }
  return motivos;
}

const somenteTipos = (node) =>
  node.importKind === "type" ||
  node.exportKind === "type" ||
  (node.specifiers?.length > 0 && node.specifiers.every((s) => s.importKind === "type" || s.exportKind === "type"));

const rule = {
  meta: {
    type: "problem",
    docs: { description: "Cada camada do app só importa o que pode (domínio, banco, rotas, telas)." },
    schema: [],
    messages: { camada: "`{{origem}}`: {{motivo}}." },
  },
  create(context) {
    const cwd = context.cwd ?? context.getCwd?.() ?? process.cwd();
    const nome = context.filename ?? context.getFilename?.();
    const arquivo = posix.normalize(posix.relative(cwd.replace(/\\/g, "/"), String(nome).replace(/\\/g, "/")));
    const checar = (node, fonte, soTipo) => {
      if (!fonte || fonte.type !== "Literal" || typeof fonte.value !== "string") return;
      for (const motivo of violacoes({ arquivo, origem: fonte.value, soTipo })) {
        context.report({ node: fonte, messageId: "camada", data: { origem: fonte.value, motivo } });
      }
    };
    return {
      ImportDeclaration: (node) => checar(node, node.source, somenteTipos(node)),
      ExportNamedDeclaration: (node) => checar(node, node.source, somenteTipos(node)),
      ExportAllDeclaration: (node) => checar(node, node.source, node.exportKind === "type"),
      ImportExpression: (node) => checar(node, node.source, false),
    };
  },
};

const LEITURA_DE_TEXTO = new Set(["innerText", "textContent", "allInnerTexts", "allTextContents"]);
const nomeDaPropriedade = (callee) => callee?.type === "MemberExpression" && !callee.computed ? callee.property?.name : null;

/**
 * Motivo para barrar uma chamada num teste de aceite, ou null. Puro e testável (recebe o nó ESTree da CallExpression).
 */
export function textoInteiro(node) {
  if (node?.type !== "CallExpression") return null;
  const arg = node.arguments?.[0];
  if (nomeDaPropriedade(node.callee) === "locator" && arg?.type === "Literal" && arg.value === "body") {
    return "o teste de aceite não confere a página inteira (locator(\"body\")): qualquer texto novo da tela quebra o teste sem contradizer o AC. Confira o elemento de que o AC fala";
  }
  if (node.callee?.type === "Identifier" && node.callee.name === "expect") {
    const lido = arg?.type === "AwaitExpression" ? arg.argument : arg;
    const metodo = lido?.type === "CallExpression" ? nomeDaPropriedade(lido.callee) : null;
    if (LEITURA_DE_TEXTO.has(metodo)) {
      return `expect sobre ${metodo}() compara o texto lido uma vez (sem esperar o estado) e acopla o teste a todo texto do elemento. Use a asserção do Playwright no elemento: toHaveText, toContainText ou not.toContainText`;
    }
  }
  return null;
}

const aceite = {
  meta: {
    type: "problem",
    docs: { description: "O teste de aceite confere o que o AC diz, no elemento, e não o texto inteiro da tela." },
    schema: [],
    messages: { texto: "{{motivo}}." },
  },
  create(context) {
    return {
      CallExpression: (node) => {
        const motivo = textoInteiro(node);
        if (motivo) context.report({ node, messageId: "texto", data: { motivo } });
      },
    };
  },
};

const nomeJsx = (n) => (n?.type === "JSXIdentifier" ? n.name : n?.type === "JSXMemberExpression" ? n.property?.name : null);
const valorLiteral = (v) => (v?.type === "Literal" ? v.value : v?.type === "JSXExpressionContainer" && v.expression?.type === "Literal" ? v.expression.value : undefined);

/**
 * Motivo para barrar um elemento JSX que reimplementa um estado de tela, ou null. Puro e testável
 * (recebe o nó ESTree da JSXOpeningElement).
 */
export function estadoReimplementado(node) {
  if (node?.type !== "JSXOpeningElement") return null;
  const nome = nomeJsx(node.name);
  if (nome === "Skeleton") {
    return "o carregando da tela vem de src/components/estados (ex.: <CarregandoLista rotulo=… />): a tela não monta o próprio Skeleton. Formato novo de carregando entra primeiro em src/components/estados";
  }
  if (nome === "Alert") {
    const variante = node.attributes?.find((a) => a.type === "JSXAttribute" && a.name?.name === "variant");
    if (valorLiteral(variante?.value) === "destructive") {
      return "o erro da tela vem de src/components/estados (<AvisoDeErro titulo=… descricao=… />): a tela não monta o próprio Alert de erro";
    }
  }
  return null;
}

const estados = {
  meta: {
    type: "problem",
    docs: { description: "Carregando e erro de tela vêm de src/components/estados, não de um Skeleton ou Alert montado na tela." },
    schema: [],
    messages: { estado: "{{motivo}}." },
  },
  create(context) {
    return {
      JSXOpeningElement: (node) => {
        const motivo = estadoReimplementado(node);
        if (motivo) context.report({ node, messageId: "estado", data: { motivo } });
      },
    };
  },
};

const plugin = { meta: { name: "fsf-arch" }, rules: { camadas: rule, aceite, estados } };

// Bloco de configuração pronto para o eslint.config.mjs.
// noInlineConfig: um comentário eslint-disable não desliga nenhuma regra em src/ (vira só um aviso).
// Os primitivos do shadcn (src/components/ui) ficam de fora dessa trava, como na regra do DS.
const fsfArchConfig = {
  files: ["src/**/*.{ts,tsx}"],
  plugins: { "fsf-arch": plugin },
  rules: { "fsf-arch/camadas": "error" },
};
export const semEslintDisable = {
  files: ["src/**/*.{ts,tsx}"],
  ignores: ["src/components/ui/**"],
  linterOptions: { noInlineConfig: true },
};

// Testes de aceite (Playwright): a regra é nova e não trava comentário eslint-disable (o e2e é do produto).
export const aceiteConfig = {
  files: ["e2e/**/*.ts"],
  plugins: { "fsf-arch": plugin },
  rules: { "fsf-arch/aceite": "error" },
};

// Estados de tela: fora da pasta dos estados, dos primitivos do shadcn e da vitrine do DS (que mostra o Alert).
export const estadosConfig = {
  files: ["src/**/*.tsx"],
  ignores: ["src/components/estados/**", "src/components/ui/**", "src/app/design/**"],
  plugins: { "fsf-arch": plugin },
  rules: { "fsf-arch/estados": "error" },
};

// Nomeado antes do export default: array literal anônimo gera aviso (import/no-anonymous-default-export) no lint do produto.
const fsfArch = [fsfArchConfig, semEslintDisable, aceiteConfig, estadosConfig];
export default fsfArch;
