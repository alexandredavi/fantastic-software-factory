---
name: status
description: Mostra em que etapa da fábrica está o produto (discovery, PRD, backlog, design system, protótipo, spec, dev, review, release) e qual é o próximo comando a rodar. Use quando a pessoa perguntar "status da fábrica", "onde estamos", "qual o próximo passo", "o que falta", ou ao abrir uma sessão no repo do produto.
argument-hint: "[caminho-do-repo-do-produto]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Read
---

# /fsf:status

Mostre o estado da fábrica no repo do produto e o próximo passo. Esta skill **só lê**: não cria arquivos, issues, labels nem PRs.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

## 1. Coletar

Rode exatamente este comando, com a ferramenta **Bash** (também funciona no Windows via Git Bash), sem prefixos nem `cd`:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs $ARGUMENTS .
```

(se `$ARGUMENTS` vier vazio, o `.` final aponta para o diretório atual). A saída é JSON com:

- `defaultBranch` / `comparedTo` — o branch padrão e a ref usada como "aprovado" (com remoto, `origin/<padrão>` depois de um `git fetch`)
- `nome` — o nome do produto escolhido no discovery (`null` antes dele)
- `artifacts.{discovery,app,prd,backlog,designSystem,deploy}` — `merged` (está no branch padrão; para o backlog, `docs/specs/`; para o deploy, `docs/deploy.md` ou `scripts/fsf/migrate.mjs`), `pendingPr` (PR de gate aberto) e `pendingBranch` (gate só local, sem GitHub)
- `github` — `"ok"` ou o motivo de não conseguir ler issues/PRs
- `summary` — contagem de épicos e stories por estágio
- `epics[]` — `number`, `title`, `state` dos épicos (label `type:epic`)
- `stories[]` — `number`, `title`, `epic` (o número do épico, do `**Épico:** #n` no corpo da story; `null` se não tiver), `stage` (`backlog` → `design-review` → `design-approved` → `spec-review` → `ready-for-dev` → `in-review` → `done`), `pr` (o PR de gate ou de dev aberto)
- `whiz` — `true` quando o Mr. Whiz está instalado no branch padrão
- `automerge` — `true` quando, além disso, o merge automático do PR da story está ligado (`FSF_AUTOMERGE=dev`)
- `whizSpec` — `true` quando o Mr. Whiz também escreve a spec depois do merge do protótipo (Mr. Whiz v9, sem `FSF_WHIZ_SPEC=manual`)
- `stories[].review` (story em review) — o veredito do review da fábrica para o commit atual do PR (`{ bloqueia }`), ou `null` se esse commit ainda não foi revisado
- `avisos` — avisos que **não bloqueiam** o próximo passo. Hoje, os do limite de branches do Neon (`neon`): PRs abertos perto de encher o plano gratuito e PRs fechados com o branch ainda no GitHub, que seguram um `preview/*` para sempre
- `next` — `action` (`run` | `merge` | `wait` | `github`), `command`, `reason`. O próximo passo é sempre o `next.command`. Não confunda o comando `/fsf:setup` (a etapa que monta o app) com conectar o GitHub (`action: "github"`).

Não reinterprete o estado por conta própria: o script é a fonte da verdade. Se ele falhar, mostre o erro e pare.

## 2. Apresentar

Responda em PT-BR, curto, neste formato:

```
**Produto:** <nome, ou o nome do diretório se ainda for null> · branch padrão `<defaultBranch>` · GitHub: <ok | motivo>

| Etapa | Estado |
|---|---|
| Discovery | ✅ mergeado / 🔶 PR #n (ou branch) aguardando merge / ⬜ pendente |
| App (setup) | … |
| PRD | … |
| Backlog | <n> épicos, <n> stories + estado das specs (✅ / 🔶 PR #n / ⬜) |
| Design System | … |
| Deploy | ✅ mergeado / 🔶 PR #n aguardando merge / ⬜ pendente (cobrado quando a primeira story chega ao dev) |
| Stories | backlog <n> · protótipo em review <n> · protótipo aprovado <n> · spec em review <n> · prontas p/ dev <n> · em review <n> · concluídas <n> |

**Próximo passo:** `<next.command>` — <next.reason>
```

- `action: "merge"` → o próximo passo é **seu merge** (é o gate humano): no PR indicado (mostre o link) ou, sem GitHub, do `next.branch` no branch padrão. Depois do merge, o comando seguinte destrava.
- `action: "wait"` → **o Mr. Whiz cuida desta etapa** no GitHub Actions: a spec e o parecer depois do merge do protótipo (com `whizSpec`), ou dev, testes e review depois do merge da spec (e o merge com `automerge`). Diga para acompanhar a aba Actions e o PR (`docs/spec-<n>-…` ou `feat/<n>-…`), e que o `next.command` é só para quando o Mr. Whiz não rodou ou falhou: rodar os dois ao mesmo tempo duplica o trabalho. O PR da spec o Mr. Whiz **nunca** mergeia: quando ele aparecer, o `next` vira `merge` e a decisão é da pessoa.
- Story em review com o Mr. Whiz instalado: **não há review manual**. O review é do Mr. Whiz (`/fsf:whiz <n> review` para rodar de novo depois de uma correção). `action: "merge"` com `command: null` → o review liberou o PR e o merge é seu.
- `action: "github"` → não há comando: explique o que configurar (`gh auth login`, criar o repo no GitHub e o remoto) antes de seguir para o backlog.
- A ordem é **discovery → setup → PRD**: o discovery vem primeiro, mesmo numa pasta vazia sem git, porque dele sai o nome do produto. O repositório no GitHub nasce no fim do discovery, com esse nome, e o `/fsf:setup` usa o mesmo nome no app. Nunca sugira criar o repositório (ou rodar `git init`) antes do discovery.
- `action: "run"` com `github` diferente de `"ok"` (antes do backlog) → o próximo passo **continua** sendo o `next.command`. Discovery, setup e PRD funcionam sem GitHub: o gate vira um branch local, e o discovery e o setup oferecem criar o repositório com o nome do produto. Acrescente uma linha avisando que o GitHub será necessário a partir do backlog. Não trate isso como erro nem como contradição.
- `next.command` = `/fsf:deploy` → alguma story chegou ao dev e o produto ainda não tem a migração no build nem o runbook. Mostre o `next.reason` inteiro: o deploy vem antes do próximo dev, e o banco de produção nunca é criado pelo *Storage* da Vercel.
- `avisos` não vazio → uma linha `⚠️ <aviso>` para cada um, logo depois do **Próximo passo**. Não muda o próximo passo.
- Se houver stories, liste até 5 abaixo da tabela com `#número título — estágio`, priorizando as que estão em review e prontas para dev.

Não rode o próximo comando automaticamente — só indique.
