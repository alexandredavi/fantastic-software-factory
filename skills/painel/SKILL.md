---
name: painel
description: Abre o painel da fábrica no navegador, um servidor local só de leitura com a linha de produção (épicos → stories × etapas), o que está aguardando a pessoa e as execuções do Mr. Whiz. Use quando a pessoa pedir "abre o painel", "painel da fábrica", "quero ver o roadmap", "mostra a linha de produção" ou "o que está esperando por mim" num repo de produto. Para fechar, "fecha o painel".
argument-hint: "[parar]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs *) PowerShell(node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs *)
---

# /fsf:painel

Sobe o painel da fábrica para o produto do diretório atual e devolve o endereço. O painel **só lê**: mostra o mesmo estado do `/fsf:status` (o `status.mjs` é a fonte da verdade), as execuções recentes do Mr. Whiz no Actions e o modo local, e os comandos para copiar. Não cria arquivos no repo, issues, labels nem PRs, e não muda nada no GitHub. O gate continua sendo o merge do PR.

> **Nunca edite os arquivos do plugin** (tudo em `${CLAUDE_PLUGIN_ROOT}`: scripts, templates e skills). Se um script da fábrica falhar, mostre o erro e pare: quem corrige o plugin é quem o mantém, não a etapa.

Rode cada comando exatamente como está, com a ferramenta **Bash** (também funciona no Windows via Git Bash), sem prefixos nem `cd`.

## Fechar (`$ARGUMENTS` = `parar`)

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs parar .
```

Diga em uma linha que o painel foi fechado (ou que não estava aberto) e pare.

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

   A saída é JSON: `{ ok, url }`. Com `ok: false`, mostre o `error` e a saída do comando do passo 1, e pare.

3. Responda em PT-BR, curto:

   ```
   Painel aberto em <url> (só neste computador).
   ```

   E, em uma linha cada: a **Linha de produção** mostra cada story nas etapas Protótipo, Spec, Dev, Testes, Review e Merge, agrupadas por épico; **Aguardando você** lista só o que depende da pessoa (os merges de gate, os bloqueios do review e o próximo passo), com o link do PR e o comando para copiar; a página se atualiza sozinha a cada 30 s; para fechar, `/fsf:painel parar`.

## Regras

- O servidor escuta só em `127.0.0.1`, numa porta a partir de 4317, e recusa pedidos de outra origem. Não proponha expor o painel na rede nem mudar a porta para outra máquina acessar.
- Sem GitHub (`gh` sem login ou repo sem remoto), o painel abre do mesmo jeito, com o aviso no topo: só as execuções do Actions e as stories ficam de fora.
- O painel não roda comandos. Os comandos aparecem para copiar e rodar numa sessão do Claude Code neste produto (por exemplo `/fsf:whiz local <n>`, o "Rodar aqui" do Mr. Whiz).
- Não rode o próximo comando da fábrica por conta própria depois de abrir o painel: só indique, como o `/fsf:status`.
