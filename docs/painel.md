# Painel da fábrica — proposta

| | |
|---|---|
| **Status** | P1 implementada na 0.15.0, P2 na 0.16.0 e P3 na 0.17.0 (18/12/2026): `/fsf:painel` com as sessões das etapas com uma pessoa e o Mr. Whiz nesta máquina, pelo Claude Agent SDK, e as execuções do Actions ligadas à story. D1 a D5 decididas (§9); o piloto local (§5.1) e a P4 continuam propostos |
| **Comando** | `/fsf:painel` (nome provisório) |
| **Referência** | Um kanban de sessões do Claude Code de uso interno de um colega, ligado ao Jira. Serve só de ideia: o painel é escrito do zero (design.md, Q4) |

## 1. Problema

Hoje o estado de um produto está espalhado: o `/fsf:status` no terminal, os PRs de gate no GitHub, os cards no GitHub Projects, as execuções do Mr. Whiz na aba Actions e as sessões no Claude Code. Com uma story, isso funciona. Com várias stories em paralelo e o Mr. Whiz rodando sozinho, fica difícil responder às duas perguntas que importam:

1. **Onde está cada coisa?** Qual épico, qual story, em que etapa, o que já foi aprovado.
2. **O que precisa de mim agora?** Um PR de gate para mergear, uma sessão parada esperando resposta, um review que bloqueou.

O painel é uma UI local que responde às duas, e que abre a sessão de trabalho da etapa a partir do próprio card.

## 2. Princípios

1. **Sessão só onde há uma pessoa no loop. O resto é agente.** Discovery, PRD, backlog, design system e protótipo são conversas e abrem sessão. Spec, dev, testes e review são do Mr. Whiz (Actions ou local): o painel mostra a saída e as ferramentas que o agente chamou, só para leitura, sem conversar com ele.
2. **Hierarquia antes de colunas.** Produto → fundação e épicos → stories → etapas → sessões e execuções. Tudo parte do épico, na ordem do backlog (que já é a prioridade).
3. **Small batch.** Uma sessão por story e etapa. Nada de uma sessão por épico tocando várias stories, nem de sessões encadeadas conversando entre si: quem orquestra é a fábrica (os gates e o Mr. Whiz), não uma sessão-mãe.
4. **O estado vem dos gates, não do quadro.** Não há card para arrastar. A etapa de cada story é a que o `status.mjs` calcula a partir do git e do GitHub (labels como consequência do merge, design.md Q17). Arrastar um card para "Done" não mergeia nada: é por isso que o painel não deixa.
5. **O painel não substitui o GitHub.** O merge continua no PR (o painel leva até ele). O painel mostra e encaminha; o gate continua onde está.

## 3. O que já existe

`scripts/status.mjs` (`collect()`) devolve em JSON quase tudo de que o painel precisa:

| Dado | Campo |
|---|---|
| Fundação: discovery, app, PRD, backlog, DS, deploy (no padrão, PR aberto ou branch local) | `artifacts` |
| Stories com etapa: `backlog → design-review → design-approved → spec-review → ready-for-dev → in-review → done` | `stories[].stage` |
| PR da etapa, veredito do review do commit atual, PR feito pelo Mr. Whiz, testes de aceite | `stories[].pr`, `.review`, `.fromWhiz`, `.acceptanceTests` |
| Mr. Whiz instalado, merge automático, spec pelo Mr. Whiz, Mr. Whiz local ativo | `whiz`, `automerge`, `whizSpec`, `whizLocal` |
| Próximo passo, com comando e motivo | `next` |
| Avisos (branches do Neon) | `avisos` |

Falta:

- **O épico de cada story.** O corpo da story tem `**Épico:** #N` (`backlog.mjs`), mas o `status.mjs` só lê `number,title,state,labels`. Basta pedir `body` ao `gh issue list` e extrair o número.
- **As execuções do Mr. Whiz no Actions** (`gh run list --workflow fsf-whiz.yml`) e as do Mr. Whiz local.
- **As sessões do painel**, com o vínculo sessão ↔ story e etapa (§5).

## 4. Visões

As três visões leem os mesmos dados. A diferença é a pergunta que cada uma responde.

### 4.1 Linha de produção (padrão)

Uma matriz. Linhas: as stories, agrupadas por épico, na ordem do backlog. Colunas: as etapas da story (Protótipo, Spec, Dev, Testes, Review, Merge). Cada célula diz o estado da etapa:

| Estado | Quando |
|---|---|
| Aprovado | O gate da etapa já foi mergeado |
| Aguardando você | PR de gate aberto, review liberou e falta o merge, sessão parada esperando resposta |
| Mr. Whiz rodando | Execução no Actions ou local em andamento |
| Bloqueado | Review com `bloqueia=sim`, CI vermelho, execução que falhou |
| A fazer | Ainda não chegou |

Acima das stories, uma faixa com a **fundação** do produto (discovery, setup, PRD, backlog, design system, deploy, release), com o mesmo código de estados.

**Por que não um kanban como padrão.** No kanban o card mostra só onde a story está agora. Perde o que já passou, achata a hierarquia (o épico vira uma etiqueta) e põe "esperando você" e "Mr. Whiz rodando" na mesma coluna. Na matriz, uma linha conta a história da story, e a pergunta "o que precisa de mim" é uma cor.

### 4.2 Aguardando você

Uma lista com só o que depende da pessoa, na ordem da fábrica (o `next` do status primeiro):

- PRs de gate para revisar e mergear (fundação, protótipo, spec, código liberado pelo review);
- sessões paradas pedindo resposta ou permissão (o card pisca, como na referência);
- reviews com Bloqueia ou Importante que sobraram depois das rodadas do Mr. Whiz;
- avisos do status (Neon perto do limite, deploy antes do dev).

É o equivalente do "a tela pisca para a sessão que precisa de mim", sem precisar olhar para cada sessão.

### 4.3 Quadro

O kanban clássico, para quem prefere: uma coluna por etapa do `status.mjs`, os cards das stories com o épico como etiqueta. Só leitura, pelo princípio 4.

### 4.4 Detalhe da story

Ao abrir um card: a spec (Produto, Design e Técnica), os critérios de aceite com o teste de cada um, os PRs, a linha do tempo das etapas, as **sessões** (conversas, para continuar) e as **execuções** do Mr. Whiz (saída e ferramentas chamadas, só leitura).

## 5. Sessões

- **Abrir a sessão da etapa.** Nas etapas com uma pessoa, o card tem "Abrir sessão", que roda o comando da etapa (o mesmo do `next`, por exemplo `/fsf:prototipo 12`) numa sessão do Claude Code ligada ao card. Depois, "Continuar" retoma a mesma sessão.
- **Pedido de mudança.** Num PR aberto da story, "Pedir mudança" é o equivalente local do comentário `/whiz`: abre uma sessão com `/fsf:prototipo <n> --pedido` (ou spec, ou dev).
- **Etapas de agente.** Spec, dev, testes e review não abrem sessão: mostram a execução do Mr. Whiz, no Actions ou nesta máquina (§5.1).
- **Atenção.** Uma sessão que terminou o turno com uma pergunta, ou que espera uma permissão, vai para "Aguardando você".
- **Onde fica o vínculo.** `.fsf/painel/sessoes.json` no produto, fora do git (como o `.fsf/diario`): `sessionId → { chave, titulo, comando, alvo, criada, atualizada, ultimoEstado, idDoSdk }`. As conversas continuam nos `.jsonl` do próprio Claude Code. O painel não tem banco.

**Como ficou na P2 (0.16.0).**

- **O que abre sessão.** As etapas da fundação que são conversa e ainda não entraram no branch padrão (discovery, setup, PRD, backlog, design system e deploy) e o protótipo da story no backlog ou no design-review. A chave é uma por story e etapa: abrir de novo devolve a mesma sessão. "Pedir mudança" aparece com um PR aberto em design-review, spec-review ou in-review, e cada pedido é uma sessão nova: o texto da pessoa vai citado para `.fsf/pedido.md` (o mesmo arquivo do pedido `/whiz`) e a sessão roda `/fsf:<etapa> <n> --pedido`.
- **O comando nunca vem do navegador.** A página só escolhe o alvo (`{ tipo: "story", story, acao }` ou `{ tipo: "fundacao", chave }`); o servidor confere o alvo contra o modelo atual do painel e tira o comando de uma lista fixa (`planoDaSessao`). O texto livre só existe no discovery (vai como argumento do comando) e no pedido de mudança (vai para o arquivo, citado).
- **Permissões e perguntas.** A sessão roda no modo de permissão padrão, com as configurações e os plugins da máquina e com o plugin da fábrica na versão do painel. Cada pedido de permissão e cada `AskUserQuestion` param a sessão até a pessoa responder no painel: Permitir, Permitir sempre nesta sessão (as sugestões do próprio Claude Code), Negar com o motivo, ou as opções da pergunta e uma resposta livre. "Interromper" nega o pedido pendente e para o turno.
- **Atenção.** "Sua vez", "Pede permissão" e "Fez uma pergunta" entram no contador do topo e no começo de "Aguardando você".
- **Continuar.** Uma sessão parada (o painel reiniciou ou ela terminou) é retomada com `resume` no id mais recente do Claude Code; a conversa anterior, lida do `.jsonl`, aparece na frente.
- **A conversa na página.** O texto do Claude aparece em markdown (um subconjunto: títulos, listas, tabelas, citações, código e links `https`), montado como árvore de dados e escrito com `createElement` e `textContent`. Cada ferramenta abre para mostrar a entrada e o resultado (cortados em 4 000 caracteres). A lista acompanha o fim da conversa; quem rolou para cima ganha o botão "Novas mensagens".

### 5.1 O Mr. Whiz pelo painel

O painel é um **segundo motor** do Mr. Whiz, não um substituto do Actions (D5).

- **Actions continua o padrão.** Só ele reage aos eventos com a máquina desligada (merge do protótipo, label `ready-for-dev`, comentário `/whiz`), roda várias stories em paralelo, uma por runner, e não depende de ninguém com o painel aberto.
- **"Rodar aqui", por story.** Nas etapas de agente, o card oferece o `/fsf:whiz local <n>` (ou `local <n> review`): o mesmo ciclo do Actions nesta máquina, cada etapa num subagente de contexto zerado, com o estado em `.fsf/whiz-local.json` e o merge pelas travas do `whiz-local.mjs`. O painel mostra cada subagente (etapa, estado e ferramentas chamadas), só para leitura.
- **Piloto local (opcional).** Com o painel aberto, quando o `status.mjs` mostra uma story pronta para a spec ou para o dev, o painel dispara o modo local, uma story por vez (o `whiz-local.mjs` já recusa uma segunda em andamento). Faz sentido sem o Mr. Whiz instalado no Actions: com os dois ligados, a mesma etapa rodaria duas vezes, e o painel recusa ligar o piloto local nesse caso.
- **O que não muda.** O `fsf-gates.yml` continua no Actions (as labels no merge não usam modelo). O merge continua seu, ou do Mr. Whiz só com `--automerge` e as mesmas travas. O pedido `/whiz` por comentário no PR continua sendo do Actions; no painel, o equivalente é "Pedir mudança" (§5).
- **O que se ganha.** Você lê o que o agente fez sem abrir os logs do Actions, roda no login do Claude Code da máquina (sem `ANTHROPIC_API_KEY` nem `CLAUDE_CODE_OAUTH_TOKEN` no repositório) e não espera runner.
- **Paralelismo local fica de fora.** Várias stories ao mesmo tempo nesta máquina pediriam um worktree por story e sessões concorrendo pela mesma máquina, que é o problema que motivou o "small batch" (§2). Se um dia fizer falta, é uma decisão própria.

**Como ficou na P3 (0.17.0).**

- **"Rodar o Mr. Whiz nesta máquina".** O botão aparece no detalhe da story quando o painel já mostrava o `/fsf:whiz local <n>` para copiar (story pronta para a spec ou para o dev, ou com o review por refazer), e some com a story rodando no Actions ou com o modo local ocupado por outra story. Ele abre uma sessão do painel com esse comando, tirado da mesma lista fixa (`planoDaSessao`); a chave inclui o estágio, então a spec e o dev da mesma story são sessões separadas.
- **Os subagentes, legíveis.** A sessão pede ao Agent SDK o texto dos subagentes (`forwardSubagentText`). Cada mensagem de um subagente traz o id da chamada da ferramenta `Agent` que o abriu, e a página aninha o texto, as ferramentas e os resultados dentro dessa chamada, com o número de ferramentas no título. O prompt que o Mr. Whiz manda ao subagente não se repete como "Você". Um pedido de permissão que vem de um subagente diz isso no título. Na sessão retomada, os subagentes voltam das transcrições próprias (`listSubagents` e `getSubagentMessages`), logo depois da chamada que os abriu.
- **As execuções do Actions ligadas à story.** O `fsf-whiz.yml` v13 dá a cada execução um nome com o número da story e a etapa (`Story #12 · dev`, `Story #12 · spec · review`, `Story #12 · dev · achados 2`) ou o número do PR do pedido `/whiz` (`PR #30 · comentário`). O nome usa só os números e as opções do disparo (que só quem tem escrita no repositório faz), nunca o título da issue nem o texto de um comentário; o painel só liga a story quando o número é só dígitos, e mostra o nome como texto. O painel liga cada execução à story pelo nome (o PR leva à story dona dele) e esconde as que o filtro do job ignorou (comentário sem `/whiz`, outra label). Produtos ainda na v12 continuam ligados só pelo evento `issues`, como na P1.
- **O resumo de uma execução.** "Resumo" abre, na própria lista, os jobs, os passos que rodaram (os pulados ficam de fora) e as anotações de erro e de aviso do run (até 20, com 4 000 caracteres cada), tudo escrito como texto. O servidor só consulta o `gh` para uma execução que ele mesmo listou; a que terminou fica guardada, a que está rodando é lida de novo depois de 10 s.
- **O piloto local ficou para depois.** Nada dispara o modo local sozinho: cada execução nesta máquina começa num clique.

**Limite conhecido (o mesmo da referência).** As sessões criadas pelo painel são execuções próprias do Claude Code. Elas usam o login, as skills e os plugins da máquina, mas não aparecem ao vivo no app desktop, e o painel não espelha as sessões abertas no desktop.

## 6. Arquitetura

- `/fsf:painel` (uma skill) sobe `node ${CLAUDE_PLUGIN_ROOT}/scripts/painel.mjs servir . --abrir` no diretório do produto, só em `127.0.0.1` (porta 4317 ou a próxima livre), confere `Host` e `Origin`, recusa escrita e abre o navegador. O endereço e o pid ficam em `.fsf/painel/servidor.json`; `painel.mjs parar` encerra.
- `GET /api/painel` devolve o modelo da página: o `collect()` do `status.mjs` (com o épico de cada story), o `gh run list` do `fsf-whiz.yml` e o estado do Mr. Whiz local, já convertidos em etapas, ações e "aguardando você" (`montarPainel`, função pura e testada). A coleta roda num processo filho e fica em cache por 25 s; `?atualizar` força uma nova.
- **As rotas de sessão (P2).** `GET /api/sessoes` devolve a lista, o estado do motor e o token da página; `GET /api/sessoes/<id>` devolve uma sessão com os eventos; `GET /api/eventos` é um fluxo SSE com os eventos de todas. As escritas são `POST /api/sessoes` (abrir) e `POST /api/sessoes/<id>/{mensagens,respostas,interromper,encerrar}`, e cada uma exige, além do `Host`: `Origin` igual à do painel, o cabeçalho `X-FSF-Token` (um segredo aleatório por servidor, comparado em tempo constante; outro site não consegue ler o `GET /api/sessoes`) e `Content-Type: application/json` (um formulário de outro site não passa), com corpo de até 64 KB. Código em `scripts/painel-sessoes.mjs`.
- **As execuções (P3).** O `gh run list` traz as 50 mais recentes do `fsf-whiz.yml`; o nome de cada uma (o `run-name` da v13) diz a story e a etapa (§5.1). `GET /api/execucoes/<id>` devolve o resumo de uma delas, lido com `gh run view <id> --json` e as anotações de até 5 jobs (`gh api .../check-runs/<job>/annotations`). O id precisa ser só dígitos e estar na lista que o painel mostrou; fora disso, 404 sem chamar o `gh`.
- A interface é HTML, CSS e JS sem build, servida pelo próprio servidor. Assim o plugin continua sem dependências de runtime (`package.json`).
- **O motor das sessões** é o Claude Agent SDK (D2, §9), na versão fixada em `scripts/painel-motor.mjs`. `/fsf:painel motor` instala com o npm fora do plugin, no cache do usuário (`~/.cache/fsf/painel-motor/<versão>` no Linux, `~/Library/Caches/...` no macOS, `%LOCALAPPDATA%\fsf\...` no Windows; `FSF_PAINEL_MOTOR` troca a pasta). Sem o motor, o painel funciona como na P1 e mostra o comando para instalar.

## 7. E uma UI pronta?

A dúvida da conversa foi se não daria para usar uma UI existente em vez de manter código.

- **Open WebUI** é uma interface de chat para modelos por API (Ollama e APIs compatíveis com a da OpenAI). Ela não roda sessões do Claude Code com as skills, os plugins, as permissões e os worktrees da máquina, e não sabe nada de épicos, stories e gates. Não serve como base.
- **O app desktop e o claude.ai/code** já têm sessões, mas não têm a visão de roadmap nem sabem dos gates da fábrica.

- **AI Elements** (componentes de chat sobre o shadcn/ui, avaliado na P2) cobre a conversa, a ferramenta, a confirmação e a pergunta. Pede React, Tailwind e um build, e os componentes falam os tipos do AI SDK da Vercel, não os do Agent SDK. Adotar agora traria um build e um bundle versionado para um painel que roda sem dependências. A P2 aproveitou o desenho dos componentes (markdown, ferramenta que abre, acompanhar o fim da conversa) em JS puro. Volta a valer a pena se o painel virar um app maior: aí, um `painel-ui` com build, versionando só os arquivos gerados.

O que falta é justamente a parte específica da fábrica: a hierarquia, os gates e o "o que precisa de mim". A parte genérica, o chat de uma sessão, é pequena sobre o motor do Claude Code. Por isso o painel foi escrito.

## 8. Fases

| Fase | Entrega | Resolve |
|---|---|---|
| P1 | Painel só leitura: linha de produção, aguardando você e detalhe da story, sobre o `status.mjs` e o `gh run list`. Cada ação é um link (PR, Actions) ou o comando para copiar | "Onde está cada coisa" e "o que precisa de mim", sem nenhuma sessão nova |
| P2 | Sessões nas etapas com uma pessoa: abrir, continuar, pedir mudança, permissões e o sinal de atenção | O human in the loop a partir do card |
| P3 | O Mr. Whiz pelo painel (§5.1): "Rodar aqui" e os subagentes do modo local legíveis, o resumo dos jobs do Actions e, depois, o piloto local | Ler o que o agente fez sem conversar com ele, e rodar sem o Actions |
| P4 | O quadro (4.3) e vários produtos no mesmo painel | — |

A P1 já entrega a maior parte do valor e não depende do motor.

**Limites conhecidos da P3.** Não foi conferido de ponta a ponta, com um modelo e um repositório reais: o nome da execução calculado pelo GitHub (a expressão foi conferida no YAML, não num run), as anotações lidas pelo `gh api` e o formato real das mensagens de subagente (`parent_tool_use_id` no texto encaminhado e nas transcrições lidas na retomada). Se o SDK não trouxer esse id, o subagente aparece solto na conversa, não some.

**Limites conhecidos da P2.** O plugin da fábrica entra na sessão pelo caminho do painel (`plugins`), para os `/fsf:*` rodarem na mesma versão; se a mesma versão também estiver instalada pelo marketplace, não foi conferido se o Claude Code carrega as duas. As sessões vivas ficam na memória do servidor: fechar o painel encerra o turno em andamento (a conversa fica no `.jsonl` e continua com "Continuar"). Abrir uma sessão gasta o login ou a chave do Claude Code da máquina, como qualquer sessão.

## 9. Decisões

D1 a D4 seguem a recomendação (aprovada em 18/12/2026 para começar a P1). A D2 foi decidida para a P2.

| ID | Decisão | Opções | Recomendação |
|---|---|---|---|
| D1 | Visão padrão | Linha de produção, Aguardando você ou Quadro | Linha de produção, com "Aguardando você" como contador fixo no topo |
| D2 | Motor das sessões | (a) Claude Agent SDK, como a referência: permissões (`canUseTool`), fila de mensagens, interrupção e `resume` prontos. É a primeira dependência de runtime do plugin, instalada fora dele (num cache do usuário) e com versão fixada. (b) A CLI `claude -p` com `--input-format stream-json --output-format stream-json` e `--resume`, como subprocesso: sem dependência, mas o pedido de permissão interativo exige uma ferramenta MCP de permissão própria | **Decidido (18/12/2026):** (a), na versão 0.3.353, fixada. Permissão e interrupção são o centro de uma sessão com uma pessoa no loop |
| D3 | Um produto por painel ou vários | O painel sobe no diretório de um produto, ou lista os produtos da máquina | Um por painel na P1; vários na P4 |
| D4 | Nome | `/fsf:painel`, `/fsf:linha`, `/fsf:ui` | `/fsf:painel` |
| D5 | O painel orquestra o Mr. Whiz? | Só mostra o do Actions; substitui o Actions; ou vira um segundo motor | **Decidido (18/12/2026):** segundo motor. O Actions continua o padrão; o painel oferece "Rodar aqui" por story e, opcional, o piloto local, uma story por vez (§5.1) |

## 10. Fora de escopo

- Jira e qualquer outro gestor de tarefas: o fluxo é o GitHub (design.md, Q8).
- Mover card à mão, e o merge feito pelo painel: o gate é o PR (§2, princípio 4).
- Servir o painel na rede ou para várias pessoas.
