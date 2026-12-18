---
name: whiz
description: Mr. Whiz, o piloto automático da Fantastic Software Factory (episódio 12). Instala no produto um workflow do GitHub Actions que, quando o protótipo de uma story é aprovado, escreve a spec técnica e dá o parecer no PR da spec (o merge dele continua da pessoa), e, quando a spec é aprovada, roda sozinho /fsf:dev → /fsf:testes → /fsf:review, cada etapa numa sessão nova do Claude Code, e, quando o review aponta Bloqueia ou Importante, corrige no mesmo PR e revisa de novo (até 2 rodadas) antes de parar no comentário de review do PR. Com a variável FSF_AUTOMERGE=dev, o próprio Mr. Whiz mergeia o PR quando o review não aponta bloqueio e o CI está verde. Atende pedidos de mudança comentados no PR (`/whiz <o que mudar>` num PR de protótipo, spec ou código), voltando à etapa já aprovada quando o pedido muda o que ela aprovou, sem mergear. Também roda localmente, nesta máquina (`/fsf:whiz local <n>`): cada etapa num subagente de contexto zerado, a spec e o parecer ou dev → testes → CI → review, e trabalha nos achados do review (até 2 rodadas) antes de parar; o merge continua da pessoa, ou só com `--automerge`. Também dispara o Mr. Whiz (dev, spec ou só o review de novo) para uma story à mão e mostra as execuções. Use quando a pessoa disser "/fsf:whiz", "ligar o Mr. Whiz", "como peço uma mudança no PR", "ligar o piloto automático", "/fsf:piloto", "rodar a story #N no Actions", "rodar o Mr. Whiz local", "dev, testes e review juntos aqui", ou no episódio 12.
argument-hint: "[número da story para disparar | <número> review | local <número> [review] [--automerge] | status] — padrão: instalar/verificar"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs *) Bash(gh workflow run fsf-whiz.yml *) Bash(gh run list *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs *) PowerShell(gh workflow run fsf-whiz.yml *) PowerShell(gh run list *) Read Glob Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) Write ToolSearch Agent Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs *) Bash(gh pr checks *) PowerShell(gh pr checks *) mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD)
---

# /fsf:whiz

Você liga (ou dispara) o Mr. Whiz. Depois que o protótipo de uma story é aprovado, o GitHub Actions escreve a spec técnica e dá o parecer no PR dela; **o merge do PR da spec é sempre da pessoa** (é o gate, e o Mr. Whiz nunca o mergeia). Depois que a spec é aprovada, o Actions faz dev, testes de aceite e review sozinho. Cada etapa roda numa **sessão nova** do Claude Code. **O review do PR de código é do Mr. Whiz**: ninguém precisa rodar o `/fsf:review` à mão. O merge é da pessoa ou, com o merge automático ligado (`FSF_AUTOMERGE=dev`), do próprio Mr. Whiz. Responda sempre em PT-BR.

Pedido: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir`.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`). Se um script da fábrica falhar, mostre o erro e pare.

## Pedir uma mudança por comentário

Com o Mr. Whiz instalado (v11 ou mais nova), **quem tem escrita no repo** pede uma mudança direto no GitHub, sem abrir o Claude: um comentário no PR aberto da story que **começa com** `/whiz`, seguido do que mudar. Vale no PR (conversa) e numa linha do diff (*Files changed*).

```
/whiz o botão Salvar deveria dizer Guardar, como no resto do app
```

| PR | O que o Mr. Whiz roda |
|---|---|
| `design/<n>-…` (protótipo) | `/fsf:prototipo <n> --pedido`: ajusta as telas e a seção Design, refaz as capturas |
| `docs/spec-<n>-…` (spec) | `/fsf:spec <n> --pedido` e o parecer de novo |
| `feat/<n>-…` (código) | `/fsf:dev <n> --pedido`, `/fsf:testes <n>`, espera o CI e o review de novo |

- Ele reage com 👀 quando começa e responde no PR no fim: o que mudou, a etapa revisitada (se houve), testes, review e merge, ou o erro e o motivo. Push no mesmo branch, nunca outro PR.
- **Pedido que muda o que já foi aprovado** (outra tela, outra regra, um campo novo, um AC mudado): o Mr. Whiz volta à etapa **no mesmo PR**. Atualiza a seção da spec (Produto, Design ou Técnica) e as telas, registra cada mudança em `### Alterações depois da aprovação` no fim da spec, ajusta o código e os testes, e o review avisa no topo que **o merge aprova também essa mudança** (mudança na spec fora dessa lista é Bloqueia). Com uma alteração nova, o merge automático não roda: **o merge é seu**. AC mudado mantém o ID; AC novo ganha o próximo número; a issue da story só muda **no merge** (o `fsf-gates` v2 troca a lista de critérios pela da spec e comenta na issue o que mudou).
- Pedido ambíguo ou de outra story: nada muda no PR, e a resposta diz por quê (ou pergunta). Responda com outro `/whiz`.
- Ignorado: comentário que não começa com `/whiz`, de bot, de quem não é OWNER, MEMBER ou COLLABORATOR, ou em PR de fork. PR fechado, branch fora da fábrica ou `/whiz` sem texto recebem uma resposta dizendo isso.
- Um pedido de cada vez por PR: o segundo espera o primeiro. O GitHub guarda só um na fila: um terceiro pedido, com um rodando e outro esperando, cancela o que esperava (ele fica sem o 👀; comente de novo).
- Nunca mergeia por causa de um pedido. Com `FSF_AUTOMERGE=dev`, o PR de código segue as regras de sempre (review deste job sem bloqueio, CI verde, sem `fsf:segurar`) e, além delas, nenhuma alteração depois da aprovação nova.
- O texto do comentário vai para o modelo como o pedido da pessoa, num arquivo; nunca passa pelo shell. O pedido não muda as regras: o Mr. Whiz não mexe em workflows, segredos nem em outra story por causa dele.

Sem o Actions, `/fsf:whiz local <n>` faz o ciclo inteiro nesta máquina (seção abaixo). Fora do GitHub, o mesmo ajuste é `/fsf:dev <n>` (ou `/fsf:prototipo`, `/fsf:spec`) numa sessão local, com o Auto-fix do app desktop.

## `local <número> [--automerge]` — o Mr. Whiz nesta máquina

O mesmo piloto automático, sem o GitHub Actions: **esta sessão orquestra** e cada etapa roda num **subagente de contexto zerado** (ferramenta **Agent**, tipo `general-purpose`), um de cada vez. O review continua independente: o subagente do review não viu o código nem a spec serem escritos. As etapas sabem que ninguém responde pelo `.fsf/whiz-local.json`: com ele ativo, o `status.mjs` devolve `rodandoNoWhiz: true` e `whizOnde: "local"`, e elas seguem sozinhas, como no Actions. **O merge é da pessoa**. Com `--automerge`, só o PR de código é mergeado, pelas mesmas travas do Actions. O PR da spec nunca é mergeado pelo Mr. Whiz.

Use quando o Mr. Whiz do Actions não está instalado, não tem credencial ou falhou, ou quando a pessoa prefere rodar aqui. Os subagentes usam as permissões desta sessão. Para rodar sem pedidos de aprovação no meio, a sessão precisa estar num modo que libere edição e os comandos das etapas (ex.: o modo automático do app). Diga isso antes de começar.

### 1. Pré-checagem

1. `node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .`. Escolha a etapa pela story em `stories[]`:
   - `design-approved` (ou `status: design` em `specs[]`) → **etapa spec**;
   - `ready-for-dev` (ou `status: spec` em `specs[]`) → **etapa dev**;
   - `in-review` com `pr` → diga que o PR de código já existe e que `/fsf:whiz local <n> review` revisa de novo e trabalha nos achados (vá para o passo 4 da etapa dev, com o `pr`). `spec-review` → o PR da spec espera o merge da pessoa: pare.
   - outra → diga qual etapa falta e pare.
2. `whiz` é `true` → rode `gh run list --workflow fsf-whiz.yml --limit 5`. Uma execução `in_progress` ou `queued` → **pare**: o Mr. Whiz do Actions já está rodando, e os dois brigariam pelo mesmo branch.
3. Etapa dev: `artifacts.deploy.merged` é `false` e a story cria schema ou depende de banco em produção → pare, como em `<número>` abaixo.
4. `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs iniciar --story <n> --etapa <dev|spec>`, com `--automerge` só se a pessoa pediu. `ok: false` → mostre o `error` e pare.

### 2. Como chamar cada etapa

Para cada etapa, chame a ferramenta **Agent** (`subagent_type: general-purpose`) e **espere o resultado** antes da próxima. Nunca rode dois subagentes ao mesmo tempo. O prompt de cada um:

```
Você é o Mr. Whiz local da Fantastic Software Factory, no repo deste diretório. Rode a skill fsf:<etapa> com os argumentos `<args>` pela ferramenta Skill. Se a ferramenta Skill não existir, leia ${CLAUDE_PLUGIN_ROOT}/skills/<etapa>/SKILL.md com Read e siga-o, trocando ${CLAUDE_PLUGIN_ROOT} por esse caminho e $ARGUMENTS por `<args>`.
Ninguém responde: o status.mjs mostra rodandoNoWhiz: true e whizOnde: "local". Não pergunte nada; siga as regras da skill para o Mr. Whiz. Um comando por chamada, sem cd nem &&; para apagar, só git rm. Nunca mergeie.
<instrução extra da etapa, se houver>
Termine com uma linha: RESULTADO: ok <url do PR> | RESULTADO: parei <motivo>.
```

Depois de cada subagente, **confira no `status.mjs`** em vez de confiar só no RESULTADO. Se a etapa não deixou o que devia (o PR, os testes, o review), rode `whiz-local.mjs encerrar`, diga `Parei: <motivo>` com a última mensagem do subagente e vá ao fechamento.

### 3. Etapa spec

1. Subagente `fsf:spec`, args `<n>`. Confira: a story em `spec-review` com `pr`.
2. `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs review`, e então o subagente `fsf:review`, args `<pr da spec>` (o parecer).
3. **Trabalhar nos achados do parecer** (até 2 rodadas): leia `.fsf/parecer-<pr>.md` com **Read**. Com algum ❌ no checklist, grave o conteúdo dele em `.fsf/achados.md` com **Write** e chame o subagente `fsf:spec`, args `<n> --achados` (a skill segue `instrucoes/achados-do-review.md`: corrige os ❌ no mesmo PR e nunca decide o que está em "O que só você decide"). Depois, o review de novo (passo 2). Sem ❌, siga.
4. Pare aqui: **o merge do PR da spec é da pessoa.**

### 4. Etapa dev

1. Subagente `fsf:dev`, args `<n>`. Confira: a story em `in-review` com `pr`.
2. Subagente `fsf:testes`, args `<n>`. Confira: `acceptanceTests: true` na story.
3. **Esperar o CI**: `gh pr checks <pr> --watch --interval 30`, com timeout de 600000 ms. Se o tempo acabar com checks pendentes, rode de novo (no máximo 3 vezes). CI vermelho não para o fluxo: o review relata.
4. `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs review`, e então o subagente `fsf:review`, args `<pr>`.
5. **Trabalhar nos achados** (até 2 rodadas): leia `.fsf/review-<pr>.md` com **Read**. Com achado **Bloqueia** ou **Importante**, ou `bloqueia=sim` no marcador final, grave o conteúdo dele em `.fsf/achados.md` com **Write** e chame o subagente `fsf:dev`, args `<n> --achados` (a skill segue `instrucoes/achados-do-review.md`: corrige no mesmo PR, sem mudar o que a spec aprovou, e diz o que ficou). Depois rode de novo os passos 2 a 4 (testes, CI e review). Sem Bloqueia nem Importante, siga. Depois de 2 rodadas com achados, pare e diga o que ficou: o próximo passo é da pessoa. É o mesmo critério do Mr. Whiz no Actions (v12).
6. `--automerge` pedido: `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs merge --pr <pr>`. Ele mergeia só com o review deste ciclo sem bloqueio para o commit atual, o CI desse commit verde, o PR aberto e sem `fsf:segurar`, e sem "Alterações depois da aprovação" novas. Mostre o `texto`. Você nunca roda `gh pr merge`.

### 5. Fechar

1. `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-local.mjs encerrar` (sempre, inclusive depois de uma parada).
2. PR de código aberto e não mergeado → leia o `instrucoes/auto-fix.md` do plugin (o mesmo do **Auto-fix** em "Padrão", abaixo) com **Read** e ligue o Auto-fix nele por esta sessão.
3. Registre o **Diário da execução** com `--etapa whiz` (cada subagente já registrou o da sua etapa).
4. Responda curto: a tabela das etapas (spec ou dev, testes, CI, review e cada rodada de achados) com ✅/❌, o link do PR e do review, os achados que ficaram e de quem é o próximo passo. O merge é da pessoa, salvo o que o `merge` devolveu.

## `status` — ver as execuções

Rode `gh run list --workflow fsf-whiz.yml --limit 5` e mostre uma tabela: story (do título), estado, há quanto tempo e link. Pare aqui.

## `<número> review` — revisar de novo o PR da story

Depois de uma correção no PR (um "Bloqueia" corrigido, ou o PR mudou depois do review), o review roda de novo no Actions, numa sessão sem contexto de quem escreveu, e com o merge automático ligado ele mergeia. Vale também para o PR da spec: o parecer é refeito, e o merge continua da pessoa.

1. `node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .`: a story precisa estar `in-review` (PR de código) ou `spec-review` (PR da spec) em `stories[]`, com `pr`. Se não estiver, diga o estágio dela e pare.
2. `in-review`: `gh workflow run fsf-whiz.yml -f story=<número> -f somente_review=true`. `spec-review`: `gh workflow run fsf-whiz.yml -f story=<número> -f etapa=spec -f somente_review=true`.
3. `gh run list --workflow fsf-whiz.yml --limit 1`: mostre o link da execução.

Pare aqui.

## `<número> spec` — escrever a spec no Actions

Para quando o Mr. Whiz não rodou a spec sozinho (`FSF_WHIZ_SPEC=manual` ou uma falha).

1. `node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .`: a story precisa estar `design-approved` em `stories[]`, ou ter `status: design` em `specs[]`. Se não estiver, diga qual etapa falta (ou que a spec já passou) e pare.
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs .`: se `main-exige-pr` ou `sem-bypass` falharem, **não dispare**. Explique o risco e o `comoCorrigir`.
2. `gh workflow run fsf-whiz.yml -f story=<número> -f etapa=spec`
3. `gh run list --workflow fsf-whiz.yml --limit 1`: mostre o link da execução e diga que o PR da spec chega com o parecer, esperando o merge da pessoa.

Pare aqui.

## `<número>` — disparar o dev para uma story

1. `node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .`: a story precisa estar `ready-for-dev` em `stories[]`, ou ter `status: spec` em `specs[]`. Se não estiver, diga qual etapa falta e pare.
   `artifacts.deploy.merged` é `false` e a story cria schema ou depende de banco em produção (a seção Técnica da spec) → **não dispare**: o `/fsf:dev` no Actions vai parar sem PR. Diga para rodar `/fsf:deploy` antes (ou mergear o PR dele) e para não criar o banco pelo *Storage* da Vercel.
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs .`: se `main-exige-pr` ou `sem-bypass` falharem, **não dispare**. Explique o risco e o `comoCorrigir`.
2. `gh workflow run fsf-whiz.yml -f story=<número>`
3. `gh run list --workflow fsf-whiz.yml --limit 1`: mostre o link da execução.

Pare aqui.

## Padrão — instalar e verificar

### 1. Pré-checagem

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs .
node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .
```

- `github` diferente de `"ok"` → o Mr. Whiz roda no GitHub Actions: sem GitHub não há Mr. Whiz. Diga isso e pare.
- `artifacts.app.merged` é `false` → falta o `/fsf:setup`. Pare.

### 2. Instalar

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs whiz
```

Instala `.github/workflows/fsf-whiz.yml` (v13: também atende pedidos `/whiz` comentados no PR, trabalha nos achados do review e dá a cada execução o nome da story, que o `/fsf:painel` usa) e confere o `fsf-gates.yml` (v2: a issue acompanha os ACs mudados por um pedido, no merge). O `fsf-gates.yml` e o `ci.yml` do `/fsf:setup` já disparam o Mr. Whiz (protótipo aprovado → etapa spec; spec aprovada → etapa dev) e aceitam `workflow_dispatch`. Workflows que já existem **não** são sobrescritos. Se um `note` diz que o workflow do produto é **mais novo que o deste plugin**, pare: mostre o aviso e peça para a pessoa atualizar o plugin e reiniciar a sessão. Não siga com os scripts de outro lugar. Se um `note` diz que o workflow do produto é **mais velho** (ex.: v9 no produto, v10 no plugin), mostre o aviso e pergunte se pode atualizar: com o sim, leia `${CLAUDE_PLUGIN_ROOT}/templates/app/workflows/<arquivo>` com **Read**, grave por cima de `.github/workflows/<arquivo>` com **Write**, mostre o que muda e siga para o gate abaixo (o PR leva só `.github/workflows`).

Se `changed` não estiver vazio, abra o gate:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs --stage whiz --branch chore/whiz --allow-missing --title "chore(whiz): Mr. Whiz no GitHub Actions" --paths .github/workflows --summary "<resumo sem aspas duplas, crases nem $>"
```

**Auto-fix:** com `opened: true`, leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/auto-fix.md` com a ferramenta **Read** e siga: ele liga o Auto-fix do app desktop do Claude Code neste PR (fora do app, só uma linha avisando que não está disponível) e diz o que fazer quando o app avisar de CI vermelho ou comentário.

### 3. Conferir (a pessoa configura)

Rode `node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs .`. Ele confere, sem mudar nada: a credencial do Claude, o token do Mr. Whiz (só os **nomes** dos secrets) e se a **main exige PR, sem bypass**. Mostre cada check com `ok: false` e o `comoCorrigir`.

**A main exigir PR é obrigatório antes de ligar o Mr. Whiz.** O modelo trabalha com um token de escrita durante o dev e os testes. O que garante tecnicamente que ele não pula o gate humano (o merge) é a main não aceitar push direto de ninguém. Se `main-exige-pr` ou `sem-bypass` falharem, diga isso com clareza e recomende não disparar o Mr. Whiz até a pessoa criar o ruleset.

**Merge automático (opcional).** O check `merge-automatico` diz se está ligado. Ligado, o Mr. Whiz mergeia o PR da story **sem a pessoa**, e o merge publica em produção (a Vercel promove a `main`). O passo de merge é shell, sem modelo, e só mergeia quando:

1. o review publicado **naquele job**, para o commit atual do PR, termina com `<!-- fsf:review sha=<commit> bloqueia=nao -->`;
2. o CI desse commit terminou verde;
3. o PR está aberto, não é rascunho e não tem a label `fsf:segurar`.

Para ligar, **a pessoa** cria a variável `FSF_AUTOMERGE` = `dev` em *Settings → Secrets and variables → Actions → Variables*. Você não cria nem muda variável. Ligado, o `whiz-check` cobra mais dois checks: `merge-automatico-token` (o merge usa o `FSF_WHIZ_TOKEN`; um merge pelo `GITHUB_TOKEN` não dispara o `fsf-gates`, o CI da `main` nem o release-please) e informa `ci-obrigatorio` (se o ruleset da `main` exige o CI). Não recomende ligar o CI obrigatório sem mais nada: o Release PR, aberto pelo `GITHUB_TOKEN`, não roda CI e ficaria travado. A trava do CI é o próprio passo de merge, que confere o CI do commit. Para segurar um PR, a label `fsf:segurar`. Para desligar, apagar a variável. A spec continua com o merge humano: o merge automático vale só para o PR de código.

**Achados do review (v12, ligado por padrão).** Depois do review, se ele aponta Bloqueia ou Importante (ou o parecer da spec tem ❌), o Mr. Whiz dispara uma nova execução que corrige no mesmo PR, com as regras de `instrucoes/achados-do-review.md` (nada do que a spec aprovou muda; decisões de produto ficam para a pessoa), roda os testes, espera o CI e revisa de novo. São no máximo 2 rodadas, e nunca depois de um merge ou num pedido `/whiz`. Cada rodada custa mais uma ida de dev, testes e review. Para desligar, **a pessoa** cria a variável `FSF_WHIZ_ACHADOS` = `manual`. Com `FSF_AUTOMERGE=dev`, um review sem Bloqueia mergeia antes: os Importantes ficam nas issues.

**Spec pelo Mr. Whiz (ligada por padrão).** O check `spec-automatica` diz se está ligada. Quando o PR do protótipo é mergeado, o Mr. Whiz roda `/fsf:spec` no Actions, abre o PR `docs/spec-<n>-…` e roda o `/fsf:review` nele (o parecer de gate de spec). **O Mr. Whiz nunca mergeia o PR da spec**, nem com `FSF_AUTOMERGE=dev`: o passo de merge só existe na etapa dev. Sem ninguém para consultar, a spec segue as recomendações e marca cada escolha com `(escolha do Mr. Whiz)` em "Decisões e riscos"; o parecer lista todas, para a pessoa decidir no merge. Para desligar, **a pessoa** cria a variável `FSF_WHIZ_SPEC` = `manual` (a spec volta a ser `/fsf:spec` à mão). Para rodar à mão: `/fsf:whiz <n> spec`, ou *Run workflow* com a story e a etapa `spec`.

Os secrets: **A pessoa** cria os secrets em *Settings → Secrets and variables → Actions*; você nunca pede, lê nem grava chave ou token.

**a) Token do Mr. Whiz: `FSF_WHIZ_TOKEN` (recomendado).** Com ele, o push e o PR do Mr. Whiz saem como a pessoa, e o **CI normal do PR roda e aparece nos checks**. Sem ele, o PR é aberto pelo bot do Actions, que não dispara o CI do PR; o Mr. Whiz dispara o CI à mão, mas o resultado só aparece no Actions, não nos checks do PR. Para criar:

1. github.com/settings/personal-access-tokens/new → *Fine-grained token*, com validade curta (ex.: 90 dias).
2. *Repository access*: **só este repo**.
3. *Permissions*: Contents, Pull requests e Issues em **Read and write**. **Não** dê Workflows: o Mr. Whiz não precisa, e um workflow novo poderia ler os secrets do repo.
4. Salve como o secret `FSF_WHIZ_TOKEN`.

**b) Credencial do Claude: uma das duas.**

- **`ANTHROPIC_API_KEY`**: uma API key do console da Anthropic, **com limite de gasto** configurado. Cada story custa, em ordem de grandeza, de US$ 3 a 6 (dev, testes e review). A spec e o parecer, quando o Mr. Whiz os roda, são um custo à parte, menor.
- **`CLAUDE_CODE_OAUTH_TOKEN`**: usa a assinatura do Claude. Gere com `claude setup-token` no terminal.

Depois: *Settings → Secrets and variables → Actions → New repository secret*.

### 4. Fechar

Responda curto:

- O que foi instalado (e o link do PR)
- O resultado do `whiz-check`: credencial, token e a proteção da main
- Como funciona:
  1. o merge do PR do protótipo aplica `design:approved` e dispara o Mr. Whiz na etapa spec: ele escreve a spec, abre o PR e dá o parecer. **O merge do PR da spec é seu** (com `FSF_WHIZ_SPEC=manual`, a spec é à mão);
  2. o merge do PR da spec aplica `ready-for-dev` e dispara o Mr. Whiz na etapa dev: ele roda dev, testes e review;
  3. o PR fica com o review comentado, esperando o **seu merge** ou, com `FSF_AUTOMERGE=dev`, o Mr. Whiz mergeia sozinho (sem bloqueio no review e com o CI verde).
  4. **Achados do review (v12):** com Bloqueia ou Importante (ou ❌ no parecer da spec), o Mr. Whiz corrige no mesmo PR (`/fsf:dev <n> --achados` ou `/fsf:spec <n> --achados`), roda os testes, espera o CI e revisa de novo, em até 2 rodadas. Depois disso, ou com a variável `FSF_WHIZ_ACHADOS=manual`, corrija com `/fsf:dev <story>` e peça o review de novo com `/fsf:whiz <story> review`.
  5. **Para pedir uma mudança sem abrir o Claude**: comente `/whiz <o que mudar>` no PR (protótipo, spec ou código). O Mr. Whiz reage com 👀, ajusta no mesmo PR, revisa de novo e responde. Se o pedido muda o que já foi aprovado, ele volta à etapa no mesmo PR, registra em "Alterações depois da aprovação" e o merge fica com você.
- Sem o Actions (ou com ele falhando): `/fsf:whiz local <story>` roda o mesmo ciclo nesta máquina, em subagentes, e trabalha nos achados do review.
- Como acompanhar: `/fsf:whiz status`. Para disparar à mão: `/fsf:whiz <story>` (dev) ou `/fsf:whiz <story> spec`.
- **Stories aprovadas antes da instalação.** Confira `stories[]` do status do passo 1: a story `design-approved` (sem PR de spec) ou `ready-for-dev` (sem PR de código) teve o merge **antes** de o Mr. Whiz existir no repo, e o Mr. Whiz nunca vai disparar sozinho para ela. Liste cada uma com o comando: `/fsf:whiz <n> spec` (design-approved) ou `/fsf:whiz <n>` (ready-for-dev). Não dispare sem a pessoa pedir.

- **Sem o `/fsf:deploy`** (`artifacts.deploy.merged` é `false` no status do passo 1): avise que o Mr. Whiz para no dev de toda story que cria schema ou depende de banco em produção, até a pessoa rodar `/fsf:deploy` (migração no build e integração Neon-Managed). O banco nunca é criado pelo *Storage* da Vercel.

Não dispare o Mr. Whiz sem a pessoa pedir.

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior). O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa whiz --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
