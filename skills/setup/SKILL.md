---
name: setup
description: Monta o app do produto no repo (Next.js App Router + TypeScript + Tailwind + shadcn/ui), com o nome do produto que saiu do discovery, liga a regra de lint do Design System, adiciona os workflows de CI e de labels dos gates e abre o PR de gate. Vem depois do /fsf:discovery. Use quando a pessoa disser "/fsf:setup", "montar o app", "criar o projeto Next", ou quando o /fsf:status indicar esta etapa.
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/repo.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/repo.mjs *) AskUserQuestion Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(npm run *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) PowerShell(npm run *) Read Glob Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) Write ToolSearch mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD)
---

# /fsf:setup

Você monta o esqueleto técnico do produto. Quase tudo é determinístico, feito pelo script `setup.mjs`. O seu papel é rodar, verificar e explicar. Responda sempre em PT-BR.

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir` (a ferramenta Write já cria as pastas). Comandos compostos pedem aprovação e travam a etapa. Para mudar arquivo, use a ferramenta Edit ou Write, nunca `sed`, `awk` ou redirecionamento.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

## 0. Pré-checagem

Rode com a ferramenta **Bash**:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .
```

- `artifacts.app.merged` é `true` → o app já está montado. Mostre o `next` e **pare**.
- `artifacts.app.pendingPr` ou `pendingBranch` → o setup já está aguardando merge. Mostre e pare.
- `artifacts.discovery.merged` é `false` → o setup vem **depois** do discovery: o app e o repositório levam o nome do produto, que nasce no discovery. Diga isso e mostre o `next` (rodar `/fsf:discovery`, ou mergear o PR ou o branch dele) e **pare**. Não monte o app com o nome da pasta.

Logo em seguida, **antes de montar**, confira o repositório:

- `defaultBranch` é `null` (pasta sem git) ou `github` diferente de `"ok"` (sem remoto no GitHub ou `gh` sem login) → avise já, em uma linha: "Sem repositório no GitHub: o gate do setup vai ficar num branch local, sem PR." Então leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/repositorio.md` com a ferramenta **Read** e siga: ele oferece criar o repo com o nome do produto (`nome` no JSON do status).
- Se o repositório foi criado agora, rode o `status.mjs` de novo. Com `artifacts.discovery.merged` agora `false` (o discovery tinha sido feito antes do repo e ficou só no disco), diga que o discovery precisa entrar pelo PR dele: rode `/fsf:discovery`, que só abre o gate, sem refazer a entrevista. Mostre isso e **pare**.

## 1. Montar

Rode com a ferramenta **Bash**, com **timeout de 600000 ms** (leva de 1 a 3 minutos, porque baixa e instala dependências):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs
```

O script gera o Next.js num diretório temporário e mescla no repo **sem sobrescrever** o que já existe. O `package.json` leva o nome do produto, lido do `docs/product/discovery.md` (`nome.pacote` na saída), e o `next.config.ts` ganha o `turbopack.root`, para o build não escolher outra pasta como raiz quando há um `package-lock.json` acima do repo. Depois instala as dependências, roda o shadcn (`init` + componentes base), registra as regras `fsf-ds/no-raw-styles` e `fsf-arch` no ESLint, cria `docs/arquitetura.md` (camadas, componentes e padrões), os **componentes de estado** em `src/components/estados/` (`AvisoDeErro`, `EstadoVazio`, `CarregandoLista`: toda tela usa estes para erro, vazio e carregando) e `.github/workflows/ci.yml` e `.github/workflows/fsf-gates.yml`.

- `ok: false` com `resumable: true` → algo falhou no meio (rede, npm, shadcn). Mostre o `error` e diga que **rodar `/fsf:setup` de novo retoma de onde parou**: o script só completa o que falta. Não abra o gate.
- `ok: false` sem `resumable` → mostre o `error` e pare.
- `resumed: true` → o setup completou um app que tinha ficado pela metade. Diga isso e siga normalmente.
- `nome.origem` é `"pasta"` → não achou o nome do produto no discovery e usou o da pasta. Diga isso no fechamento.
- `notes` → mostre cada uma (ex.: o `turbopack.root` que precisa entrar à mão).
- `already: true` → o app já está montado e completo. Se o artefato `app` ainda não estiver mergeado, siga para o passo 2 (verificar) e o passo 3 (gate), usando os `paths` da saída. Senão, diga isso e pare.

## 2. Verificar

Rode, com a ferramenta **Bash**:

```
npm run lint
npm run typecheck
npm run build
```

Os três precisam passar. Se algum falhar, mostre o erro e **pare sem abrir o gate**: um esqueleto quebrado contamina todas as etapas seguintes.

## 3. Abrir o gate

Junte os `paths` da saída do setup com vírgula e rode:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs --stage setup --branch chore/setup --title "chore(setup): app Next.js + shadcn/ui + regra do Design System" --paths <paths separados por vírgula> --summary "<resumo sem aspas duplas, crases nem $: versões do Next e do shadcn, componentes instalados, workflows>"
```

Leia o JSON: `opened: true` → link. `opened: false` → `reason`. `ok: false` → `error`.

**Auto-fix:** com `opened: true`, leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/auto-fix.md` com a ferramenta **Read** e siga: ele liga o Auto-fix do app desktop do Claude Code neste PR (fora do app, só uma linha avisando que não está disponível) e diz o que fazer quando o app avisar de CI vermelho ou comentário.

## 4. Fechar

Antes de responder, registre o **Diário da execução** (última seção deste arquivo).

Responda curto:

- Nome do pacote (`nome.pacote`) e, se foi criado agora, `Repositório: <url>`
- Versões (`versions`), componentes do shadcn instalados e os componentes de estado em `src/components/estados/`
- Resultado de lint, typecheck e build
- Link do PR e: "**Revise e mergeie o PR. O merge é o gate.**"
- **Passos manuais**, que só a pessoa pode fazer:
  1. **Preview por PR:** conecte o repo na Vercel (vercel.com/new → Import Git Repository). Cada PR passa a ter uma URL de preview, que o `/fsf:prototipo` usa no gate.
  2. Para rodar local: `npm run dev` e abrir http://localhost:3000.
- O próximo passo, conforme o `/fsf:status`.

Não rode a próxima etapa.

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior). O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa setup --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
