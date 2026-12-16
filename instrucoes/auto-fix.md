# Deixar o PR vigiado pelo Auto-fix

Trecho comum das etapas que abrem ou atualizam um PR pelo `gate.mjs`. A skill da etapa manda ler este arquivo logo depois do gate. Ele **nunca trava a etapa**: se qualquer passo daqui falhar, diga o erro em uma linha e siga para o fechamento.

## Quando

Logo depois de o `gate.mjs` devolver `opened: true` com `url` (PR novo, `existed: false`, ou PR já aberto e atualizado, `existed: true`). Com `opened: false` ou `ok: false` não há PR para vigiar: pule este arquivo.

## Ligar o Auto-fix

O Auto-fix é do **app desktop do Claude Code**: o app acorda esta sessão quando o CI do PR falhar, quando houver conflito e quando chegar comentário de revisão.

1. **No GitHub Actions** (o Mr. Whiz; a variável `GITHUB_ACTIONS` existe) → não tente. Pule em silêncio.
   **No Mr. Whiz local** (`whizOnde: "local"` no status da etapa: você é um subagente do `/fsf:whiz local`) → também não tente: quem liga o Auto-fix, no fim, é a sessão que orquestra. Pule em silêncio.
2. Carregue as ferramentas com a ferramenta **ToolSearch**, numa chamada só: `select:mcp__ccd_pr__get_status,mcp__ccd_pr__bind_pr,mcp__ccd_pr__set_monitor,mcp__ccd_pr__unbind_pr`. Se `mcp__ccd_pr__bind_pr` e `mcp__ccd_pr__set_monitor` não vierem (CLI no terminal, outro cliente), pule o resto e diga, no fechamento, uma linha: `Auto-fix: indisponível fora do app desktop do Claude Code; acompanhe o CI no PR.`
3. Chame `mcp__ccd_pr__get_status`.
   - Nenhum PR ligado → `mcp__ccd_pr__bind_pr` com a `url` do JSON do gate.
   - Ligado a **outro** PR (ex.: a mesma sessão já abriu o gate da etapa anterior, quase sempre já mergeado ou fechado) → `mcp__ccd_pr__bind_pr` com a `url` do gate, direto. Não desligue o PR antigo: um PR mergeado ou fechado não acorda a sessão, e desligar pede uma aprovação a mais. Use o `mcp__ccd_pr__unbind_pr` (com a url do PR antigo, e depois o `bind_pr` de novo) só se o `bind_pr` recusar por causa do PR antigo.
   - Já ligado a este PR → siga.
4. Chame `mcp__ccd_pr__set_monitor` com `url` (a do gate), `auto_fix: true` e `address_comments: true`.
5. No fechamento, uma linha: `Auto-fix: ligado no <url>; esta sessão é acordada se o CI falhar ou chegar comentário.`

**O app recusou** (`bind_pr` ou `set_monitor` negado pelas permissões da sessão, PR aberto por outra conta do `gh`): é esperado em alguns modos de permissão e não é erro da etapa. Não tente de novo nem peça a aprovação de outro jeito. No fechamento, a linha fica: `Auto-fix: não liguei no <url> (<motivo>). Para ligar, use o controle de Auto-fix do PR no app do Claude Code.`

Não ligue o merge automático (`set_auto_merge`): o merge do gate é da pessoa.

## Ao receber um `<ci-monitor-event>`

O evento chega como mensagem própria do app. Antes de agir, confira se há algo a fazer:

1. **Commit já substituído.** Rode `git rev-parse HEAD` e compare com o commit (head) do evento. Se a falha é de um commit diferente do HEAD atual (um push mais novo já está no PR), **ignore**: diga em uma linha que a falha é de um commit antigo e espere o resultado do CI do HEAD.
2. **Comentário automático da Vercel** (autor `vercel[bot]` ou `vercel`, com a tabela de deploy e o link do preview) **não é pedido de mudança**: nada a fazer. O mesmo vale para outros bots que só informam (deploy, cobertura). Só mude código por comentário de uma pessoa, ou de um bot que aponte um problema concreto.
3. **Falha real no HEAD** (CI vermelho no commit atual, conflito, comentário de revisão de uma pessoa):
   - Leia o log do job que falhou e corrija a causa, com as mesmas regras da etapa: não desligue regra de lint, nada de `eslint-disable`, `test.skip` ou `test.fixme`, e não afrouxe um teste de aceite para ele passar. Teste de aceite que falha porque o app deixou de cumprir o AC é bug do app: corrija o app.
   - Rode de novo a verificação da etapa (o mesmo passo "Verificar" da skill) até ficar verde.
   - Atualize o PR com **o mesmo comando do `gate.mjs`** da etapa (ele faz o commit e o push no mesmo branch e comenta no PR). Não use `git push` à mão.
   - Conflito com a `main`: `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to <branch do PR>` e siga o que ele disser; se ficar `blocking: true`, mostre o `reason` e pergunte.
4. **Nunca mergeie** o PR: o merge é o gate humano.

Se a correção mudar arquivos fora dos `--paths` da etapa, pare e explique em vez de ampliar o PR.
