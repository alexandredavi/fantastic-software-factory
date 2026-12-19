---
name: dev
description: Etapa de desenvolvimento da fábrica. Para uma story com spec técnica aprovada, implementa conforme a seção Técnica (schema e migração, regras de negócio com testes de unidade, server actions, troca dos mocks do protótipo por dados reais), verifica lint/tipos/testes/build e abre o PR da story com "Closes #N". O CI fica vermelho na rastreabilidade até o /fsf:testes. Use quando a pessoa disser "/fsf:dev", "implementar a story #N", ou quando o /fsf:status indicar esta etapa.
argument-hint: "[número da story — padrão: a próxima pronta para dev] [--local] [--pedido] [--achados]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(npm run *) Bash(npx shadcn@4.23.1 add *) Bash(npx shadcn@4.23.1 view *) Bash(npx shadcn@4.23.1 search *) Bash(npx shadcn@4.23.1 info *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) PowerShell(npm run *) PowerShell(npx shadcn@4.23.1 add *) PowerShell(npx shadcn@4.23.1 view *) PowerShell(npx shadcn@4.23.1 search *) PowerShell(npx shadcn@4.23.1 info *) Bash(git rm *) PowerShell(git rm *) Read Write Edit Glob Grep Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) ToolSearch mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD) Bash(npm ci) PowerShell(npm ci) Bash(npx playwright install chromium) PowerShell(npx playwright install chromium) Bash(CI=1 npm run test:e2e) Bash(npm install --ignore-scripts --save-exact *) PowerShell(npm install --ignore-scripts --save-exact *)
---

# /fsf:dev

Você implementa a story **exatamente como a seção Técnica da spec aprovada descreve**, partindo do protótipo, que já é o começo do app. O resultado é **um PR** com `Closes #<n>`. Responda sempre em PT-BR.

Story pedida: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir` (a ferramenta Write já cria as pastas). Comandos compostos pedem aprovação e travam a etapa. Para mudar arquivo, use a ferramenta Edit ou Write, nunca `sed`, `awk` ou redirecionamento. Para apagar um arquivo, use `git rm <caminho>`: é o único comando de remoção liberado (`rm` e `Remove-Item` pedem aprovação). Para ler, listar ou procurar arquivos (inclusive em `node_modules/`), use as ferramentas **Read**, **Glob** e **Grep**: `ls`, `cat`, `find`, `head`, `gh` e `git log` não estão liberados e, no Mr. Whiz, são negados.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

> **Parar sem o PR**: sempre que esta etapa parar antes de abrir o PR (pré-checagem, comando negado, dependência, erro), a resposta final começa com `Parei: <motivo em uma frase>`. No Mr. Whiz (`rodandoNoWhiz: true` no status) ninguém lê a conversa: essa frase vai para o resumo do job, que fica vermelho sem o PR (no Mr. Whiz local, `whizOnde: "local"`, para a sessão que orquestra, que para ali), e o diário é registrado com `--resultado falhou` mesmo numa parada da pré-checagem.

## 0. Pré-checagem

Rode com a ferramenta **Bash**, nesta ordem:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs .
node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .
```

- `sync` com `blocking: true` → mostre o `reason` e pergunte antes de seguir. No Mr. Whiz (`rodandoNoWhiz: true`), não há a quem perguntar: pare com o `reason`.
- **`--pedido` em `$ARGUMENTS`** (o Mr. Whiz atendendo um comentário `/whiz <o que mudar>` no PR de código (`feat/<n>-…`) da story): leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/pedido-no-pr.md` com a ferramenta **Read** e siga-o durante toda a etapa. Ele diz como ir para o PR aberto, ajustar ou voltar a uma etapa já aprovada sem mudar nada em silêncio, e responder em `.fsf/resposta-pedido.md`.
- **`--achados` em `$ARGUMENTS`** (o Mr. Whiz numa rodada de correção dos achados do review no PR `feat/<n>-…`): leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/achados-do-review.md` com a ferramenta **Read** e siga-o durante toda a etapa. Pule o passo 1 (as camadas já estão no PR).
- **`node_modules` deste diretório**: tente ler `node_modules/next/package.json` com **Read**. Se não existir (comum num git worktree), rode `npm ci` com a ferramenta Bash e timeout de 600000 ms antes do passo 1. Lint e typecheck até passam usando o `node_modules` de um diretório pai, mas o `next build` (Turbopack) falha com "Could not find the Next.js package". Se o `npm ci` falhar ou não puder rodar (sem `package-lock.json`, sem rede, comando negado), **não pare**: siga a etapa e trate como "comando negado pelo ambiente" na verificação.
- Story: o número em `$ARGUMENTS`; ou, se o `next.command` for `/fsf:dev <n>`, esse `<n>`; ou, se o `next.command` for `/fsf:deploy`, a primeira story `ready-for-dev` em `stories[]` (e veja a regra do banco em produção, abaixo).
- `next.action` = `wait` para esta story (ou o `next.command` é `/fsf:deploy`, `whiz` é `true`, `rodandoNoWhiz` é `false` e a story está `ready-for-dev`) → **o Mr. Whiz já cuida dela** no GitHub Actions. Sem `--local` em `$ARGUMENTS`, diga isso, mostre o `next.reason` e **pare** (sem diário): rodar aqui ao mesmo tempo duplica o trabalho e os dois brigam pelo mesmo branch. Com `--local` (o Mr. Whiz não rodou ou falhou), siga.
- O `status` da spec dela em `specs[]` (no branch padrão):
  - `spec` → spec técnica aprovada: siga.
  - `backlog` ou `design` → falta etapa anterior. Diga qual (`/fsf:prototipo` ou `/fsf:spec`) e pare.
  - `dev` ou `done` → já implementada. Diga isso e pare.
- **Story que espera outra**: a story tem `espera` em `stories[]` (outra story pronta para dev, ou com o PR de dev aberto, cria a mesma tabela ou o mesmo arquivo de domínio: `espera.em`) → **pare antes do passo 1**, com `Parei: <espera.motivo>.` Rodar as duas ao mesmo tempo faz os dois PRs nascerem em conflito, com duas migrações de mesmo número, e o merge na ordem errada quebra o preview (Lida, #18 e #19). No Mr. Whiz (`rodandoNoWhiz: true`), acrescente `Depois do merge do PR da #<espera.story>, dispare de novo com /fsf:whiz <n>.` e registre o diário com `--resultado falhou`. Fora dele, mostre o motivo e pergunte se a pessoa quer seguir mesmo assim (ela resolve o conflito depois); sem resposta, pare.
- **Banco em produção sem o `/fsf:deploy`**: `artifacts.deploy.merged` é `false` e a story cria schema ou depende de banco em produção (a Técnica tem modelo de dados, tabela, coluna ou migração; ou a story lê ou grava dados reais, inclusive login e sessão) → **pare antes do passo 1**, com `Parei: a #<n> precisa de banco em produção e o /fsf:deploy ainda não foi instalado. Rode /fsf:deploy antes do dev.` (com `artifacts.deploy.pendingPr`: `Mergeie o PR #<m> do /fsf:deploy antes do dev.`). Não crie o banco por conta própria: **nunca pelo *Storage* da Vercel** (*Create Database* → Neon), nem com uma `DATABASE_URL` criada à mão, nem aplicando migração em produção com `npm run db:migrate`. O banco de produção vem da integração **Neon-Managed** que o `/fsf:deploy` guia, a única que apaga sozinha o branch do banco de cada preview, e quem migra é o build da Vercel. Pelo *Storage*, o plano gratuito do Neon (10 branches) acaba depois de alguns PRs e todo preview passa a falhar ("Resource provisioning failed"), como aconteceu no Lida. Story que não toca o banco segue; diga no fim que o `/fsf:deploy` ainda falta.
- Story em `in-review` em `stories[]` → o PR de dev já existe. Para continuar nele: `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to feat/<n>-<slug>`.

Leia com a ferramenta **Read**: a spec inteira (Produto, Design e **Técnica**), `AGENTS.md`, `docs/arquitetura.md` (as camadas e os padrões em vigor), o código do protótipo citado na seção Design, `src/db/schema.ts` e `src/lib/domain/` (o que já existe), e `docs/design/README.md`. Antes de criar uma action, um `error.tsx` ou uma função de domínio, abra um que já exista no produto e siga o mesmo jeito.

**Story que depende de outra**: se a Técnica usa algo que outra story cria (tabela, sessão, arquivo, tipo) e essa story ainda não está implementada (a spec dela não está em `dev` nem `done` em `specs[]`, e o que ela cria não existe no código), pare: diga `Parei: a #<n> depende da #<m>, que ainda não foi implementada. Rode /fsf:dev <m> primeiro.`, com o trecho da Técnica. Não implemente a outra story junto. A exceção é o que a própria Técnica manda criar na falta (ex.: "se ainda não existir, esta story o cria").

**Story que cria o login** (o proxy `src/proxy.ts` e a checagem de sessão no layout do grupo `src/app/(app)/layout.tsx`): implemente junto o **modo protótipo**, seguindo a seção "Login e modo protótipo" de `docs/arquitetura.md`, mesmo que a Técnica não o cite: `src/lib/prototipo.ts`, o proxy que apaga o cabeçalho vindo do navegador antes de decidir e só marca a requisição sem cookie de sessão e com `?estado=`, e o layout que confere o modo **antes** de ler a sessão. Produção (`VERCEL_ENV=production`) nunca entra no modo, e toda server action continua exigindo sessão. Sem isso, a pessoa revisora precisa entrar com um usuário real no preview (que usa o banco de produção) e o `capturas.mjs` não fotografa as telas internas. Se o `docs/arquitetura.md` do produto não tem essa seção (produto montado antes do plugin 0.10.0), leia-a em `${CLAUDE_PLUGIN_ROOT}/templates/arquitetura.md` e acrescente-a ao do produto no mesmo PR. Toda página real que lê o banco confere a sessão antes, sem contar só com o layout (regra 5 da seção).

## 1. Preparar as camadas

Rode com a ferramenta **Bash**, com **timeout de 600000 ms**, porque instala pacotes:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs db
node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs tests
```

O `db` só é necessário se a Técnica tiver modelo de dados. O `tests` vale sempre, porque instala Vitest, Playwright, a rastreabilidade e a checagem de migrações. Os dois são idempotentes. Guarde os `paths` que eles devolvem: vão para o PR. `notes` não vazias → mostre no final.

**Pacote que a Técnica pede e o `ensure` não instala** (ex.: a biblioteca de autenticação da primeira story com login): instale só os que a Técnica cita, um por comando, com versão exata, na Bash com timeout de 600000 ms:

```
npm install --ignore-scripts --save-exact <pacote>@<versão>
```

Sempre com `--ignore-scripts --save-exact`: é a única forma liberada no Mr. Whiz (o token está no ambiente e nenhum script de instalação roda com ele) e o lockfile fica reproduzível. Não use `npm i`, `npm add` nem `npx <pacote>` para instalar. Pacote que só funciona com script de instalação, ou comando negado → pare (`Parei: …`) e diga qual pacote e por quê.

## 2. Implementar, nesta ordem

1. **Schema**: as tabelas da Técnica em `src/db/schema.ts`. Depois rode `npm run db:generate` (timeout de 120000 ms), que cria a migração em `drizzle/`. **Só acrescente** tabelas e colunas, e toda coluna nova em tabela existente é **nullable ou tem DEFAULT** (senão o código anterior, num rollback, quebra ao inserir, e a migração falha numa tabela com dados): renomear ou apagar coluna faz o `drizzle-kit` abrir uma pergunta interativa, que trava aqui. Se a Técnica exigir renomear, crie a coluna nova, migre os dados e deixe a remoção para outra story. Se o comando travar ou perguntar algo, pare e explique.
2. **Regras de negócio** em `src/lib/domain/<dominio>.ts`: funções exportadas que recebem `db: Db` (`import type { Db } from "@/db"`) por parâmetro. **Testes de unidade** ao lado (`<dominio>.test.ts`, Vitest), com `criarDbDeTeste()` de `@/db/testing`: um banco novo por teste, cobrindo as regras e os erros, com **um `describe("<nomeDaFuncao>")` por função** listada em "Regras de negócio" (a rastreabilidade do CI confere).
3. **Server actions** em `src/app/<rota>/actions.ts` (`"use server"`): chamam `getDb()` e a função de domínio, e devolvem erros em PT-BR para a UI mostrar. A action não consulta o banco nem repete uma regra do domínio. Depois de escrever, avise a tela como `docs/arquitetura.md` manda (`refresh()` ou `revalidatePath`).
4. **Troca dos mocks**: as telas do protótipo passam a ler e escrever dados reais, conforme a tabela "Troca dos mocks". Leitura em server component dentro de `<Suspense>` (chame `await connection()` de `next/server` antes de ler o banco). Os **estados reais** substituem o `?estado=`, com os mesmos componentes de `src/components/estados/`: lista vazia = `EstadoVazio`, fallback do Suspense = `CarregandoLista`, `error.tsx` = `AvisoDeErro` com `retry()`. Apague os mocks que ficaram sem uso.
5. Mantenha a UI do protótipo, que já foi aprovada no gate. Mudanças de UI só se a Técnica pedir.

Regras do código:

- Só tokens do DS (a regra `fsf-ds/no-raw-styles` vale). `eslint-disable` não tem efeito em `src/`: se o lint barra, o código muda.
- **Camadas** (a regra `fsf-arch/camadas` vale): o domínio não importa `next`, `react`, `src/app`, `src/components` nem mocks, e não chama `getDb()`; `drizzle-orm` e `@/db/schema` só no domínio e em `src/db` (`import type` para derivar um tipo pode); telas não importam `@/db` e, de `src/app`, só as `actions.ts`.
- **Componentes** (seção "Componentes" de `docs/arquitetura.md`; os lints `fsf-arch/camadas` e `fsf-arch/estados` valem): carregando, vazio e erro só com `src/components/estados/` (nada de `Skeleton` ou `Alert variant="destructive"` na tela); antes de criar um componente, procure em `estados/`, `comum/` e `ui/`; uma área não importa de outra (o que serve a duas sobe para `src/components/comum/` neste PR); componente de `comum/` e `estados/` recebe dados, textos e ações por prop. **Sem `src/components/estados/`** (produto anterior ao plugin 0.14.0): rode `node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs componentes` com a ferramenta Bash antes de trocar os estados.
- Componente do shadcn cuja API você não conhece de cor:
  - já instalado: leia `src/components/ui/<nome>.tsx` com **Read**;
  - ainda não instalado: use `npx shadcn@4.23.1 view <nome>` antes do `add`;
  - para achar um no catálogo: `npx shadcn@4.23.1 search @shadcn -q <termo> --json`.

  Rode na Bash, com timeout de 120000 ms.
- Sem `any`. Os tipos de dados vêm do schema (`typeof tabela.$inferSelect`) ou do tipo que `docs/arquitetura.md` define para a tela.
- **Padrões**: siga `docs/arquitetura.md` e o código que já existe. Fazer a mesma coisa de outro jeito é divergência da Técnica (veja o passo 4).
- **Sem `db.transaction()`**: o Neon via HTTP não tem, e o banco local também a bloqueia. Operação atômica é um único comando SQL (CTE).
- Não escreva os testes de aceite (`e2e/`): isso é do `/fsf:testes`.

## 3. Verificar

Antes, no frontmatter da spec, troque `status: spec` por `status: dev`: o `trace` só confere as regras de specs em `dev` ou `done`, e com a spec ainda em `spec` ele responde "nada exigido" e a checagem das regras passa vazia. Depois rode com a ferramenta **Bash**:

```
npm run lint
npm run typecheck
npm run test
npm run build
npm run migracoes
npm run trace
```

Os cinco primeiros precisam passar. Corrija e rode de novo. Para rodar só um arquivo de teste de unidade, use `npm run test -- <arquivo>` (chamar o vitest pelo npx pede aprovação e, no Mr. Whiz, é negado). O `trace` ainda falha nos ACs desta story (os testes de aceite são do `/fsf:testes`), mas **não pode mostrar nenhuma linha `✖ regra …`**: cada regra da spec precisa existir no arquivo citado, com `describe("<funcao>")` no teste ao lado.

**Testes de aceite das stories anteriores**: trocar mocks por dados reais quebra fácil o que já estava aprovado, e o CI do PR roda esses testes. Se existe algum `e2e/*.spec.ts`, rode depois do `build` (timeout de 600000 ms; o primeiro `install` baixa o Chromium):

```
npx playwright install chromium
CI=1 npm run test:e2e
```

Precisam passar. O `CI=1` faz o Playwright usar `next start` (o build acima), como no CI; com `next dev` há falha falsa por corrida (ex.: `page.reload()` antes de a action gravar). Teste que quebrou é regressão desta story: corrija o código do app, não o teste. A única exceção é o ajuste que a spec decidiu em Decisões (vindo de "Ajuste de teste para a spec técnica"): mude só aquela asserção, para conferir o que o AC antigo diz no elemento de que ele fala, e cite o ajuste no resumo do PR. No GitHub Actions (Mr. Whiz) o `CI` já vem definido: rode `npm run test:e2e` sem o prefixo. Se o ambiente negar o `install` ou os testes, siga e diga no resumo que os testes de aceite antigos ficam para o CI do PR.

## 4. Marcar a spec e abrir o PR

1. A spec já está em `status: dev` (passo 3). Se a implementação precisou divergir da Técnica, acrescente ao fim da seção uma subseção `### Notas de implementação` com o que mudou e por quê. Se uma regra mudou de nome ou de arquivo, corrija também a linha dela em "Regras de negócio" (é o que a rastreabilidade lê). Se a divergência cria ou muda um padrão de código, atualize a linha em `docs/arquitetura.md`.
2. Rode:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs --stage dev --branch feat/<n>-<slug> --closes <n> --allow-missing --title "feat(#<n>): <título da story>" --paths src,drizzle,e2e,scripts,<caminho da spec>,docs/arquitetura.md,eslint-rules,eslint.config.mjs,package.json,package-lock.json,next.config.ts,drizzle.config.ts,vitest.config.ts,playwright.config.ts,.github,.gitignore --summary "<resumo sem aspas duplas, crases nem $: tabelas, regras, actions, mocks trocados, testes de unidade>"
```

Leia o JSON: `opened: true` → link. `opened: false` → `reason`. `ok: false` → `error`.

Com `opened: false` e `committed: false` porque o branch já existe no GitHub (outra execução chegou antes, com o `url` do PR quando houver): **não force nada** e não abra outro PR. Diga que o trabalho já está lá, mostre o link e sugira comparar com o que foi feito aqui. Seu código fica no working tree, sem commit, para a pessoa decidir.

**Auto-fix:** com `opened: true`, leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/auto-fix.md` com a ferramenta **Read** e siga: ele liga o Auto-fix do app desktop do Claude Code neste PR (fora do app, só uma linha avisando que não está disponível) e diz o que fazer quando o app avisar de CI vermelho ou comentário.

## 5. Fechar

Antes de responder, registre o **Diário da execução** (última seção deste arquivo).

Responda curto:

- O que foi implementado (tabelas, regras, actions, telas ligadas a dados reais)
- Testes de unidade: quantos e o que cobrem
- Link do PR e: "**O CI deste PR vai falhar na rastreabilidade**: a story está em dev e os critérios de aceite ainda não têm teste. É de propósito, a fábrica não deixa código sem teste de aceite passar. Rode `/fsf:testes <n>`."

Não rode a próxima etapa.

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por comando negado, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior) **fora do Mr. Whiz**: no Mr. Whiz (`rodandoNoWhiz: true`) registre também essa parada, com `--resultado falhou`, porque é o único rastro dela além do resumo do job. O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa dev --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
