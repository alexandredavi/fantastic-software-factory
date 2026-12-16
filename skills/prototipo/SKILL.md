---
name: prototipo
description: Etapa de protótipo da fábrica. Para uma ou mais stories do backlog, constrói telas navegáveis no próprio app (Next.js + componentes e tokens do Design System), com dados mock e os estados vazio/carregando/erro, mapeia cada critério de aceite para onde ele aparece, faz a autocrítica visual com capturas de tela contra o guia anti-genérico, preenche a seção Design da spec e abre o PR de gate (o merge aplica design:approved). Use quando a pessoa disser "/fsf:prototipo", "prototipar a story #N", "fazer as telas", ou quando o /fsf:status indicar esta etapa.
argument-hint: "[número(s) da(s) story(ies) — padrão: a próxima do backlog] [--pedido]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs preview) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs preview) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs componentes) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs componentes) Bash(npm run *) Bash(npx shadcn@4.23.1 add *) Bash(npx shadcn@4.23.1 view *) Bash(npx shadcn@4.23.1 search *) Bash(npx shadcn@4.23.1 info *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) PowerShell(npm run *) PowerShell(npx shadcn@4.23.1 add *) PowerShell(npx shadcn@4.23.1 view *) PowerShell(npx shadcn@4.23.1 search *) PowerShell(npx shadcn@4.23.1 info *) Bash(git rm *) PowerShell(git rm *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/capturas.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/capturas.mjs *) Read Write Edit Glob Grep AskUserQuestion Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) ToolSearch mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD) Bash(npm ci) PowerShell(npm ci) Bash(npx playwright install chromium) PowerShell(npx playwright install chromium) Bash(CI=1 npm run test:e2e)
---

# /fsf:prototipo

Você prototipa a experiência de uma story **no próprio app**, em código real, com o Design System e com **dados mock**. Este protótipo é o começo do produto: o `/fsf:dev` depois troca os mocks por dados de verdade. Responda sempre em PT-BR.

Stories pedidas: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir` (a ferramenta Write já cria as pastas). Comandos compostos pedem aprovação e travam a etapa. Para mudar arquivo, use a ferramenta Edit ou Write, nunca `sed`, `awk` ou redirecionamento. Para apagar um arquivo, use `git rm <caminho>`: é o único comando de remoção liberado (`rm` e `Remove-Item` pedem aprovação).

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

## 0. Pré-checagem

Rode com a ferramenta **Bash**, nesta ordem:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs .
node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .
```

- `sync` com `blocking: true` → mostre o `reason` e pergunte antes de seguir. Sem como perguntar (o Mr. Whiz): pare com o `reason`.
- **`--pedido` em `$ARGUMENTS`** (o Mr. Whiz atendendo um comentário `/whiz <o que mudar>` no PR do protótipo (`design/<n>-…`) da story): não pergunte se é para revisar: leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/pedido-no-pr.md` com a ferramenta **Read** e siga-o durante toda a etapa. Ele diz como ir para o PR aberto, ajustar ou voltar a uma etapa já aprovada sem mudar nada em silêncio, e responder em `.fsf/resposta-pedido.md`.
- `artifacts.designSystem.merged` é `false` → o protótipo depende do DS aprovado. Mostre o `next` e **pare**.
- Escolha das stories: os números de `$ARGUMENTS`, ou a primeira story com `stage: "backlog"` em `stories[]`.
  - Story com `stage: "design-review"` → já há um PR de protótipo aberto. Pergunte se é para revisar. Para revisar: `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to design/<n>-<slug>`, ajuste, refaça a autocrítica visual (passo 4) e rode o passo 7 de novo.
  - Story num estágio além de `design-review` → já passou desta etapa. Diga isso e pare.

Leia com a ferramenta **Read**:

- A spec da story: `docs/specs/<n>-<slug>.md`. Sem GitHub, a prévia simulada fica em `.fsf/specs-preview/`; avise que é simulada.
- `docs/design/README.md` (regras e componentes do DS, **regras da personalidade e assinatura**) e `docs/product/discovery.md` (persona e tom de voz).
- `${CLAUDE_PLUGIN_ROOT}/skills/design-system/anti-generico.md`: os clichês G1–G17 que o protótipo não pode ter.
- `docs/arquitetura.md`, seção **Componentes**: as pastas de `src/components/` e as regras de reuso que o lint impõe.
- `src/components/estados/`, `src/components/comum/`, `src/components/ui/` (o que já existe, para reaproveitar) e `src/app/` (rotas e o shell que já existem).

**Sem `src/components/estados/`** (produto montado antes do plugin 0.14.0): rode `node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs componentes` com a ferramenta **Bash**. Ele cria `AvisoDeErro`, `EstadoVazio` e `CarregandoLista` sem sobrescrever nada. Se o `docs/arquitetura.md` do produto não tem a seção "Componentes" nem as linhas "Componentes de estado" e "Erro de rota", copie-as de `${CLAUDE_PLUGIN_ROOT}/templates/arquitetura.md` no mesmo PR. Leia os `notes` do JSON e repasse-os no fechamento.

## 1. Plano de telas

Antes de escrever código, monte e mostre:

- **Rotas**: rotas reais do app (ex.: `src/app/(app)/timer/page.tsx`). Reaproveite as que já existem.
- **Mapa de critérios**: para cada `AC-<n>.<k>`, onde e como ver no protótipo (rota + estado + ação). **Todo AC precisa aparecer.**
- **Estados**: `padrao`, `vazio`, `carregando` e `erro`, escolhidos pela URL com `?estado=<nome>`, para a pessoa revisora ver cada um no preview. Estado que **não se aplica** à tela (ex.: vazio numa página de texto fixo; carregando e erro numa página estática) fica fora, com o motivo na tabela de Estados da spec. Não invente um estado só para cumprir a lista.
- **Ação principal**: a única coisa que cada tela pede primeiro (G8). O resto é secundário.
- **Assinatura**: onde o elemento de assinatura do DS aparece nestas telas, se fizer sentido.
- **Componentes**, nesta ordem de preferência: (1) os de `src/components/estados/` e `src/components/comum/` que já existem; (2) os do DS em `src/components/ui/` (para os que faltam do catálogo do shadcn, `npx shadcn@4.23.1 add <nome> -y`); (3) um componente novo. Para cada componente novo, diga **onde** ele mora (a área da story, `comum/` se outra área já precisa dele, ou `estados/` se é um formato de estado) e **por que** nenhum existente serve com uma prop a mais. Consulte o shadcn em vez de supor (veja "Consultar o shadcn", abaixo).

Interativo: confirme o plano numa rodada rápida (AskUserQuestion). Sem como perguntar: siga.

### Consultar o shadcn

Componente **já instalado**: a API é o código em `src/components/ui/<nome>.tsx`. Leia com **Read**, que é o que vale. Para o resto, use a versão fixada da CLI, que responde no estilo do projeto:

- `npx shadcn@4.23.1 info --json` → a base do projeto e os componentes já instalados.
- `npx shadcn@4.23.1 search @shadcn -q <termo> --json` → acha um componente no catálogo antes de decidir criar um próprio.
- `npx shadcn@4.23.1 view <nome>` → o código de um componente **ainda não instalado**, antes do `add`.
- `npx shadcn@4.23.1 view <nome>-example` → exemplos de uso. A saída é longa: use só quando a API não bastar.

Rode um comando por vez, com a ferramenta Bash e timeout de 120000 ms. Na primeira vez, o `npx` baixa o pacote. Sem rede ou com o comando negado, siga com o código instalado e diga o que não pôde consultar.

## 2. Construir

Regras do código:

- **Shell do app**: se ainda não existir, crie `src/components/app-shell.tsx` (cabeçalho com o nome do produto e navegação para as rotas prototipadas) e um layout de grupo `src/app/(app)/layout.tsx` que o usa.
- **Telas internas sem login**: fora da produção (preview da Vercel e `npm run dev`/`next start` local), uma tela de dentro do app aberta com `?estado=` mostra a simulação **sem login**, pelo modo protótipo (`src/lib/prototipo.ts`; seção "Login e modo protótipo" de `docs/arquitetura.md`): o layout do grupo `(app)` põe uma pessoa simulada no cabeçalho sem ler a sessão nem o banco. Por isso, com `?estado=`, a página usa **só mocks**: não chama `obterPessoaAtual()`, `getDb()` nem server action (as ações da simulação são em memória). As server actions continuam exigindo sessão, e sem `?estado=` (ou em produção) o login continua obrigatório. Ninguém precisa entrar no produto para revisar o protótipo. **Produto com login e sem `src/lib/prototipo.ts`** (o `src/proxy.ts` manda para `/entrar` e o modo não existe; produto montado antes do plugin 0.10.0): acrescente o modo neste PR, seguindo a seção (se o `docs/arquitetura.md` do produto não a tem, leia-a em `${CLAUDE_PLUGIN_ROOT}/templates/arquitetura.md` e acrescente-a ao do produto), e diga isso no `--summary` do gate. Produto ainda sem login: nada a fazer, as telas já abrem.
- **Tipos** do domínio em `src/lib/types/<dominio>.ts`. **Mocks** tipados em `src/lib/mocks/<dominio>.ts`, com dados realistas em PT-BR (nomes, valores em R$, datas dd/mm). Nenhuma chamada a API ou banco.
- **Story de conteúdo** (privacidade, termos, ajuda, sobre): sem dado para simular, então sem tipos nem mocks, e sem `?estado=` se nenhum estado se aplica. Toda afirmação do texto sobre o produto (o que fica guardado, onde, por quanto tempo, quem vê) é **conferida no código** (`src/`) antes de escrita, e a spec cita o arquivo que a sustenta. Se o pedido da story ou um texto já publicado contradiz o código, escreva conforme o código e registre a divergência na spec: um texto legal que repete uma promessa falsa está errado.
- **Estados**: o estado vem de `?estado=` em `searchParams`, e cada um usa o componente de `src/components/estados/`: carregando = `CarregandoLista` (também no fallback do `<Suspense>`), vazio = `EstadoVazio` com o próximo passo nas ações, erro = `AvisoDeErro`. A tela passa só textos e ações; ela **não monta** `Skeleton` nem `Alert variant="destructive"` (o lint `fsf-arch/estados` barra). Precisa de um formato que não existe (ex.: o carregando de um formulário)? Crie-o primeiro em `src/components/estados/`, genérico, com textos por prop, e registre-o na linha "Componentes de estado" de `docs/arquitetura.md`. A rota ganha o `error.tsx` com `AvisoDeErro` e `onTentarDeNovo={retry}`, como manda a linha "Erro de rota"; os textos do erro ficam num `textos.ts` da área, sem `"use client"`, e a página usa os mesmos no `?estado=erro`. **Nunca lance erro** (`throw`) para mostrar o `error.tsx` no `?estado=erro`: o `capturas.mjs` reprova pelo erro no console (ex.: React #441).
- **Tela que já é real** (uma story anterior passou pelo /fsf:dev: a tela lê o banco e chama server actions): o /fsf:dev apagou o `?estado=` e os mocks dela, porque os estados reais os substituem. **Espere refazer isso**: sem `?estado=` a página segue real, intacta. Com `?estado=`, ela renderiza o mesmo componente com uma prop `simulacao` (os mocks + as ações em memória: anotar, marcar, corrigir, remover), sem tocar no banco. A tabela "Troca dos mocks" da spec registra a simulação, para o /fsf:dev da story apagar de novo.
- **Next 16 com Cache Components** (`cacheComponents: true` no `next.config.ts`): dado de runtime (`searchParams`, `cookies()`, `headers()`) **só dentro de um componente envolvido em `<Suspense>`**. Senão o `build` quebra ("uncached or runtime data during prerendering"), mesmo com lint e typecheck passando. Padrão:

  ```tsx
  export default function Page({ searchParams }: PageProps<"/timer">) {
    return (
      <>
        <h1>…</h1>{/* parte estática */}
        <Suspense fallback={<Carregando />}>
          <Conteudo searchParams={searchParams} />
        </Suspense>
      </>
    );
  }
  async function Conteudo({ searchParams }: Pick<PageProps<"/timer">, "searchParams">) {
    const { estado } = await searchParams;
    …
  }
  ```

  Leia também o `AGENTS.md` do repo: o Next 16 traz ali regras próprias da versão instalada.
- **Componentização** (seção "Componentes" de `docs/arquitetura.md`; o lint `fsf-arch/camadas` barra import entre áreas): as telas da story ficam em `src/components/<area>/`, uma responsabilidade por arquivo (a tela compõe; lista, item, formulário e diálogo são componentes próprios). Uma peça que outra área já tem não é copiada: ela sobe para `src/components/comum/` neste PR e as duas áreas a importam de lá. O mesmo trecho de JSX em dois arquivos da área vira um componente da área. Componente de `comum/` recebe dados, textos e ações por prop: não importa mocks nem server actions.
- **Interação** em client components (`"use client"`) com estado local (`useState`): o protótipo precisa *funcionar* (ex.: iniciar e parar o timer de verdade), só que em memória.
- **DS**: só tokens semânticos. A regra `fsf-ds/no-raw-styles` reprova a paleta crua, valores arbitrários de cor, espaçamento, fonte e raio, e cor em `style`. Números de horas e valores levam `tabular-nums`.
- **Texto** em PT-BR, no tom de voz do DS. Acessível: `Label` em todo campo, botões com texto ou `aria-label`.
- **Anti-genérico**: nada dos clichês G1–G17. Card só para o que é uma unidade (G4); nada de grade de três iguais (G5), hero de landing (G6) ou KPIs que a story não pediu (G7). Siga as regras da personalidade do README do DS.
- **Mocks com cara de verdade** (G15, G16): nomes brasileiros variados, clientes plausíveis do nicho da persona, valores e durações quebrados (R$ 1.287,40, 00:47:12), datas espalhadas na semana. Nada de "Fulano", "Acme", "Item 1" ou números redondos.

## 3. Verificar

**`node_modules` deste diretório**: antes do primeiro `npm run`, tente ler `node_modules/next/package.json` com **Read**. Se não existir (comum num git worktree), rode `npm ci` com a ferramenta Bash e timeout de 600000 ms. Lint e typecheck até passam usando o `node_modules` de um diretório pai, mas o `next build` (Turbopack) falha com "Could not find the Next.js package". Se o `npm ci` falhar ou não puder rodar (sem `package-lock.json`, sem rede, comando negado), siga a regra de "comando negado pelo ambiente", abaixo.

Rode com a ferramenta **Bash**:

```
npm run lint
npm run typecheck
npm run build
```

Os três precisam passar. O `build` pega o que lint e tipos não pegam, como dado de runtime fora de `<Suspense>`. Corrija e rode de novo. Não desligue a regra do DS nem use `eslint-disable`.

**Testes que já existem.** O protótipo mexe em telas que stories anteriores já cobrem, e o CI do PR roda os testes delas. Rode aqui o que o CI roda, depois do `build` (timeout de 600000 ms; o primeiro `install` baixa o Chromium):

```
npm run test --if-present
npx playwright install chromium
CI=1 npm run test:e2e
```

Os dois últimos só se existir `playwright.config.ts` (confira com **Glob**); sem ele, ainda não há teste de aceite e o passo acaba no `test`. O `CI=1` é obrigatório: com ele o Playwright sobe o app com `next start` (o build que você acabou de fazer), como no CI. Sem ele, usa `next dev`, que é mais lento e dá falha falsa por corrida (ex.: um `page.reload()` antes de a action gravar). Teste de aceite de outra story que quebrou é **regressão do protótipo**: ajuste a tela para que o AC antigo continue valendo (ex.: um botão novo dentro de um item muda o texto que o `toHaveText` do item confere; tire o botão de dentro do elemento conferido ou dê a ele um `aria-label` sem mudar o texto do item). Não mexa nos testes de `e2e/`: eles são o contrato das stories já aprovadas. **Teste mais rígido que o AC** (ex.: compara o texto inteiro da lista ou da página, e a story nova só acrescenta um texto que o AC antigo não proíbe): mostre a novidade **só com `?estado=`**, deixe a tela real como está e registre na seção Design da spec, em "Ajuste de teste para a spec técnica", qual teste e qual asserção precisam mudar e por quê. O /fsf:spec decide o ajuste. Se o AC antigo e a story nova realmente se contradizem, pare e explique.

**Comando negado pelo ambiente** (permissão recusada, sem `node_modules`, sem rede): **não pare no meio.** Termine as telas, os mocks e a seção Design da spec (passos 2, 5 e 6), faça a autocrítica lendo o código (passo 4, sem captura) e diga claramente, no fechamento e no diário, o que **não foi verificado**. Não abra o gate (passo 7) sem lint, tipos, build e os testes existentes verdes: diga o que falta para a pessoa rodar.

## 4. Autocrítica visual

Lint e build não veem se a tela ficou genérica. Tire as capturas de **cada rota em cada estado** (desktop e celular), com as rotas **sem a barra inicial** e entre aspas (a raiz é `.`):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/capturas.mjs --rotas "timer,timer?estado=vazio,timer?estado=carregando,timer?estado=erro" --saida .fsf/capturas/rodada-1
```

Cada rodada grava na sua pasta (`rodada-1`, `rodada-2`), para o antes e o depois ficarem lado a lado. As telas internas saem sem login pelo modo protótipo, por isso cada rota interna vai **com `?estado=`**. Captura de uma tela interna que mostra a página de entrar = o modo protótipo falta ou está quebrado (veja "Telas internas sem login", no passo 2).

**AC que só aparece depois de interagir** (edição aberta, mensagem de validação, aviso com desfazer, falha depois de salvar): a tela parada não mostra. Escreva com Write um roteiro em `.fsf/capturas/roteiro.json`, um item por estado, e passe `--roteiro .fsf/capturas/roteiro.json` no mesmo comando (com ou sem `--rotas`). Não suba servidor nem navegador à parte.

```json
[
  { "nome": "editar-aberto", "rota": "?estado=padrao", "passos": [{ "clicar": "Corrigir" }] },
  { "nome": "editar-vazio", "rota": "?estado=padrao", "passos": [{ "clicar": "Corrigir" }, { "limpar": true }, { "tecla": "Enter" }, { "ver": "Escreva a tarefa" }] }
]
```

Passos: `clicar` (pelo texto, aria-label ou placeholder visível), `limpar` (o campo com foco), `digitar`, `tecla` (`Enter`, `Escape`, `Tab`, `Backspace`, `Delete`, `Space`, setas), `esperar` (ms, até 10000) e `ver` (espera até 5 s o texto aparecer: confirma o AC). Cada roteiro vira `<nome>.<tela>.png` com o estado **depois** dos passos. Cada captura começa num navegador limpo (sem localStorage, sessionStorage nem cookies da anterior): um roteiro de "desmarcar" marca primeiro. Um passo que falha deixa `ok: false`, um aviso com o passo e a foto de onde parou.

O script sobe o app já buildado e devolve os caminhos dos PNGs. Então:

1. `avisos` com HTTP 4xx/5xx, erro no console ou passo de roteiro que parou → corrija antes de seguir (o roteiro também pode estar errado: confira o texto do botão).
2. **Abra cada PNG com a ferramenta Read** e confira contra G1–G17, as regras da personalidade e a assinatura do README do DS. Confira também a hierarquia (a ação principal salta aos olhos?) e o celular (nada cortado ou espremido).
3. Corrija o que cair num clichê, rode `npm run build` e tire as capturas de novo com `--saida .fsf/capturas/rodada-2`. No máximo duas rodadas.

`ok: false` (ex.: nenhum Chrome ou Edge na máquina) → diga isso, faça a autocrítica lendo o código das telas e registre que não houve captura.

## 5. Preencher a seção Design da spec

Na spec da story, troque o conteúdo de `## Design` (o comentário e o `_Pendente._`) por:

```
### Rotas
- `/timer` — <o que tem>

### Como ver cada critério
| AC | Onde | Como |
|---|---|---|
| AC-<n>.1 | `/timer` | Clique em Iniciar… |

### Estados
| Estado | URL |
|---|---|
| Vazio | `/timer?estado=vazio` |
| Carregando | Não se aplica: <motivo> (só quando o estado não existe nesta tela) |

### Componentes do DS
<lista>. Novos: <nenhum, ou o componente e o motivo>.

### Componentes do produto
Reusados: <os de `src/components/estados/` e `comum/` que as telas usam>. Novos: <nenhum, ou o caminho, onde mora (área, `comum/` ou `estados/`) e por que nenhum existente servia>. Movidos para `comum/`: <nenhum, ou o componente e as áreas que agora o usam>.

### Mocks
`src/lib/mocks/<dominio>.ts` — <o que simulam>. O /fsf:dev troca por dados reais.
<Story de conteúdo: "Sem mocks: página de conteúdo fixo." e uma tabela `Afirmação do texto | Onde no código` com cada afirmação e o arquivo que a sustenta, mais as divergências encontradas.>

### Autocrítica visual
<uma linha por achado e o que mudou, ex.: "G5 — /timer — grade de 3 cards de resumo → virou uma linha de totais"; ou "Nenhum clichê encontrado". Clichê mantido de propósito: o item e o motivo (do discovery ou uma escolha registrada no README do DS aprovado). Sem captura: diga isso.>
```

Não mexa nas seções Produto e Técnica. No frontmatter da spec, troque `status: backlog` por `status: design` (acrescente a linha se ela não existir): é como o git registra que o protótipo foi aprovado quando o PR é mergeado.

## 6. Conferir a cobertura

Releia o mapa: todo `AC-<n>.<k>` da seção Produto tem uma linha em "Como ver cada critério"? Se faltar algum, volte ao passo 2.

## 7. Abrir o gate

Primeiro, garanta o workflow que comenta no PR os links do preview da Vercel (cria só o que falta e nunca sobrescreve):

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs preview
```

Leia o JSON: `notes` com versão desatualizada → repasse na resposta final, sem mexer no arquivo. Depois, abra o gate:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs --stage prototipo --branch design/<n>-<slug> --stories <n>[,<m>] --title "chore(prototipo): #<n> <título da story>" --paths src,<caminho da spec>,docs/arquitetura.md,package.json,package-lock.json,components.json,.github/workflows/fsf-preview.yml,scripts/fsf/preview-links.mjs --summary "<resumo sem aspas duplas, crases nem $: rotas, quantos ACs cobertos, estados e a autocrítica visual>"
```

O corpo do PR ganha a seção **Ver no preview**, montada das tabelas "Como ver cada critério" e "Estados" da spec: por isso cada rota vai entre crases, com `?estado=` quando for um estado. Quando o deploy da Vercel termina, o workflow `fsf-preview` comenta no PR o link de cada rota na URL real do preview. Ele só roda depois de estar na branch padrão: no primeiro PR de protótipo que o traz, valem os links da seção do corpo. O workflow e o script vão no `--paths`; se nada mudou neles, o gate não os inclui no commit.

`package.json`, `package-lock.json` e `components.json` vão sempre: um `npx shadcn add` pode instalar dependências, e sem elas o `npm ci` do CI e da Vercel quebra. Se nada mudou neles, o gate não os inclui no commit. Com várias stories, use a primeira no nome do branch e todas em `--stories`. Leia o JSON: `opened: true` → link. `opened: false` → `reason`. `ok: false` → `error`.

**Auto-fix:** com `opened: true`, leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/auto-fix.md` com a ferramenta **Read** e siga: ele liga o Auto-fix do app desktop do Claude Code neste PR (fora do app, só uma linha avisando que não está disponível) e diz o que fazer quando o app avisar de CI vermelho ou comentário.

## 8. Fechar

Antes de responder, registre o **Diário da execução** (última seção deste arquivo).

Responda curto:

- Rotas criadas e o mapa `AC → onde ver`
- Links de estado (`?estado=vazio` etc.)
- Autocrítica visual: o que foi achado e mudado
- Link do PR e: "Abra as telas pelos links da seção **Ver no preview** do PR (o comentário do `fsf-preview` confirma a URL quando o deploy da Vercel termina, em 1 a 2 minutos) ou rode `npm run dev`. O preview pede o login na sua conta da Vercel; no produto, ninguém precisa entrar: as telas com `?estado=` abrem a simulação sem login (o modo protótipo não existe em produção). **Revise e mergeie. O merge é o gate**, e a story recebe `design:approved`. Depois, rode `/fsf:spec`." Com o Mr. Whiz instalado (`whizSpec: true` no status), troque a última frase por: "Depois do merge, o Mr. Whiz escreve a spec no GitHub Actions e dá o parecer no PR dela; o merge da spec é seu."

Não rode a próxima etapa.

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior). O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa prototipo --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
