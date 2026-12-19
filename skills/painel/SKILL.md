---
name: painel
description: Abre o painel da fábrica no navegador, um servidor local com a linha de produção (épicos → stories × etapas), o que está aguardando a pessoa, as execuções do Mr. Whiz e as sessões do Claude Code das etapas com uma pessoa (abrir, continuar, pedir mudança no PR, responder permissões e perguntas) e o Mr. Whiz rodando nesta máquina, com cada subagente legível. Use quando a pessoa pedir "abre o painel", "painel da fábrica", "quero ver o roadmap", "mostra a linha de produção" ou "o que está esperando por mim" num repo de produto. Para fechar, "fecha o painel"; para instalar o motor das sessões, "/fsf:painel motor".
argument-hint: "[parar | motor]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs *)
---

# /fsf:painel

Sobe o painel da fábrica para o produto do diretório atual e devolve o endereço. O painel mostra o mesmo estado do `/fsf:status` (o `status.mjs` é a fonte da verdade), as execuções recentes do Mr. Whiz no Actions e o modo local, e os comandos para copiar. Com o motor instalado, ele também abre e continua as **sessões** das etapas com uma pessoa no loop (a fundação e o protótipo) e o "Pedir mudança" num PR aberto, e a pessoa responde às permissões e perguntas da sessão na própria página. Nas etapas de agente, "Rodar o Mr. Whiz nesta máquina" abre o `/fsf:whiz local <n>` como sessão, com cada subagente aninhado na chamada que o abriu (as ferramentas dele e, recolhido, o que ele disse e o resultado final), e cada execução do Actions tem um "Resumo" com os jobs, os passos e as anotações de erro. A pessoa escolhe no painel o modo de permissão das sessões do produto (Perguntar, o padrão, Aceitar edições ou Auto); o que ainda pedir permissão aparece na página. No detalhe da story ficam os achados do último review da fábrica no PR e o que entrou depois de cada review, e no fim da linha de produção o consumo dos últimos 7 dias por produto e etapa. O painel não mergeia nem muda labels: o gate continua sendo o merge do PR.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

Rode cada comando exatamente como está, com a ferramenta **Bash** (também funciona no Windows via Git Bash), sem prefixos nem `cd`.

## Fechar (`$ARGUMENTS` = `parar`)

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs parar .
```

Diga em uma linha que o painel foi fechado (ou que não estava aberto) e pare.

## Instalar o motor das sessões (`$ARGUMENTS` = `motor`)

As sessões rodam pelo Claude Agent SDK, que fica **fora do plugin**, no cache do usuário, com a versão fixada. É uma instalação única, de uns 380 MB (o SDK traz o Claude Code de cada sistema).

1. Mostre a pasta e o estado:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs motor
   ```

   Com `instalado: true`, diga em uma linha que o motor já está instalado e pare.

2. Instale (pode levar alguns minutos):

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs motor instalar
   ```

   Com `ok: false`, mostre o `error` e pare. Com `ok: true`, diga em uma linha onde ficou e que basta recarregar o painel (não precisa reiniciar o servidor).

## Abrir

1. Suba o servidor **em segundo plano** (Bash com `run_in_background: true`), porque ele fica rodando até ser fechado:

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs servir . --abrir
   ```

   Se o painel deste produto já estiver aberto, o comando só devolve o endereço dele e termina.

2. Pegue o endereço (espera o servidor responder, até 20 s):

   ```
   node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs endereco .
   ```

   A saída é JSON: `{ ok, url, motorInstalado }`. Com `ok: false`, mostre o `error` e a saída do comando do passo 1, e pare.

3. Responda em PT-BR, curto:

   ```
   Painel aberto em <url> (só neste computador).
   ```

   E, em uma linha cada: a **Linha de produção** mostra cada story nas etapas Protótipo, Spec, Dev, Testes, Review e Merge, agrupadas por épico; **Aguardando você** lista só o que depende da pessoa (as sessões esperando resposta, os merges de gate, os bloqueios do review e o próximo passo); no detalhe de uma story ou etapa da fundação, **Sessões** abre a sessão da etapa ou pede mudança no PR aberto, e o modo de permissão das sessões fica ali; o detalhe da story mostra os achados do review da fábrica; **Consumo dos últimos 7 dias** soma as sessões do painel e o Mr. Whiz no Actions; a página se atualiza sozinha a cada 30 s; para fechar, `/fsf:painel parar`.

   Com `motorInstalado: false`, acrescente uma linha: para abrir sessões pelo painel, `/fsf:painel motor` (uma vez por máquina).

## Regras

- O servidor escuta só em `127.0.0.1`, numa porta a partir de 4317, e recusa pedidos de outra origem. Não proponha expor o painel na rede nem mudar a porta para outra máquina acessar.
- Sem GitHub (`gh` sem login ou repo sem remoto), o painel abre do mesmo jeito, com o aviso no topo: só as execuções do Actions e as stories ficam de fora.
- As sessões do painel rodam só os comandos de uma lista fixa (o comando da etapa da fundação, `/fsf:prototipo <n>` e `/fsf:<etapa> <n> --pedido`), conferidos contra o estado atual do produto; a página só escolhe a story ou a etapa. Spec, dev, testes e review continuam do Mr. Whiz: no Actions, ou nesta máquina com "Rodar o Mr. Whiz nesta máquina" (o `/fsf:whiz local <n>`, também para copiar). O painel não dispara o modo local sozinho.
- As execuções do Actions se ligam à story pelo nome que o `fsf-whiz.yml` v13 dá a cada uma. Num produto ainda na v12, só as disparadas pela label `ready-for-dev` aparecem na story; o `/fsf:whiz` avisa que o workflow está velho e atualiza com o sim da pessoa.
- O modo de permissão das sessões fica em `.fsf/painel/preferencias.json` do produto (fora do git) e vale para as sessões novas, as retomadas e as que estão rodando. O painel oferece só Perguntar, Aceitar edições e Auto: não proponha pular as permissões.
- O consumo é uma estimativa do próprio Claude Code (o `total_cost_usd` de cada sessão do painel e de cada sessão do Mr. Whiz, lido do log da execução do Actions), não a fatura, e não inclui sessões abertas fora do painel. Fica num registro da máquina, na pasta de cache do usuário (`<cache>/fsf/painel/consumo.json`). O limite semanal da assinatura só aparece depois que uma sessão do painel rodou um turno nesta semana.
- Cada sessão usa o login do Claude Code desta máquina e gasta como qualquer outra sessão. Fechar o painel encerra o turno em andamento; a conversa fica salva e continua pelo botão "Continuar".
- Não rode o próximo comando da fábrica por conta própria depois de abrir o painel: só indique, como o `/fsf:status`.
