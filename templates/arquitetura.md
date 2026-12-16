# Arquitetura

Os padrões em vigor no código deste produto. A spec técnica (`/fsf:spec`) lê este arquivo antes de desenhar e o atualiza no mesmo PR quando uma decisão cria ou muda um padrão. O dev implementa seguindo o que está aqui, e o review aponta o que foge dele.

Uma story que faz a mesma coisa de um jeito diferente cria dois padrões. Se o jeito novo for melhor, a spec troca a linha aqui e diz o que muda no código antigo.

## Camadas (impostas pelo lint: `fsf-arch/camadas`)

| Camada | Pasta | Pode importar | Não pode |
|---|---|---|---|
| Domínio | `src/lib/domain/<dominio>.ts` | `drizzle-orm`, `@/db/schema`, `import type { Db } from "@/db"`, outros módulos do domínio | `next`, `react`, `src/app`, `src/components`, `src/lib/mocks`, `getDb()` (o `db` chega por parâmetro) |
| Banco | `src/db/` | drivers (Neon, PGlite) | — |
| Rotas e actions | `src/app/<rota>/` (`page.tsx`, `actions.ts`, `error.tsx`) | `getDb()`, o domínio, telas | `drizzle-orm` e `@/db/schema` (consulta ao banco é do domínio) |
| Telas | `src/components/<area>/` | DS (`src/components/ui`), `src/components/estados` e `comum`, `actions.ts` de `src/app`, funções puras do domínio | `@/db`, qualquer outro arquivo de `src/app`, outra área (veja "Componentes") |

`eslint-disable` não tem efeito em `src/` (fora de `src/components/ui`): se o lint barra, o código muda.

Testes de aceite (`e2e/`, lint `fsf-arch/aceite`): conferem o que o AC diz, no elemento de que ele fala (`toHaveText`, `toContainText`, `not.toContainText`, `toBeVisible`). Nada de `page.locator("body")` nem `expect(await x.innerText())`: comparar o texto inteiro quebra o teste com qualquer texto novo da tela.

## Componentes (impostos pelo lint: `fsf-arch/camadas` e `fsf-arch/estados`)

O código das telas escala por reuso: a segunda tela que precisa de algo usa o que a primeira deixou, em vez de escrever de novo. Por isso `src/components/` tem quatro tipos de pasta, do mais genérico ao mais específico:

| Pasta | O que mora ali | Pode importar | Não pode |
|---|---|---|---|
| `src/components/ui/` | Primitivos do DS (shadcn). Mudam pelo `npx shadcn add` ou pelo `/fsf:design-system` | `@/lib/utils` | Qualquer outro componente do produto |
| `src/components/estados/` | Carregando, vazio e erro de **toda** tela (`CarregandoLista`, `EstadoVazio`, `AvisoDeErro`) | `ui`, `comum` | Uma área, `src/app`, mocks |
| `src/components/comum/` | Peças usadas por **duas ou mais** áreas (ex.: cabeçalho de página, campo com mensagem, valor em R$, lista com ação por item). Arquivo solto em `src/components/` (o `app-shell.tsx`) conta como comum | `ui`, `estados`, outros de `comum` | Uma área, `src/app`, mocks |
| `src/components/<area>/` | As telas de uma área (ex.: `pedidos/`) e as peças que só ela usa | `ui`, `estados`, `comum`, a própria área, `actions.ts` de `src/app` | Outra área |

Regras:

1. **Procure antes de escrever.** Antes de um componente novo, leia `src/components/estados/`, `src/components/comum/` e `src/components/ui/`. Se algo serve com uma prop a mais, estenda (variante por prop, como o `variant` do shadcn), não copie.
2. **Segundo uso sobe.** Na hora em que uma segunda área precisa de uma peça de outra área, ela sai da área e vai para `src/components/comum/`, no mesmo PR (o lint barra o import entre áreas). Dentro da mesma área, o mesmo trecho de JSX repetido em dois arquivos vira um componente da área.
3. **Genérico recebe tudo por prop.** Componente de `estados` e `comum` não sabe de domínio: recebe dados já prontos, textos e ações (callbacks) por prop. Não importa mocks nem server actions, e não tem texto de uma tela fixo no código (o rótulo padrão de um botão pode ter valor padrão na prop).
4. **Estados só de `src/components/estados/`.** Tela nenhuma monta `<Skeleton>` ou `<Alert variant="destructive">` (o lint barra fora dessa pasta, de `ui` e da vitrine `/design`). Um formato novo de estado (ex.: o carregando de um formulário) entra primeiro em `src/components/estados/`, com textos por prop, e a tela o usa.
5. **Textos fora do `"use client"`.** Textos que uma tela e o `error.tsx` dividem ficam num `textos.ts` da área, sem `"use client"`: um server component não lê uma constante exportada de um módulo client.
6. **Uma responsabilidade por arquivo.** A tela (`<area>/<tela>.tsx`) compõe; lista, item, formulário e diálogo são componentes próprios quando têm estado ou passam de umas 40 linhas de JSX. Tela com mais de ~200 linhas é sinal de peça a extrair.
7. **Nome diz o papel, em PT-BR** (`ListaDePedidos`, `ItemDoPedido`, `ValorEmReais`), um componente exportado por arquivo, arquivo em kebab-case com o mesmo nome.

## Regras da fábrica

- **Sem transações**: o Neon via HTTP não tem `db.transaction()`. Operação atômica é um único comando SQL (CTE).
- **Migrações só aditivas**: coluna nova em tabela existente é nullable ou tem `DEFAULT`. O CI barra (`scripts/fsf/migracoes.mjs`).
- **Toda regra de negócio da spec tem teste de unidade**: a função listada em "Regras de negócio" existe no arquivo citado e tem um `describe("<funcao>")` no `.test.ts` ao lado. O CI barra (`npm run trace`).
- **Dinheiro** em centavos (inteiro). **Datas** em UTC no banco, exibidas em `America/Sao_Paulo`.
- **Mensagens** de erro e validação em PT-BR, no tom do DS.
- **Protótipo sem login fora da produção**: tela interna aberta com `?estado=` mostra a simulação sem login no preview e no app local; em produção, nunca. Veja "Login e modo protótipo", abaixo.

## Login e modo protótipo

A story que cria o login (o proxy em `src/proxy.ts` e a checagem no layout do grupo `src/app/(app)/layout.tsx`) já nasce com o **modo protótipo**: fora da produção, uma tela interna aberta com `?estado=` mostra a simulação do protótipo sem login, com uma pessoa simulada no cabeçalho. É assim que a pessoa revisora abre os links do PR de protótipo no preview da Vercel (que usa o banco de produção: ninguém precisa entrar com um usuário real) e que o `capturas.mjs` fotografa as telas internas. Sem `?estado=`, ou em produção, o login continua obrigatório.

`src/lib/prototipo.ts`:

```ts
// Modo protótipo: fora da produção, tela interna com ?estado= mostra a simulação sem login.
// O proxy apaga o cabeçalho de toda requisição e só o põe de volta nesse caso; o layout só confia nele com o modo permitido.
// As telas simuladas usam só mocks; uma server action chamada daqui continua exigindo sessão.
import type { Pessoa } from "@/lib/types/<dominio>";

export const CABECALHO_PROTOTIPO = "x-<produto>-prototipo";

export const PESSOA_DO_PROTOTIPO: Pessoa = { /* uma pessoa dos mocks, com o papel que vê mais telas */ };

export function prototipoSemLoginPermitido(): boolean {
  return process.env.VERCEL_ENV !== "production";
}
```

`src/proxy.ts` (a barreira cedo, otimista: só olha se há cookie):

```ts
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { CABECALHO_PROTOTIPO, prototipoSemLoginPermitido } from "@/lib/prototipo";

export function proxy(request: NextRequest) {
  const cabecalhos = new Headers(request.headers);
  // Nunca confia no cabeçalho vindo do navegador: só o proxy o põe.
  cabecalhos.delete(CABECALHO_PROTOTIPO);
  if (!getSessionCookie(request)) {
    const prototipo = prototipoSemLoginPermitido() && request.nextUrl.searchParams.has("estado");
    if (!prototipo) return NextResponse.redirect(new URL("/entrar", request.url));
    cabecalhos.set(CABECALHO_PROTOTIPO, "1");
  }
  return NextResponse.next({ request: { headers: cabecalhos } });
}

export const config = {
  // Tudo, menos as telas públicas (entrar, link de e-mail), a API, a vitrine do DS e os arquivos do Next.
  matcher: ["/((?!entrar|api|design|_next|favicon\\.ico|.*\\.(?:svg|png|jpg|ico|webp|woff2?)$).*)"],
};
```

`src/app/(app)/layout.tsx` (a checagem que vale, dentro de `<Suspense>` como todo dado de runtime no Next 16 com Cache Components):

```tsx
async function ShellComSessao({ children }: { children: React.ReactNode }) {
  // O modo vem ANTES da sessão: com a marca, nada de sessão nem banco.
  const prototipo = prototipoSemLoginPermitido() && (await headers()).get(CABECALHO_PROTOTIPO) === "1";
  if (prototipo) return <AppShell pessoa={PESSOA_DO_PROTOTIPO}>{children}</AppShell>;
  const pessoa = await obterPessoaAtual();
  if (!pessoa) redirect("/entrar");
  return <AppShell pessoa={pessoa}>{children}</AppShell>;
}
```

O que não pode se perder:

1. **O proxy apaga o cabeçalho vindo do navegador antes de decidir.** Só ele o põe, e só sem cookie de sessão e com `?estado=`. Sem o `delete`, qualquer um forja a marca.
2. **O layout confere o modo antes de ler a sessão.** Com a marca, ele não chama `obterPessoaAtual()` nem o banco: o `next start` do `capturas.mjs` roda sem o segredo do Better Auth e quebraria ao ler a sessão.
3. **Produção nunca entra no modo** (`VERCEL_ENV=production`): o proxy não marca e o layout não confia na marca, mesmo que ela chegue.
4. **A simulação usa só mocks.** As ações da tela simulada são em memória. Toda server action continua exigindo sessão (lê a pessoa no começo e recusa sem ela): da tela simulada nada é gravado.
5. **Página real confere a sessão antes de ler o banco**, sem contar só com o layout: com a marca e um `?estado=` que a página não conhece, ela segue para o caminho real, e ali `obterPessoaAtual()` sem pessoa não pode mostrar dado nenhum.
6. O teste de aceite de "página interna exige entrada" abre a rota **sem** `?estado=`: continua valendo.

## Padrões desta aplicação

Uma linha por padrão: o que é, onde está o exemplo e a spec que o criou. Ex.: formato de resultado das funções de domínio, como a action avisa a tela depois de escrever (`refresh()` ou `revalidatePath`), de onde vêm os tipos que a tela recebe, como a tela mostra erro de rota (`error.tsx`).

| Padrão | Como é | Exemplo | Desde |
|---|---|---|---|
| Componentes de estado | Carregando, vazio e erro de toda tela usam `src/components/estados/`: `CarregandoLista` (rótulo e quantas linhas), `EstadoVazio` (título, próximo passo e ações em `children`) e `AvisoDeErro` (título, descrição, Tentar de novo). A tela passa textos e ações; formato novo de estado entra nessa pasta primeiro | `src/components/estados/` | setup |
| Erro de rota | `error.tsx` da rota (client component) renderiza `AvisoDeErro` com os textos da área e `onTentarDeNovo={retry}` (`retry()` do Next 16.3+), nunca um link para a mesma URL nem `reset()`. Os textos ficam num `textos.ts` da área, fora de arquivo `"use client"`, para a página usar os mesmos no `?estado=erro` | `src/components/estados/aviso-de-erro.tsx` | setup |
