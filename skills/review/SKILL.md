---
name: review
description: Etapa de review da fábrica. Revisa o PR de uma story (e dá parecer no PR de gate de spec) numa sessão sem contexto de quem escreveu, com o checklist do revisor da fábrica (spec × código, dados, segurança, testes de aceite, DS, Next 16 e consistência com o código que já existe), confere o CI e a rastreabilidade, publica o resultado como comentário de review no PR, abre issue para cada achado Importante e fecha com um veredito que a máquina lê (bloqueia sim ou não) e devolve a decisão de merge para a pessoa ou, com o merge automático do Mr. Whiz ligado, para o Mr. Whiz. Use quando a pessoa disser "/fsf:review", "revisar o PR #N", ou quando o /fsf:status indicar esta etapa.
argument-hint: "[número do PR — padrão: o PR da story em review; aceita também um PR de gate de spec]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/spec-check.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/spec-check.mjs *) Bash(gh pr view *) Bash(gh pr checks *) Bash(gh pr review *) Bash(gh issue create *) Bash(git diff *) Bash(git log *) Bash(git show *) Bash(npm run *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs *) PowerShell(gh pr view *) PowerShell(gh pr checks *) PowerShell(gh pr review *) PowerShell(gh issue create *) PowerShell(git diff *) PowerShell(git log *) PowerShell(git show *) PowerShell(npm run *) Read Write Glob Grep Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs *)
---

# /fsf:review

Você revisa o PR de uma story **sem ter escrito o código**. Uma revisão independente acha o que quem escreveu não vê.

> **Independência:** rode o `/fsf:review` numa **sessão nova** do Claude Code (outra janela, ou `/clear` antes), nunca na mesma conversa que implementou a story. Se esta conversa escreveu o código do PR, diga isso e peça para rodar numa sessão nova: não revise.
>
> A revisão é feita **por você, neste turno**: não delegue a outro subagente. O resultado de um subagente chega num turno seguinte, em que as permissões desta skill já não valem, e o review não seria publicado. Você **não aprova nem mergeia**: isso é o gate humano. Responda sempre em PT-BR.
>
> **Mr. Whiz local** (`whizOnde: "local"` no status): você **é** o subagente de contexto zerado que o `/fsf:whiz local` abriu só para o review. Não escreveu o código nem a spec: revise e publique neste mesmo turno, sem perguntar nada (ninguém responde). A sessão que orquestra lê o veredito e, só com `--automerge`, faz o merge.

PR pedido: `$ARGUMENTS`

> **Execução:** rode cada comando sozinho, a partir do diretório atual do repo: sem `cd`, `&&`, `;` ou `mkdir`. Comandos compostos pedem aprovação e travam a etapa. Para escrever arquivo, use a ferramenta Write.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

## 0. Pré-checagem

1. `node ${CLAUDE_PLUGIN_ROOT}/scripts/status.mjs .` (Bash). O PR é o de `$ARGUMENTS`, ou o `pr` da story em `in-review` em `stories[]`.
   - `next.command` é `/fsf:testes <n>` para essa story → os testes de aceite ainda não existem. Diga para rodar `/fsf:testes <n>` antes e **pare**: não se revisa código sem teste de aceite.
2. Com GitHub: `gh pr view <PR> --json number,title,url,headRefName,headRefOid,body,author` e `gh pr checks <PR>`. Guarde o `headRefName`, o `headRefOid` (o commit que você revisa) e a situação do CI. O `gh pr checks` sai com **código 8** quando algum check ainda está pendente: não é falha. Para não publicar um `bloqueia=sim` só por CI ⏳, espere com `gh pr checks <PR> --watch` (em segundo plano, se demorar) antes de escrever o veredito; num PR de spec o CI não muda o parecer, e basta anotar ⏳.
   **Sem GitHub** (`github` diferente de `"ok"`): a revisão é local. O "PR" é o branch `feat/<n>-<slug>` contra o branch padrão, e o resultado fica só em arquivo.
3. `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to <headRefName>`. Com `blocking: true`, mostre o `reason` e pergunte. No Mr. Whiz (`rodandoNoWhiz: true`), não há a quem perguntar: pare com `Parei: <reason>`.
4. Procure no corpo do PR o marcador `<!-- fsf:gate stage=<etapa> … -->`:
   - `stage=spec` → é um **PR de gate de spec**: siga a seção **Parecer no gate de spec** (no fim deste arquivo) no lugar dos passos 1 a 4.
   - outra etapa que não `dev` (discovery, prd, prototipo…) → diga que o parecer dessa etapa ainda não existe (o plano está em `docs/revisao-assistida.md` do repo da fábrica) e **pare**.
   - sem marcador, ou `stage=dev` → é o PR de uma story: siga os passos abaixo.

Ache a story pelo `Closes #<n>` do corpo do PR ou pelo nome do branch (`feat/<n>-…`) e leia a spec `docs/specs/<n>-<slug>.md`.

## 1. Checagens determinísticas

Rode com a ferramenta **Bash**:

```
npm run trace
npm run migracoes
npm run lint
npm run typecheck
npm run test
```

Anote o resultado de cada uma. O `trace` confere ACs **e** regras de negócio da spec; o `lint` inclui as camadas (`fsf-arch/camadas`). O CI do PR (`gh pr checks`) é a fonte para o build e os testes de aceite. Localmente eles são lentos e já rodam lá.

## 2. Revisão

Leia com a ferramenta **Read** o checklist do revisor em `${CLAUDE_PLUGIN_ROOT}/agents/reviewer.md` e siga-o à risca: o que verificar, a gravidade e o formato da saída (tabela de achados, "Conferido e ok", veredito). O código a revisar é o diff `git diff origin/<padrão>...HEAD` (sem remoto: `git diff <padrão>...HEAD`) e os arquivos que ele toca. Revise **o que está commitado**: mudanças não commitadas no working tree não fazem parte do PR.

O item 8 (consistência) compara o diff com o que já existe, não só o diff: leia `docs/arquitetura.md` inteiro com a ferramenta **Read** (os padrões em vigor estão lá, e um Grep pega só um pedaço) e os arquivos da mesma camada no branch padrão, com `git show "origin/<padrão>:<caminho>"`.

O caminho do `git show` vai sempre entre aspas: o App Router tem pastas com parênteses e colchetes, como `git show "origin/<padrão>:src/app/(app)/layout.tsx"`, que quebram o Bash sem aspas.

### PR que volta a uma etapa aprovada

Um pedido `/whiz` no PR pode ter mudado o que um gate anterior já aprovou: a spec do PR ganhou a seção `### Alterações depois da aprovação`, ou uma entrada nova nela (compare com `git show origin/<padrão>:docs/specs/<n>-<slug>.md`). Nesse caso:

1. **No topo do review** (logo depois do título), uma linha: `⚠️ Este PR muda o que já tinha sido aprovado: <seções e ACs, da seção de alterações>. O merge deste PR aprova também essa mudança.` Com o merge automático ligado, diga também que o Mr. Whiz não mergeia este PR: o merge é da pessoa.
2. **Nada mudou em silêncio:** leia `git diff origin/<padrão>...HEAD -- docs/specs/` (e as telas, quando a mudança é de Design). Toda mudança em Produto, Design ou Técnica que **não** seja a troca de `status:`, as "Notas de implementação" ou a própria seção de alterações precisa estar listada nela. Mudança fora da lista é um achado **Bloqueia** ("mudança na spec aprovada sem registro"), com o trecho.
3. **ACs:** nenhum ID renumerado ou reaproveitado; AC removido saiu de "Critérios de aceite" e está na seção de alterações; o código e os testes de aceite seguem os ACs novos.
4. O resto do review segue igual, contra a spec **nova** do PR.

## 3. Publicar

**Achado Importante vira issue, antes do review.** Um "Importante" não segura o merge, e por isso se perde: depois do merge ninguém volta ao comentário. Com GitHub, para cada achado **Importante** da tabela, escreva `.fsf/achado-<PR>-<#>.md` com a ferramenta Write (o problema, o cenário, a correção sugerida e o link do PR) e rode:

```
gh issue create --title "Achado do review do PR #<PR>: <problema em poucas palavras>" --body-file .fsf/achado-<PR>-<#>.md
```

Guarde o número de cada issue para a linha `Issues dos achados Importantes: #<n>, …` do review. Se o PR for corrigido antes do merge, quem corrigir fecha a issue. No Mr. Whiz (GitHub Actions), o workflow libera `gh issue create` no passo de review: lá as issues também são abertas. **Sem GitHub**, ou com o comando negado: a linha vira uma seção `### A abrir como issue` com os achados, e a resposta final diz isso. "Bloqueia" não vira issue: ele segura o merge.

Escreva `.fsf/review-<PR ou branch>.md` com a ferramenta Write (no nome do branch, troque `/` por `-`):

```
## Review da fábrica — #<n> <título da story>

| Checagem | Resultado |
|---|---|
| CI do PR | ✅ / ❌ <checks que falharam> / ⏳ |
| Rastreabilidade | ✅ <x/x ACs · y/y regras> / ❌ |
| Migrações | ✅ só aditivas / ❌ / não instalado |
| Lint (DS e camadas) · tipos · unidade | ✅ / ❌ |

<a tabela de achados, o "Conferido e ok" e o veredito>

Issues dos achados Importantes: <#n, … — ou a seção "A abrir como issue"; omita a linha se não houver Importante>

---
Revisão por IA, numa sessão sem contexto de quem escreveu. Sem bloqueio e com o CI verde, o merge é da pessoa ou, com o merge automático ligado (`FSF_AUTOMERGE=dev`), do Mr. Whiz.

<!-- fsf:review sha=<headRefOid> bloqueia=<sim|nao> -->
```

**A última linha é o veredito que a máquina lê.** Com GitHub e o merge automático ligado, o Mr. Whiz mergeia o PR só quando ela diz `bloqueia=nao` para o commit atual do PR. Preencha assim:

- `sha=` o `headRefOid` completo do passo 0 (40 caracteres), sem abreviar.
- `bloqueia=sim` quando houver qualquer achado **Bloqueia**, o CI do PR não estiver ✅ (vermelho ou ainda rodando), a rastreabilidade ou as migrações estiverem ❌, ou lint, tipos ou unidade falharem. Também quando você não conseguiu revisar o diff inteiro.
- `bloqueia=nao` só sem nada disso. Achado Importante ou Menor não bloqueia: o Importante vira issue.
- Escreva `nao` sem acento e a linha exatamente nesse formato: outra grafia não libera o merge.
- Sem GitHub, a linha fica no arquivo do mesmo jeito.

Com GitHub, publique como **comentário de review** (o autor do PR não pode aprovar nem pedir mudanças no próprio PR, então é sempre `--comment`):

```
gh pr review <PR> --comment --body-file .fsf/review-<PR>.md
```

O `gh pr review` não imprime o link, e o campo `url` de `reviews` no `gh pr view` vem vazio: o link que vai na resposta é o do PR (o review fica no fim da conversa dele). Não tente outro comando para achar o link do review: a API geral do GitHub fica fora desta etapa de propósito, porque com ela daria para aprovar ou mergear.

## 4. Fechar

Antes de responder, registre o **Diário da execução** (última seção deste arquivo).

Responda curto:

- Checagens (CI, rastreabilidade, lint, tipos, unidade)
- Achados por gravidade (Bloqueia / Importante / Menor), com o veredito, e o link da issue de cada Importante
- Link do review no PR (ou o caminho do arquivo, sem GitHub)
- Próximo passo:
  - **Algum "Bloqueia" ou CI vermelho** → "Corrija no mesmo PR com `/fsf:dev <n>` (ele continua no branch do PR) e rode `/fsf:review` de novo."
  - **Sem bloqueio e CI verde** → "**A decisão é sua: revise o preview e mergeie o PR. O merge é o gate**, e a issue fecha sozinha. Depois, `/fsf:status` mostra a próxima story." No Mr. Whiz com `FSF_AUTOMERGE=dev`, o próprio Mr. Whiz mergeia logo depois deste review.
  - Com o Mr. Whiz instalado, o review de novo depois de uma correção roda no Actions: `/fsf:whiz <n> review`.

Não mergeie, não aprove e não corrija código nesta etapa. O merge automático, quando ligado, é um passo do workflow do Mr. Whiz que só lê o marcador: você nunca roda `gh pr merge`.

## Parecer no gate de spec

O PR de spec só tem documento: não há código, CI de produto nem rastreabilidade a conferir. Seu papel é **facilitar a decisão da pessoa**: dizer o que já está conferido, julgar o que a máquina não confere e separar o que só ela pode decidir. Você não aprova nem mergeia; ela decide.

Se esta conversa escreveu a spec, diga isso e peça para rodar numa sessão nova: não dê parecer sobre o próprio trabalho.

1. Ache a story pelo marcador (`stories=<n>`) e rode com a ferramenta **Bash**:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/spec-check.mjs docs/specs/<n>-<slug>.md
   ```

2. Leia com a ferramenta **Read**: a spec inteira; `docs/product/prd.md`; o código do protótipo citado na seção Design (rotas, `src/lib/types/*`, `src/lib/mocks/*`); `src/db/schema.ts`, se existir; a seção Técnica das outras specs com status `spec`, `dev` ou `done`; `docs/arquitetura.md`, se existir; e o checklist `${CLAUDE_PLUGIN_ROOT}/templates/gates/spec.md`.
3. Para **cada item do checklist**, dê ✅, ⚠️ ou ❌ com a **evidência** (a subseção e o trecho, ou o arquivo e a linha):
   - Item que o `spec-check` confere: cite o resultado dele e não refaça a conferência. Um item com `aviso` (ex.: funções marcadas `(pura)` em `regras-recebem-db`) passou, mas pede o seu olho: confira na spec que cada função listada de fato não consulta o banco; se consulta, é ❌.
   - Item que pede julgamento (os de `pedeJulgamento` no JSON): julgue com evidência. Uma contradição entre a Técnica e um AC é ❌; uma escolha defensável que diverge do padrão sem justificativa é ⚠️.
   - **Spec que voltou a uma etapa aprovada** (a seção `### Alterações depois da aprovação` é nova ou ganhou entrada neste PR: um pedido `/whiz` mudou o Produto ou o Design, e talvez as telas): siga **PR que volta a uma etapa aprovada** (no passo 2, acima). No parecer, a linha de aviso vai antes da tabela, e mudança fora da lista é ❌.
4. **O que só você decide** (no máximo 3): escolhas de produto ou trade-offs que a spec fez e que mudam o que a pessoa vai ver ou pagar. Exemplos: arredondar para baixo, descartar dados, travar um limite, adiar um estado. Para cada um, a pergunta em uma linha e a sua recomendação. Se não houver nenhum, diga "nenhuma decisão de produto nova".
   **Spec escrita pelo Mr. Whiz:** toda linha de "Decisões e riscos" marcada `(escolha do Mr. Whiz)` foi decidida sem ninguém para consultar. Liste **todas** aqui, fora do limite de 3: a escolha, a alternativa e se você concorda (✅) ou recomenda a alternativa (⚠️), com o motivo. Escolha do Mr. Whiz que contradiz um AC, o PRD ou o protótipo aprovado é ❌ no item do checklist correspondente.
5. **Recomendação:** "mergear", ou "ajustar antes" com a lista do que ajustar. É uma recomendação: a decisão é da pessoa.
6. Escreva `.fsf/parecer-<PR>.md` com a ferramenta Write:

   ```
   ## Parecer da fábrica — gate de spec #<n> <título da story>

   | Item do checklist | Parecer | Evidência |
   |---|---|---|

   ### O que só você decide
   ### Recomendação

   ---
   Parecer por IA, numa sessão sem contexto de quem escreveu a spec. **A decisão de merge é sua.**
   ```

   Com GitHub, publique: `gh pr review <PR> --comment --body-file .fsf/parecer-<PR>.md`. O link do parecer na resposta é o do PR, pelo mesmo motivo (passo 3).
   No Mr. Whiz (GitHub Actions), o parecer é publicado do mesmo jeito e o job termina aí: **o Mr. Whiz nunca mergeia o PR da spec**, e você não escreve o marcador `<!-- fsf:review … -->` no parecer (ele é só do PR de código).
7. Registre o **Diário da execução** com `--etapa review` e responda curto: o resultado do `spec-check`, os ❌ e ⚠️, as decisões que são da pessoa, a recomendação e o link do parecer. Termine com: "**A decisão é sua: mergeie o PR para aprovar a spec**, ou peça os ajustes com `/fsf:spec <n>`."

## Diário da execução

Faça sempre, **antes da resposta final**, inclusive quando a etapa parou por erro, por falha de um script da fábrica ou no meio do caminho. Só pule quando a pré-checagem parou sem fazer nada (ex.: etapa já aprovada, falta uma etapa anterior). O diário é como a fábrica aprende: ele vai para uma issue pública do repo da fábrica, e o `/fsf:retro` transforma os problemas recorrentes em melhorias.

1. Escreva `.fsf/diario/relato.md` com a ferramenta **Write**, seguindo `${CLAUDE_PLUGIN_ROOT}/templates/diario.md` (troque os comentários pelo conteúdo). Seja concreto e honesto sobre os tropeços: "deu tudo certo" sem detalhe não ensina nada. **Nunca** escreva segredo, token, senha, URL de banco nem dado pessoal (o script também filtra, mas não conte com isso).
2. Rode:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/diario.mjs registrar --etapa review --resultado <ok|parcial|falhou> [--story <n>]
   ```

   Os fatos (o resultado de cada script da fábrica nesta execução) entram sozinhos.
3. Na resposta final, uma linha: `Diário: <url>` quando `postado: true`, ou `Diário: guardado em <arquivo> (<motivo>)` quando `postado: false`.
