---
name: spec
description: Etapa de spec técnica da fábrica. Para uma story com protótipo aprovado, escreve a seção Técnica da spec (modelo de dados, regras de negócio, contratos, troca dos mocks, estados reais, plano de testes por critério de aceite) e abre o PR de gate (o merge aplica spec:approved e ready-for-dev). Use quando a pessoa disser "/fsf:spec", "escrever a spec técnica da story #N", "desenhar a implementação", ou quando o /fsf:status indicar esta etapa.
argument-hint: "[número da story — padrão: a próxima com protótipo aprovado] [--pedido] [--achados]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/spec-check.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/spec-check.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Read Write Edit Glob Grep AskUserQuestion Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) ToolSearch mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD)
---

# /fsf:spec

Você desenha **como** a story será implementada, a partir do que o protótipo aprovado mostra que ela **faz**. O resultado é a seção `## Técnica` da spec, aprovada por **um PR**. Você não escreve código de produção nesta etapa. Responda sempre em PT-BR.

Story pedida: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir`. Comandos compostos pedem aprovação e travam a etapa. Para mudar arquivo, use a ferramenta Edit ou Write, nunca `sed`, `awk` ou redirecionamento.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

## 0. Pré-checagem

Rode com a ferramenta **Bash**, nesta ordem:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs .
node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .
```

- `sync` com `blocking: true` → mostre o `reason` e pergunte antes de seguir. No Mr. Whiz (`rodandoNoWhiz: true`), não há a quem perguntar: pare com o `reason` (registre o diário com `--resultado falhou`).
- Story: o número em `$ARGUMENTS`; ou, se o `next.command` for `/fsf:spec <n>`, esse `<n>`.
- `next.action` = `wait` para esta story → **o Mr. Whiz já escreve esta spec** no GitHub Actions. Sem `--local` em `$ARGUMENTS`, diga isso, mostre o `next.reason` e **pare** (sem diário): rodar aqui ao mesmo tempo duplica o trabalho e os dois brigam pelo mesmo branch. Com `--local` (o Mr. Whiz não rodou ou falhou), siga.
- `rodandoNoWhiz: true` → esta execução é o Mr. Whiz, no GitHub Actions ou nesta máquina (`whizOnde: "local"`, um subagente do `/fsf:whiz local`): siga a seção **Sem como perguntar** abaixo durante toda a etapa.
- **`--pedido` em `$ARGUMENTS`** (o Mr. Whiz atendendo um comentário `/whiz <o que mudar>` no PR da spec (`docs/spec-<n>-…`) da story): leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/pedido-no-pr.md` com a ferramenta **Read** e siga-o durante toda a etapa. Ele diz como ir para o PR aberto, ajustar ou voltar a uma etapa já aprovada sem mudar nada em silêncio, e responder em `.fsf/resposta-pedido.md`.
- **`--achados` em `$ARGUMENTS`** (o Mr. Whiz numa rodada de correção dos ❌ do parecer no PR da spec): leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/achados-do-review.md` com a ferramenta **Read** e siga-o durante toda a etapa, no lugar das regras abaixo sobre a spec já em review.
- Em `specs[]`, encontre a spec da story. O `status` dela (no branch padrão) diz o que já foi aprovado:
  - `design` → protótipo aprovado: siga.
  - `backlog` → falta o protótipo. Diga para rodar `/fsf:prototipo <n>` e pare.
  - `spec`, `dev` ou `done` → esta etapa já passou. Diga isso e pare.
- Se a story estiver em `spec-review` em `stories[]` → já há PR aberto. Para revisar: `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to docs/spec-<n>-<slug>`, ajuste e rode o passo 4 de novo.

### Sem como perguntar (o Mr. Whiz)

No Mr. Whiz (`rodandoNoWhiz: true`) ninguém responde. Vale o mesmo num modo não interativo, ou quando a ferramenta AskUserQuestion falha. **Não pergunte nada** à pessoa, nem com a ferramenta nem no texto, e não espere resposta: **não pare**. É o mesmo jeito do `/fsf:dev` no Mr. Whiz, que vai até o fim sozinho, e o gate continua humano, porque o PR da spec só entra com o merge da pessoa.

- Toda escolha que você perguntaria (modelo de dados, nome ou formato de um contrato, arredondamento, limite, o que fazer com um dado antigo, um estado adiado) segue **a sua recomendação**, a que mais respeita o PRD, o protótipo aprovado e os padrões de `docs/arquitetura.md`.
- Cada uma vira uma linha em **Decisões e riscos** com a marca `(escolha do Mr. Whiz)`: `- <decisão> (escolha do Mr. Whiz) — <motivo>; alternativa: <a outra opção e o que mudaria>`. A marca diz à pessoa e ao parecer do `/fsf:review` o que ninguém confirmou. Escolha que só segue o padrão de `docs/arquitetura.md` não leva a marca.
- No `--summary` do gate, diga quantas escolhas do Mr. Whiz a spec tem (ex.: `3 escolhas do Mr. Whiz em Decisões e riscos`).
- Se faltar informação que nenhuma recomendação cobre (o PRD e o protótipo se contradizem, por exemplo), escolha o caminho mais conservador, registre como `(escolha do Mr. Whiz)` e abra o PR do mesmo jeito: a pessoa decide no merge.

Leia com a ferramenta **Read**:

- A spec inteira (Produto e Design).
- `docs/product/prd.md` (regras de negócio da capacidade).
- O código do protótipo citado na seção Design: rotas, `src/lib/types/*` e `src/lib/mocks/*`.
- `src/db/schema.ts`, se já existir, e a seção Técnica das outras specs com status `spec`, `dev` ou `done`, para manter o modelo de dados coerente entre stories.
- `docs/arquitetura.md`: as camadas e os **padrões em vigor** no código (formato de resultado do domínio, como a action avisa a tela, de onde vêm os tipos, como a tela mostra erro) e a seção **Componentes** (onde mora cada componente e as regras de reuso).
- `src/components/estados/` e `src/components/comum/`, se existirem: os componentes genéricos que as telas reais vão usar. Produto de antes do plugin 0.14.0 não tem essas pastas: siga o estado de erro e de vazio das telas reais que já existem (ex.: a spec mais recente em `dev` ou `done`) e escreva na tabela "Estados reais" que o `/fsf:dev` cria os componentes de estado (`ensure.mjs componentes`).
- `AGENTS.md` (regras da versão do Next instalada).

## 1. Desenhar

A arquitetura da fábrica (não mude sem registrar em "Decisões"):

- **Next.js 16 App Router** com Cache Components: leitura de dados em server components dentro de `<Suspense>`; escrita por **server actions** (`src/app/<rota>/actions.ts`).
- **Banco:** Drizzle + Postgres. Em dev, testes e CI é o PGlite, em memória; em preview e produção é o Neon. O schema fica em `src/db/schema.ts` e as migrações são geradas por `npm run db:generate`.
- **Regras de negócio** em funções puras de `src/lib/domain/<dominio>.ts` que **recebem o `db` por parâmetro**. É isso que permite testar cada regra com um banco em memória (Vitest).
- **Sem transações**: em produção o banco é o Neon via HTTP, que não tem `db.transaction()` (o banco local também a bloqueia, para os testes pegarem). Operações que precisam ser atômicas viram **um único comando SQL** (ex.: CTE com `DELETE … RETURNING` seguido de `INSERT`). Descreva isso nas Regras de negócio.
- **Valores em dinheiro** em centavos (inteiro). **Datas** em UTC no banco, exibidas em `America/Sao_Paulo`.
- **Mensagens** de erro e validação em PT-BR, no tom do DS.

As camadas são impostas pelo lint (`fsf-arch/camadas`, e um `eslint-disable` não tem efeito em `src/`): o domínio não importa `next`, `react`, rotas nem telas, e só recebe o `db` por parâmetro; `drizzle-orm` e `@/db/schema` só aparecem no domínio e em `src/db`. Portanto **toda consulta ao banco é uma função de domínio**, inclusive a leitura de uma tela. Desenhe assim, ou o dev não passa no lint.

**Estados e componentes:** os estados reais usam `src/components/estados/` (vazio = `EstadoVazio`, carregando = `CarregandoLista` no fallback do Suspense, erro = `AvisoDeErro` no `error.tsx`); a tabela "Estados reais" diz qual componente e quais textos. Estado num formato que não existe vira um componente novo em `src/components/estados/`, listado em "Decisões e riscos". Uma peça da tela que outra área já tem, ou vai ter nesta story, vai para `src/components/comum/`: diga isso em "Decisões e riscos".

**Siga os padrões de `docs/arquitetura.md`.** Fazer a mesma coisa de outro jeito cria dois padrões no código. Se o jeito novo for melhor, a decisão vai para "Decisões e riscos" **e** troca a linha em `docs/arquitetura.md`, dizendo o que muda no código antigo.

## 2. Escrever a seção Técnica

Troque o conteúdo de `## Técnica` (o comentário e o `_Pendente._`) por:

```
### Visão geral
<3 a 5 linhas: o que muda no sistema para esta story existir de verdade>

### Modelo de dados
| Tabela | Coluna | Tipo | Regras |
|---|---|---|---|
<marque (nova) ou (existente) em cada tabela; relacionamentos, índices e restrições (únicos, not null, check)>

### Regras de negócio
- `nomeDaFuncao(db, …)` em `src/lib/domain/<dominio>.ts` — <regra> (AC-<n>.<k>)

### Contratos
- **Leitura:** <função de domínio> → <componente/rota>
- **Server action** `nome(input)` → <resultado> · erros: <mensagens>

### Troca dos mocks
| Mock do protótipo | Vira |
|---|---|

### Estados reais
| Estado | Como aparece com dados reais |
|---|---|
| Vazio | <consulta sem resultados> → `EstadoVazio` (<título e ação>) |
| Carregando | <fallback do Suspense> → `CarregandoLista` |
| Erro | <error.tsx da rota com `AvisoDeErro` / mensagem da action> |

### Plano de testes
| AC | Teste de aceite (`e2e/<n>-<slug>.spec.ts`) | Como preparar o "Dado" | Unidade (Vitest) |
|---|---|---|---|
<todo AC tem uma linha. Preparação: pela própria UI (ex.: cadastrar o projeto antes) ou com o relógio do Playwright (page.clock) para tempo **do navegador**. O page.clock NÃO alcança o servidor: regra de tempo calculada no servidor (virada do dia, prazos) é verificada em teste de unidade com horário fixo, e o teste de aceite usa a hora real. O banco é zerado antes de cada teste. Nada de acesso direto ao banco nos testes de aceite.>

### Decisões e riscos
- <decisão> — <motivo>
```

Regras:

- **Todo AC** aparece no Plano de testes.
- A seção Design tem **"Ajuste de teste para a spec técnica"** (o protótipo achou um teste de aceite mais rígido que o AC dele e mostrou a novidade só com `?estado=`) → decida aqui: em Decisões, diga qual asserção do `e2e/` muda, para conferir o que o AC antigo diz no elemento de que ele fala (sem `page.locator("body")` nem `expect(await x.innerText())`, que o lint `fsf-arch/aceite` barra), e que a novidade passa a valer na tela real. O /fsf:dev ajusta o teste e a tela no mesmo PR.
- **Regras de negócio** sempre no formato `` `nomeDaFuncao(db, …)` em `src/lib/domain/<dominio>.ts` ``: com a story em dev, a rastreabilidade do CI (`npm run trace`) confere que cada função citada assim existe nesse arquivo e tem um `describe("nomeDaFuncao")` no `<dominio>.test.ts` ao lado. Arquivo que não é do domínio (texto fixo de tela, sessão) se cita sem os parênteses da função. Uma função de domínio **sem banco** (ex.: normalizar ou validar um texto que a tela também usa) leva a marca `(pura)` logo depois do arquivo: `` `normalizarTexto(texto)` em `src/lib/domain/<dominio>.ts` (pura) — <regra> (AC-<n>.<k>) ``. O `spec-check` aceita a marca com um aviso para o revisor; sem ela, toda função citada precisa receber o `db` primeiro. Não use a marca em função que consulta o banco.
- **Story que depende de outra ainda não implementada** (ex.: o timer precisa de projetos): **não redefina** a tabela, o arquivo de domínio nem as funções que a outra story cria, nem com "se ainda não existir, esta story cria". Cite pelo nome e escreva em Decisões `Depende da #<m>, que cria <tabela ou arquivo>`, com como o teste prepara esses dados. O `/fsf:dev` para até a #<m> estar implementada e, com as duas prontas para dev ao mesmo tempo, roda primeiro a de número menor (o `status.mjs` marca a outra com `espera`). Duas specs que criam a mesma tabela geram duas migrações de mesmo número e PRs em conflito: no Lida, a #18 e a #19 (mesma tela, mesma tabela `valor_hora`) custaram três rodadas e o preview quebrado. Cite a outra story pelo número (`#<m>`), nunca os ACs dela (`AC-<m>.<k>`): o `spec-check` só aceita na Técnica os ACs desta story.
- Sem código de produção. Trechos de código só se uma assinatura precisar ficar inequívoca.
- **Story sem dados** (conteúdo fixo: privacidade, termos, ajuda): mantenha os títulos e preencha cada subseção que não se aplica com uma linha `Não se aplica: <motivo>`, sem tabela vazia nem `—`. Em **Regras de negócio**, liste cada afirmação do texto e o arquivo de código que a sustenta (ex.: `src/lib/sessao.ts`). Em **Estados reais**, só os que existem (ex.: o `error.tsx` da rota); o resto é "não se aplica".
- No frontmatter da spec, troque `status: design` por `status: spec`.
- **`docs/arquitetura.md`**: toda decisão desta spec que cria ou muda um padrão de código (algo que a próxima story vai repetir) vira uma linha em "Padrões desta aplicação": o que é, o arquivo de exemplo (o que esta story vai criar) e `#<n>` na coluna "Desde". As linhas "Componentes de estado" e "Erro de rota" já vêm do setup: siga-as; mude só com uma decisão registrada.

## 3. Conferir

Releia: todo AC tem linha no Plano de testes? Toda regra de negócio aponta para um AC e está no formato que a rastreabilidade lê? O modelo de dados é coerente com as outras specs? A spec segue os padrões de `docs/arquitetura.md`, e todo padrão novo está lá? Todo estado usa `src/components/estados/`, e nenhuma tela reimplementa um componente que já existe? Toda consulta ao banco é uma função de domínio? Se houver lacuna, volte ao passo 2.

Depois, rode a verificação determinística (a mesma que o gate põe no PR):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/spec-check.mjs <caminho da spec>
```

Com `aprovadas: false`, corrija cada item com `ok: false` (o `detalhe` diz o quê) e rode de novo, até duas rodadas. Se algo continuar reprovado por uma escolha deliberada, explique no `--summary` do gate: a pessoa vai ver o ❌ no PR.

## 4. Abrir o gate

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs --stage spec --branch docs/spec-<n>-<slug> --stories <n> --title "docs(spec): #<n> <título da story>" --paths <caminho da spec>,docs/arquitetura.md --summary "<resumo sem aspas duplas, crases nem $: tabelas novas, regras, quantos ACs no plano de testes>"
```

Leia o JSON: `opened: true` → link. `opened: false` → `reason`. `ok: false` → `error`. O `verificacao` diz se a spec passou no que a máquina confere (`aprovadas`) e o que reprovou (`reprovados`); o corpo do PR mostra a mesma tabela.

**Auto-fix:** com `opened: true`, leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/auto-fix.md` com a ferramenta **Read** e siga: ele liga o Auto-fix do app desktop do Claude Code neste PR (fora do app, só uma linha avisando que não está disponível) e diz o que fazer quando o app avisar de CI vermelho ou comentário.

## 5. Fechar

Antes de responder, registre o **Diário da execução** (última seção deste arquivo).

Responda curto:

- Tabelas novas e alteradas, regras de negócio e server actions
- Decisões relevantes e os padrões novos ou trocados em `docs/arquitetura.md`
- A verificação automática: "passou em tudo o que a máquina confere" ou os itens reprovados
- Link do PR e: "**Revise e mergeie o PR. O merge é o gate**, e a story fica `ready-for-dev`. Para um parecer da IA sobre o que pede julgamento, rode `/fsf:review <PR>` numa sessão nova antes de decidir. Depois do merge, rode `/fsf:dev <n>`." Com o Mr. Whiz instalado (`whiz: true` no status), troque as duas últimas frases por: "O Mr. Whiz dá o parecer no PR e, depois do seu merge, roda o dev sozinho."
- No Mr. Whiz (`rodandoNoWhiz: true`): liste as escolhas marcadas `(escolha do Mr. Whiz)` e termine com "O parecer vem a seguir, no mesmo job. **O merge do PR da spec é da pessoa**: o Mr. Whiz nunca o mergeia."

Não rode a próxima etapa.

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior). O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa spec --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
