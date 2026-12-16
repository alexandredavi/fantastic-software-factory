---
name: testes
description: Etapa de testes de aceite da fábrica. Para uma story implementada (PR de dev aberto), transforma cada critério de aceite Gherkin em um teste Playwright com o ID AC-<issue>.<n> no título, roda os testes e a rastreabilidade até ficarem verdes e atualiza o mesmo PR. Use quando a pessoa disser "/fsf:testes", "escrever os testes de aceite da story #N", "o CI está vermelho na rastreabilidade", ou quando o /fsf:status indicar esta etapa.
argument-hint: "[número da story — padrão: a que está em review]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) Bash(npm run *) Bash(npx playwright install chromium) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs *) PowerShell(npm run *) PowerShell(npx playwright install chromium) Bash(git rm *) PowerShell(git rm *) Read Write Edit Glob Grep Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) ToolSearch mcp__ccd_pr__get_status mcp__ccd_pr__bind_pr mcp__ccd_pr__unbind_pr mcp__ccd_pr__set_monitor Bash(git rev-parse HEAD) PowerShell(git rev-parse HEAD) Bash(npm ci) PowerShell(npm ci) Bash(CI=1 npm run test:e2e)
---

# /fsf:testes

Você transforma os critérios de aceite da story em **testes executáveis**: um teste Playwright por `AC-<n>.<k>`, com o ID no título. A spec vira teste, e a rastreabilidade no CI garante que nenhum critério fica sem teste. Responda sempre em PT-BR.

Story pedida: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir` (a ferramenta Write já cria as pastas). Comandos compostos pedem aprovação e travam a etapa. Para mudar arquivo, use a ferramenta Edit ou Write, nunca `sed`, `awk` ou redirecionamento. Para apagar um arquivo, use `git rm <caminho>`: é o único comando de remoção liberado (`rm` e `Remove-Item` pedem aprovação).

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

> **Parar antes do fim**: se esta etapa parar sem atualizar o PR (pré-checagem, comando negado, erro), a resposta final começa com `Parei: <motivo em uma frase>`. Para ler ou listar arquivos, use **Read**, **Glob** e **Grep**: `ls`, `cat`, `find` e `gh` não estão liberados no Mr. Whiz. No Mr. Whiz (`rodandoNoWhiz: true` no status) ninguém lê a conversa: a frase vai para o resumo do job (no Mr. Whiz local, `whizOnde: "local"`, para a sessão que orquestra), e o diário é registrado com `--resultado falhou` mesmo numa parada da pré-checagem.

## 0. Pré-checagem

1. Rode `node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .` com a ferramenta **Bash**. A story é o número em `$ARGUMENTS`, ou a story em `in-review` em `stories[]`.
2. Vá para o branch do PR de dev: `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to feat/<n>-<slug>`.
   - `ok: false` (o branch não existe) → a story ainda não foi implementada. Diga para rodar `/fsf:dev <n>` e pare.
   - `blocking: true` → mostre o `reason` e pergunte. No Mr. Whiz (`rodandoNoWhiz: true`), não há a quem perguntar: pare com o `reason`.
3. No branch, a spec precisa ter `status: dev`. Se não tiver, o dev não terminou: pare e explique.
4. **`node_modules` deste diretório**: tente ler `node_modules/next/package.json` com **Read**. Se não existir (comum num git worktree), rode `npm ci` com a ferramenta Bash e timeout de 600000 ms. Lint e typecheck até passam usando o `node_modules` de um diretório pai, mas o `next build` (Turbopack) falha com "Could not find the Next.js package". Se o `npm ci` falhar ou não puder rodar (sem `package-lock.json`, sem rede, comando negado), **não pare**: siga a etapa e trate como "comando negado pelo ambiente" na verificação.
5. `node ${CLAUDE_PLUGIN_ROOT}/scripts/ensure.mjs tests`, que é idempotente e garante Playwright e rastreabilidade.
6. A story tem `acceptanceTests: true` em `stories[]` → **os testes de aceite já existem** (escritos por outra execução, como o Mr. Whiz). Não reescreva: confira o arquivo `e2e/<n>-*.spec.ts` contra a spec (um `test` por AC, ID e título exatos, as regras do passo 1), rode o passo 2 e **pule o passo 3** (nada a atualizar no PR). Se a conferência achar AC faltando ou teste errado, corrija só isso e aí rode o passo 3.

Leia com a ferramenta **Read**: a spec inteira (os ACs em Gherkin e o **Plano de testes** da Técnica), `e2e/support.ts` e o código das telas da story, para conhecer os textos, rótulos e papéis usados nos seletores.

## 1. Escrever `e2e/<n>-<slug>.spec.ts`

```ts
import { test, expect } from "./support"; // banco zerado antes de cada teste

test("AC-<n>.1 — <título do AC, igual ao da spec>", async ({ page }) => {
  // Dado <passo>
  …
  // Quando <passo>
  …
  // Então <passo>
  await expect(…).toBeVisible();
});
```

Regras:

- **Um `test(...)` por AC**, com o ID e o título exatos da spec. `test.skip` e `test.fixme` **não contam** na rastreabilidade.
- Cada passo Gherkin vira um comentário seguido do código que o executa. O teste diz o que o critério diz, sem verificar a mais nem a menos.
- **Seletores acessíveis**: `getByRole`, `getByLabel`, `getByText`. `data-testid` só em último caso, e aí acrescente o atributo no componente.
- **"Dado" pela UI**: crie os dados pela própria interface, como o Plano de testes manda. Para tempo **no navegador**, use o relógio do Playwright (`await page.clock.install()`, `page.clock.fastForward("45:00")`). Ele **não** muda a hora do servidor: se o critério depende de tempo calculado no servidor, o teste de aceite usa a hora real (e calcula o esperado no próprio teste), e a regra fica coberta pelos testes de unidade, como o Plano de testes manda. Sem acesso direto ao banco.
- Sem `waitForTimeout`: espere por estado visível (`expect(...).toBeVisible()`).
- **Confira o que o AC diz, no elemento de que ele fala**, com a asserção do Playwright (`toHaveText`, `toContainText`, `not.toContainText`, `toBeVisible`). Não compare o texto inteiro da página ou de uma lista (`page.locator("body")`, `expect(await x.innerText()).toBe(antes)`): a próxima story que acrescenta um texto quebra o teste sem contradizer o AC. "Nada mais muda" vira a conferência de cada item que o AC cita. A regra `fsf-arch/aceite` do lint barra esses dois padrões em `e2e/`.

## 2. Rodar até ficar verde

Rode com a ferramenta **Bash** (o primeiro `install` baixa o Chromium; timeout de 600000 ms):

```
npm run build
npx playwright install chromium
CI=1 npm run test:e2e
npm run trace
```

Rode a suíte inteira, não só o arquivo desta story: o CI do PR roda todas. O `CI=1` faz o Playwright subir o app com `next start` (o build de antes), como no CI. Sem ele, usa `next dev`, que dá falha falsa por corrida (ex.: um `page.reload()` que acontece antes de a action gravar). Depois de mudar código do app, rode o `build` de novo antes dos testes. No GitHub Actions (Mr. Whiz) o `CI` já vem definido: rode `npm run test:e2e` sem o prefixo.

- **Teste falhou porque o app não cumpre o AC** → é bug da implementação. Corrija o código do app (o mesmo PR) e registre a correção para o resumo.
- **Teste falhou por causa do teste** (seletor ou tempo) → corrija o teste.
- `npm run trace` precisa terminar com `OK`.

Depois, confirme que nada quebrou: `npm run lint`, `npm run typecheck`, `npm run test`.

## 3. Atualizar o PR

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/gate.mjs --stage dev --branch feat/<n>-<slug> --closes <n> --allow-missing --title "feat(#<n>): <título da story>" --paths e2e,src,scripts,docs/arquitetura.md,eslint-rules,eslint.config.mjs,playwright.config.ts,package.json,package-lock.json,.github,.gitignore --summary "<resumo sem aspas duplas, crases nem $>"
```

O gate faz o commit no mesmo branch e o push. O PR já existe, então ele só é atualizado (`existed: true`).

**Auto-fix:** com `opened: true`, leia `${CLAUDE_PLUGIN_ROOT}/instrucoes/auto-fix.md` com a ferramenta **Read** e siga: ele liga o Auto-fix do app desktop do Claude Code neste PR (fora do app, só uma linha avisando que não está disponível) e diz o que fazer quando o app avisar de CI vermelho ou comentário.

## 4. Fechar

Antes de responder, registre o **Diário da execução** (última seção deste arquivo).

Responda curto:

- Tabela `AC | teste | resultado`
- Bugs da implementação achados e corrigidos pelos testes, se houver
- Rastreabilidade: `OK`
- Link do PR e: "O CI deve ficar verde. Depois, rode `/fsf:review <PR>`."

Não rode a próxima etapa.

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior) **fora do Mr. Whiz**: no Mr. Whiz (`rodandoNoWhiz: true`) registre também essa parada, com `--resultado falhou`. O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa testes --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
