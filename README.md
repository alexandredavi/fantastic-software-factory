# Fantastic Software Factory

A **Fantastic Software Factory** (`fsf`) é uma fábrica de produto e desenvolvimento conduzida por IA — do **discovery ao deploy** — como plugin do [Claude Code](https://claude.com/claude-code).

Você entra com uma ideia bruta. A fábrica conduz discovery, PRD, backlog, design system, protótipo, spec, código, testes, review, deploy e release. Você aprova cada etapa num Pull Request.

Na linha de produção trabalha o **Mr. Whiz**, o piloto automático: depois que você aprova o protótipo de uma story, ele escreve a spec; depois que você aprova a spec, ele faz o código, os testes e o review no GitHub Actions, cada etapa numa sessão nova.

> 🚧 Em construção. Acompanhe a série no YouTube *(link em breve)*.

## Instalação

```
/plugin marketplace add alexandredavi/fantastic-software-factory
/plugin install fsf@fsf
```

Os comandos ficam sob o namespace do plugin: `/fsf:status`, `/fsf:discovery` etc.

## Etapas

| Comando | O que faz | Artefato |
|---|---|---|
| `/fsf:discovery` | Ideia → problema, persona, concorrentes, proposta de valor e **nome do produto**; cria o repositório no GitHub com esse nome (pergunta dono e visibilidade). É a primeira etapa: roda numa pasta vazia, sem git | `docs/product/discovery.md` + repositório |
| `/fsf:setup` | Monta o app com o nome do produto: Next.js + shadcn/ui + regras de lint do DS e das camadas + workflows de CI e de labels | App + `.github/workflows/` + `docs/arquitetura.md` |
| `/fsf:prd` | Visão e escopo do MVP | `docs/product/prd.md` |
| `/fsf:backlog` | Épicos e stories com critérios em Gherkin, no GitHub Projects | Issues + `docs/specs/` |
| `/fsf:design-system` | Identidade, tokens oklch claro/escuro, contraste WCAG verificado, vitrine `/design` | `globals.css` + `docs/design/` |
| `/fsf:prototipo` | Telas navegáveis com o DS, PR com um link do preview da Vercel para cada rota e cada estado (`?estado=`) da spec; o workflow `fsf-preview` comenta a URL real quando o deploy termina | Código + preview + `.github/workflows/fsf-preview.yml` |
| `/fsf:spec` | Seção Técnica: modelo de dados, regras, contratos, troca dos mocks, plano de testes por AC; registra os padrões de código novos. Com o Mr. Whiz, roda no Actions depois do merge do protótipo (sem perguntas: as escolhas vão marcadas para "Decisões e riscos"); o merge do PR da spec é sempre seu | `docs/specs/<issue>-<slug>.md` + `docs/arquitetura.md` |
| `/fsf:dev` | Implementa a Técnica: schema + migração, regras com testes de unidade, server actions, mocks → dados reais | PR `Closes #<issue>` |
| `/fsf:testes` | Cada AC em Gherkin vira um teste Playwright com o ID no título; a rastreabilidade do CI exige todos | `e2e/<issue>-<slug>.spec.ts` |
| `/fsf:review` | Revisão numa sessão nova, sem contexto de quem escreveu, com o checklist do revisor (spec × código, dados, segurança, testes, DS, consistência com o código que já existe) + CI e rastreabilidade; achado Importante vira issue; fecha com um veredito de máquina (`bloqueia=sim/nao`). Com o Mr. Whiz, roda no Actions; o merge é seu ou, com `FSF_AUTOMERGE=dev`, do Mr. Whiz | Comentário de review no PR |
| `/fsf:deploy` | Migração do banco no build da Vercel (só com `FSF_MIGRATE=1`), runbook, estado dos deploys e rollback | `docs/deploy.md` |
| `/fsf:release` | release-please: versão e changelog em PT-BR a partir dos títulos dos PRs; o merge do Release PR é seu | `CHANGELOG.md` + tag |
| `/fsf:whiz` | Mr. Whiz, o piloto automático no GitHub Actions. Merge do protótipo → spec + parecer (o merge da spec é seu; `FSF_WHIZ_SPEC=manual` desliga). Merge da spec → dev, testes e review; com Bloqueia ou Importante no review, corrige no mesmo PR e revisa de novo (até 2 rodadas; `FSF_WHIZ_ACHADOS=manual` desliga); e o merge com `FSF_AUTOMERGE=dev`. Comentário `/whiz <o que mudar>` num PR da story → ajuste no mesmo PR, review de novo e resposta. Cada etapa numa sessão nova. Sem o Actions, `/fsf:whiz local <story>` faz o mesmo ciclo nesta máquina, cada etapa num subagente de contexto zerado, e trabalha nos achados do review (até 2 rodadas); merge só com `--automerge` | `.github/workflows/fsf-whiz.yml` |
| `/fsf:status` | Status: o que está em cada etapa e o próximo passo | — |
| `/fsf:painel` | Painel no navegador, só neste computador: a linha de produção (cada story de cada épico nas etapas protótipo, spec, dev, testes, review e merge), o que está aguardando você (sessões esperando resposta, merges de gate, bloqueios do review, o próximo passo) e as execuções do Mr. Whiz. Nas etapas com uma pessoa (a fundação e o protótipo), abre e continua a sessão do Claude Code pelo card, com as permissões e as perguntas respondidas na página, e faz o "Pedir mudança" num PR aberto. Nas etapas de agente, roda o Mr. Whiz nesta máquina com cada subagente legível, e cada execução do Actions tem o resumo dos jobs, dos passos e dos erros. `/fsf:painel motor` instala o motor das sessões (o Claude Agent SDK, fora do plugin); `/fsf:painel parar` fecha. Detalhes em [`docs/painel.md`](docs/painel.md) | — |
| `/fsf:retro` | Roda **no repo da fábrica**: lê o diário das execuções, agrupa os problemas recorrentes e abre um PR com as correções, cada uma com prova (teste ou eval) | PR no repo `alexandredavi/fantastic-software-factory` |

## Como funciona

- **Todo artefato entra por PR.** O merge é o gate humano; a fábrica aplica a label e move o card no GitHub Projects.
- **Mudança se pede no próprio PR.** Com o Mr. Whiz instalado, quem tem escrita no repo comenta `/whiz <o que mudar>` no PR do protótipo, da spec ou do código, sem abrir o Claude. O Mr. Whiz reage com 👀, ajusta no mesmo branch, roda os testes e o review de novo e responde no PR. Se o pedido muda o que já foi aprovado (outra tela, outra regra, um critério de aceite), ele volta à etapa no mesmo PR e registra a mudança em "Alterações depois da aprovação" na spec: nada muda em silêncio, o review avisa que o merge aprova também essa mudança, e esse merge é sempre seu.
- **Critérios de aceite têm ID** (`AC-12.1`) e cada um precisa de um teste. O CI falha se algum ficar descoberto.
- **O Design System é imposto**: lint barra estilos crus e o review checa o uso de componentes.
- **A arquitetura é imposta**: o lint barra import fora da camada (domínio sem framework e com o `db` por parâmetro; banco só no domínio), `eslint-disable` não tem efeito em `src/`, o CI barra migração destrutiva e regra de negócio da spec sem teste de unidade, e `docs/arquitetura.md` guarda os padrões que a spec cria e o review cobra.
- **A fábrica aprende com o uso.** Cada etapa deixa uma entrada no [diário](https://github.com/alexandredavi/fantastic-software-factory/issues?q=%22Di%C3%A1rio+da%22+in%3Atitle): os fatos dos scripts (o que falhou e por quê) e um autorrelato (retrabalho, atritos, desvios, sugestão), sem segredos nem dados pessoais. Repo de produto privado não publica: o diário fica local. `FSF_DIARIO=0` desliga. O `/fsf:retro` transforma o que se repete em correções.
- **As verificações rodam sem ninguém olhando; a decisão é sua.** Toda verificação nova é automática: teste, regex ou um juiz LLM de uma pergunta só. O `npm test` de todo PR roda o [`scripts/autonomia.test.mjs`](scripts/autonomia.test.mjs), que barra juiz instável capaz de deixar o CI vermelho sozinho (e pedir alguém para rodar de novo), grader que delega a uma pessoa e skill que pergunta sem saber seguir quando ninguém responde. O merge de cada gate continua seu.

Detalhes no [documento de design](docs/design.md).

## Stack assumida no produto

Next.js (App Router) · TypeScript · Neon Postgres · Drizzle · Better Auth · shadcn/ui · Vitest · Playwright · Vercel · release-please

## Licença

MIT
