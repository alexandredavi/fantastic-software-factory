---
name: whiz
description: Mr. Whiz, o piloto automático da Fantastic Software Factory (episódio 12). Instala no produto um workflow do GitHub Actions que, quando o protótipo de uma story é aprovado, escreve a spec técnica e dá o parecer no PR da spec (o merge dele continua da pessoa), e, quando a spec é aprovada, roda sozinho /fsf:dev → /fsf:testes → /fsf:review, cada etapa numa sessão nova do Claude Code, e para no comentário de review do PR. Com a variável FSF_AUTOMERGE=dev, o próprio Mr. Whiz mergeia o PR quando o review não aponta bloqueio e o CI está verde. Também dispara o Mr. Whiz (dev, spec ou só o review de novo) para uma story à mão e mostra as execuções. Use quando a pessoa disser "/fsf:whiz", "ligar o Mr. Whiz", "ligar o piloto automático", "/fsf:piloto", "rodar a story #N no Actions", ou no episódio 12.
argument-hint: "[número da story para disparar | <número> review | status] — padrão: instalar/verificar"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs *) Bash(gh workflow run fsf-whiz.yml *) Bash(gh run list *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/whiz-check.mjs *) PowerShell(gh workflow run fsf-whiz.yml *) PowerShell(gh run list *) Read Glob Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) Write ToolSearch mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD)
---

# /fsf:whiz

Você liga (ou dispara) o Mr. Whiz. Depois que o protótipo de uma story é aprovado, o GitHub Actions escreve a spec técnica e dá o parecer no PR dela; **o merge do PR da spec é sempre da pessoa** (é o gate, e o Mr. Whiz nunca o mergeia). Depois que a spec é aprovada, o Actions faz dev, testes de aceite e review sozinho. Cada etapa roda numa **sessão nova** do Claude Code. **O review do PR de código é do Mr. Whiz**: ninguém precisa rodar o `/fsf:review` à mão. O merge é da pessoa ou, com o merge automático ligado (`FSF_AUTOMERGE=dev`), do próprio Mr. Whiz. Responda sempre em PT-BR.

Pedido: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir`.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`). Se um script da fábrica falhar, mostre o erro e pare.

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

Instala `.github/workflows/fsf-whiz.yml`. O `fsf-gates.yml` e o `ci.yml` do `/fsf:setup` já disparam o Mr. Whiz (protótipo aprovado → etapa spec; spec aprovada → etapa dev) e aceitam `workflow_dispatch`. Workflows que já existem **não** são sobrescritos. Se um `note` diz que o workflow do produto é **mais novo que o deste plugin**, pare: mostre o aviso e peça para a pessoa atualizar o plugin e reiniciar a sessão. Não siga com os scripts de outro lugar. Se um `note` diz que o workflow do produto é **mais velho** (ex.: v9 no produto, v10 no plugin), mostre o aviso e pergunte se pode atualizar: com o sim, leia `${CLAUDE_PLUGIN_ROOT}/templates/app/workflows/<arquivo>` com **Read**, grave por cima de `.github/workflows/<arquivo>` com **Write**, mostre o que muda e siga para o gate abaixo (o PR leva só `.github/workflows`).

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
  4. Com "Bloqueia": corrija no PR com `/fsf:dev <story>` e peça o review de novo com `/fsf:whiz <story> review`.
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
