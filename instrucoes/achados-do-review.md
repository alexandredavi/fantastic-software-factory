# Trabalhar nos achados do review (`--achados`)

Trecho comum do `/fsf:dev` e do `/fsf:spec` quando `$ARGUMENTS` traz `--achados`. Quem chama é o Mr. Whiz numa **rodada de correção**: o review do PR de código (ou o parecer do PR da spec) apontou o que corrigir, e a mesma story volta à etapa **no mesmo PR**. No GitHub Actions, a rodada é uma execução nova do `fsf-whiz` (`achados=true`). Nesta máquina, é um subagente do `/fsf:whiz local`. Nos dois, ninguém responde (`rodandoNoWhiz: true`): não pergunte nada.

## O que corrigir

1. Leia `.fsf/achados.md` com **Read**. É o review (ou o parecer) mais recente da fábrica no PR. Sem esse arquivo, pare com `Parei: sem o review a corrigir (.fsf/achados.md).`
2. Vá para o branch do PR aberto da story: `node ${CLAUDE_PLUGIN_ROOT}/scripts/sync.mjs . --to <branch>` (`feat/<n>-…` no dev, `docs/spec-<n>-…` na spec). Nunca abra outro PR.
3. Corrija:
   - **PR de código:** todo achado **Bloqueia** e **Importante** da tabela, e o CI vermelho que o review relatou. Um **Menor** só quando for simples e não mudar o que a spec aprovou.
   - **PR da spec:** todo item ❌ do checklist do parecer. Os ⚠️ só quando a correção for óbvia. **Nunca** decida o que está em "O que só você decide": essas decisões são da pessoa, no merge.
4. **Não mude o que já foi aprovado** para atender um achado. Se a correção pede outra tela, outra regra de negócio ou um AC diferente do que a spec (ou o protótipo) aprovou, **não corrija**. Diga na resposta final qual achado ficou e por quê: a decisão é da pessoa (ela pode pedir com `/whiz <o que mudar>` no PR). Um achado que você julgar errado também fica, com o motivo.
5. Siga as regras de sempre da etapa: nada de `eslint-disable`, `test.skip` ou `test.fixme`, e não afrouxe um teste de aceite. Rode a **verificação** da etapa até ficar verde.

## Atualizar o PR

Antes do gate, escreva `.fsf/achados-corrigidos.md` com a ferramenta **Write**: na primeira linha o título `## Achados corrigidos` (é por ele que o painel reconhece o comentário) e uma tabela `| Achado | O que mudou | Arquivos |`, com uma linha por achado do review: os corrigidos (o que mudou, em uma frase) e os que ficaram (`ficou: <motivo>`), citando a issue de cada Importante (`#<n>`). Depois, use **o mesmo comando do `gate.mjs`** da etapa (ele faz o commit e o push no mesmo branch), com `--comment-file .fsf/achados-corrigidos.md` a mais: o PR já existe e o corpo dele não é reescrito, então é esse comentário, com o commit novo, que mostra no PR o que a rodada corrigiu. Ponha também no `--summary` quais achados a rodada corrigiu e quais ficaram. Não feche issues: a issue de um Importante corrigido fecha quando a pessoa conferir ou no merge. Sem nada para corrigir (todos os achados ficaram, pelo item 4), não rode o gate e diga isso na resposta final.

## Fechar

A resposta final começa com `Achados: <x> corrigidos, <y> ficaram`, seguida de uma linha por achado que ficou, com o motivo. Registre o diário da etapa normalmente. O review de novo é do Mr. Whiz (próximo passo do job ou do orquestrador local), não seu.
