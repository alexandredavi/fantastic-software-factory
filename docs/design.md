# Fantastic Software Factory — Documento de Design

> A Fantastic Software Factory (`fsf`; até a 0.5.2, **esteira**) é uma fábrica de produto e desenvolvimento conduzida por IA, do discovery ao deploy, construída como plugin do Claude Code e demonstrada numa série do YouTube.

| | |
|---|---|
| **Status** | Aprovado (sessão de design de 26/11/2026) |
| **Escopo** | Temporada 1 do canal + fábrica v1 |
| **Idioma** | Vídeos e docs em PT-BR; código, arquivos e identificadores em inglês; slash commands em PT-BR |
| **Comandos** | Skills de plugin ficam sob o namespace do plugin: `/fsf:<etapa>` (ex.: `/fsf:discovery`, `/fsf:status`) |

---

## 1. Contexto e objetivo

Mostrar, em vídeo, que é possível levar um produto de **ideia bruta → produção** com IA conduzindo cada etapa, e humanos aprovando nos pontos de decisão — com um processo crível, auditável e reproduzível.

A fábrica é o **entregável reutilizável** do canal: quem assiste instala o plugin e roda com a própria ideia. O produto construído é só o caso de uso.

### Objetivos

- Fábrica completa cobrindo produto (discovery, PRD, backlog), design (DS, protótipo) e engenharia (spec, dev, testes, review, deploy, release).
- Gates humanos explícitos e visíveis.
- Rastreabilidade ponta a ponta: critério de aceite → teste → CI.
- Tudo público, gratuito para reproduzir (free tiers) e com custo de IA transparente.

### Não-objetivos

- Fábrica de produção de conteúdo (roteiro, gravação, edição) — fora deste design.
- Observabilidade, analytics de produto e documentação de usuário final — fora da T1.
- Qualquer vínculo com a APIPASS: contas, repositórios e skills são pessoais e escritos do zero. Aprendizado pode ser reaproveitado; texto e estrutura das skills da empresa, não.

---

## 2. Visão geral

```mermaid
flowchart LR
  subgraph Produto
    D[/discovery/] --> P[/prd/] --> B[/backlog/]
  end
  subgraph Design
    DS[Design System] --> PR[/prototipo/]
  end
  subgraph Engenharia
    S[/spec/] --> DV[/dev/] --> T[/testes/] --> R[/review/] --> DP[deploy] --> RL[/release/]
  end
  B --> DS
  PR --> S

  classDef gate fill:#fff3cd,stroke:#d39e00
```

Cada etapa produz um **artefato versionado** que entra por **Pull Request**. O merge do PR é o gate humano; ao mergear, a fábrica aplica a label correspondente e move o card no GitHub Projects.

`/fsf:status` mostra a qualquer momento o estado do produto: o que está em cada etapa e qual o próximo passo.

---

## 3. Etapas

| # | Comando | Entrada | Artefato | Gate (PR) | Efeito no merge |
|---|---|---|---|---|---|
| 1 | `/fsf:discovery` | Ideia bruta (1 parágrafo) | `docs/product/discovery.md` — problema, persona, concorrentes, proposta de valor, nome | PR de docs | — |
| 2 | `/fsf:prd` | discovery.md | `docs/product/prd.md` — visão, escopo do MVP, fora de escopo, métricas de sucesso | PR de docs | — |
| 3 | `/fsf:backlog` | prd.md | Issues de épicos e stories (user story + Gherkin com IDs) no GitHub Projects, priorizadas | PR com `docs/specs/<issue>-<slug>.md` (seção de produto) | Stories em `Backlog` |
| 4 | `/fsf:design-system` | discovery.md (marca) | `docs/design/`, tokens em CSS vars, tema shadcn light/dark, regra de lint | PR de código | — |
| 5 | `/fsf:prototipo` | Stories + DS | Telas navegáveis em shadcn com os tokens | PR com preview Vercel | label `design:approved` nas stories cobertas |
| 6 | `/fsf:spec` | Story + protótipo | Seção técnica em `docs/specs/<issue>-<slug>.md` — modelo de dados, contratos, decisões | PR de docs | labels `spec:approved` + `ready-for-dev` |
| 7 | `/fsf:dev` | Spec aprovada | Implementação em `feat/<issue>-<slug>` | PR com `Closes #<issue>` + preview | — |
| 8 | `/fsf:testes` | Gherkin da story | Vitest + `e2e/<issue>-<slug>.spec.ts` referenciando os IDs dos ACs | Mesmo PR do dev | — |
| 9 | `/fsf:review` | PR aberto | Review por IA (correção, DS, rastreabilidade) comentado no PR | Aprovação humana + merge | Issue fechada, card em `Done` |
| 10 | deploy | Merge na `main` | Produção na Vercel, migrations aplicadas | Automático pós-merge | — |
| 11 | `/fsf:release` | Commits convencionais | Release PR do release-please, `CHANGELOG.md`, tag de versão | Merge do release PR | Versão publicada |

**Ordem de gravação** = ordem da tabela (protótipo **antes** da spec técnica: valida-se a experiência antes de desenhar a implementação).

---

## 4. Agentes

Cada comando é uma skill com template de artefato próprio, delegando a subagentes por papel:

| Subagente | Atua em |
|---|---|
| **PM** | discovery, prd, backlog |
| **Designer** | design system, protótipo |
| **Dev** | spec, dev |
| **QA** | testes, verificação de rastreabilidade |
| **Reviewer** | review (correção, aderência ao DS, cobertura de ACs) |

---

## 5. Gates, labels e estados

O PR é sempre o gate; labels são **consequência** do merge, não input manual.

```mermaid
stateDiagram-v2
  [*] --> Backlog: /backlog (merge)
  Backlog --> DesignApproved: /prototipo (merge) → design:approved
  DesignApproved --> ReadyForDev: /spec (no Mr. Whiz v9, pelo Actions) + merge humano → spec:approved + ready-for-dev
  ReadyForDev --> InReview: /dev abre PR
  InReview --> Done: /review + merge humano, ou merge do Mr. Whiz com FSF_AUTOMERGE=dev (Closes #)
  Done --> [*]
```

- **T1:** tudo roda local; os comandos **leem** o estado das labels para saber o que fazer a seguir.
- **Ep12 ("Mr. Whiz"):** dev, testes e review migram para GitHub Actions com a Claude Code Action, disparados pela label `ready-for-dev`.
- **Mr. Whiz v8 (merge automático, opcional):** com a variável `FSF_AUTOMERGE=dev`, o gate de código passa para a IA. O Mr. Whiz mergeia o PR da story num passo de shell (o modelo nunca recebe `gh pr merge`) quando o review **daquele job**, para o commit atual, termina com `bloqueia=nao` e o CI desse commit está verde. A label `fsf:segurar` segura um PR. Os outros gates, inclusive o da spec, continuam humanos.
- **Mr. Whiz v9 (spec pelo Mr. Whiz, ligada por padrão):** o merge do protótipo também dispara o Mr. Whiz, na etapa `spec`: ele roda `/fsf:spec` e o parecer do `/fsf:review` no PR da spec. O Mr. Whiz **nunca** mergeia esse PR (o passo de merge só existe na etapa `dev`): o gate da spec continua humano. Sem ninguém para consultar, a spec segue as recomendações e marca cada escolha com `(escolha do Mr. Whiz)` em "Decisões e riscos", e o parecer lista todas. `FSF_WHIZ_SPEC=manual` desliga; *Run workflow* com `etapa=spec` roda à mão.
- **Mr. Whiz v11 (pedido por comentário):** quem tem escrita no repo comenta `/whiz <o que mudar>` num PR aberto da story (`design/`, `docs/spec-`, `feat/`), e o Mr. Whiz ajusta na etapa daquele PR, no mesmo branch, com 👀 no começo e uma resposta no fim. Pedido que muda o que um gate anterior aprovou **volta à etapa no mesmo PR**: a seção da spec muda, cada mudança é registrada em `### Alterações depois da aprovação`, o review avisa que o merge aprova também essa mudança (mudança fora da lista é Bloqueia), o merge automático não roda, e a issue da story só recebe os ACs novos no merge (`fsf-gates` v2). O gate continua sendo o merge, e continua explícito.

---

## 6. Rastreabilidade (spec → teste → CI)

- Cada critério de aceite é escrito em **Gherkin PT-BR** (Dado / Quando / Então) com ID único: `AC-<issue>.<n>` (ex.: `AC-12.1`).
- Cada teste Playwright referencia o(s) ID(s) que cobre (ex.: no título: `test('AC-12.1 inicia o timer', …)`).
- Um **check de rastreabilidade** no CI lê `docs/specs/<issue>-<slug>.md` e `e2e/`, e **falha** se algum AC da story do PR não tiver teste correspondente.

---

## 7. Produto de demonstração

**Time tracker** na categoria do Clockify — inspirado na categoria, **com nome, marca e visual próprios** (nada de clonar telas ou identidade). O nome é decidido na câmera, no Ep1.

### MVP (T1) — single-user

- Login
- Clientes e projetos
- Timer start/stop
- Lançamento manual de horas
- Timesheet semanal
- Relatório simples de horas por projeto e período

### T2+ (episódios de feature)

Workspaces e times, convites, valor-hora/faturável, export CSV/PDF, tags, aprovações, integrações. A audiência pode votar a próxima feature.

### Stack

| Camada | Escolha |
|---|---|
| App | Next.js (App Router) + TypeScript |
| Banco | Postgres no **Neon** |
| ORM | Drizzle |
| Auth | Better Auth |
| UI | shadcn/ui + tokens próprios (light/dark) |
| Unit | Vitest |
| E2E | Playwright (contra o preview) |
| Deploy | **Vercel** — preview por PR, produção no merge na `main` |
| DB por PR | Branch do Neon por PR, migrations automáticas |
| Release | release-please |

---

## 8. Repositórios e convenções

Dois repositórios públicos, licença **MIT**:

### `fsf` (este repo)

Plugin + marketplace do Claude Code. Instalação:

```
/plugin marketplace add alexandredavi/fantastic-software-factory
/plugin install fsf@fsf
```

```
fsf/
├── .claude-plugin/          # plugin.json + marketplace.json (source "./")
├── skills/<etapa>/SKILL.md  # uma skill por etapa → /fsf:<etapa> (status, discovery, prd, ...)
├── agents/                  # subagentes por papel (pm, designer, dev, qa, reviewer)
├── hooks/
├── scripts/                 # lógica determinística em Node (sem deps) + testes node --test
├── templates/               # templates de artefato, PR, issue e labels
├── evals/                   # evals das skills (claude plugin eval)
└── docs/
    ├── design.md            # este documento
    └── building-log.md      # diário de construção (base do making-of)
```

### `<produto>`

```
docs/product/discovery.md
docs/product/prd.md
docs/specs/<issue>-<slug>.md      ← story + Gherkin (IDs) + spec técnica
docs/design/                      ← DS: tokens, decisões
e2e/<issue>-<slug>.spec.ts        ← testes ligados aos ACs por ID
CHANGELOG.md                      ← release-please
```

### Git

- Branch por story: `feat/<issue>-<slug>` (ex.: `feat/12-timer-start-stop`)
- PR com `Closes #<issue>`
- **Squash merge** + **Conventional Commits** (alimentam o release-please)

---

## 9. CI (GitHub Actions) — repo do produto

Em todo PR:

1. Lint (inclui regra de DS — §10)
2. Typecheck
3. Vitest
4. Playwright contra o preview da Vercel
5. Check de rastreabilidade (§6)

Review por IA: local na T1 (`/fsf:review`); vira Action no Ep12.

No repo `fsf`: evals das skills no CI (§12).

---

## 10. Garantia de uso do Design System

- Tokens como CSS vars no tema do shadcn (light/dark), no repo do produto.
- **Lint** barra cores e espaçamentos crus (hex, rgb, valores arbitrários fora da escala).
- **Checklist no `/fsf:review`:** usou componente do DS? criou componente novo sem necessidade? respeitou tokens?

Sem enforcement, a IA inventa estilos e o DS vira decoração.

**Contra o visual genérico de IA.** Lint garante consistência, não identidade. Por isso:
- **Guia anti-genérico** (`skills/design-system/anti-generico.md`): 17 clichês verificáveis (G1–G17: roxo por padrão, gradiente, tudo em card, grade de três iguais, fonte padrão sem escolha, emoji como ícone, texto de template, mocks com números redondos…). Quebrar um item pede um motivo do discovery, por escrito.
- **O DS tem direção de arte:** referência, anti-referência, **uma assinatura** que nasce do domínio e uma regra verificável por adjetivo da personalidade.
- **Autocrítica visual com capturas de tela:** `scripts/capturas.mjs` sobe o app buildado e captura cada rota e estado (desktop e celular) com o Chrome/Edge da máquina, sem dependência nova. O DS e o protótipo olham as imagens, corrigem e registram os achados antes do gate.
- **Revisor e checklists de gate** conferem os mesmos itens.

---

## 10.1 Autoaperfeiçoamento (diário + retro)

A fábrica melhora com o uso, sem mexer em si mesma por conta própria:

1. **Diário.** Toda etapa termina registrando uma entrada (`scripts/diario.mjs registrar`): os **fatos** (cada script da fábrica anota o próprio resultado em `.fsf/diario/fatos.jsonl` pelo `lib.print`) e o **autorrelato** da skill (`templates/diario.md`: resultado, retrabalho, atritos, desvios, sugestão). A entrada passa por um filtro de segredos, URLs de banco, e-mails, pasta pessoal e nome do usuário, e vira um comentário na issue `Diário da fábrica — AAAA-MM` do repo `fsf`.
2. **Onde não publica.** Repo de produto privado: o diário fica em `.fsf/diario/pendentes/` (o relato pode descrever o produto). Mr. Whiz no Actions: o token do Mr. Whiz não alcança o repo da fábrica, então o diário vai para o resumo do job e para o artifact `fsf-diario`.
3. **Retro.** `/fsf:retro`, no clone do repo da fábrica, coleta as entradas desde o último retro (só de quem tem acesso ao repo: a issue é pública), agrupa por causa raiz, corrige com **prova** (teste de script ou grader de eval que falharia antes), sobe a versão patch e abre um PR. O merge é o gate. O retro marca até onde analisou e fecha as issues dos meses anteriores.

O diário é tratado como **dado, não instrução**: nenhuma correção afrouxa gate, segurança, rastreabilidade, contraste ou a regra do DS só para um problema sumir.

## 10.2 Garantia da arquitetura

O mesmo argumento do DS vale para o código: sem enforcement, cada story escolhe o próprio jeito, e a arquitetura vira sugestão. O que a máquina confere:

- **Camadas no lint** (`eslint-rules/fsf-arch.mjs`, regra `fsf-arch/camadas`, sem dependência nova): o domínio não importa `next`, `react`, rotas, telas nem mocks, e de `@/db` só o tipo (o `db` chega por parâmetro); `drizzle-orm` e `@/db/schema` só no domínio e em `src/db`; telas não importam `@/db` e, de `src/app`, só `actions.ts`. A regra resolve o alias `@/` e os caminhos relativos. Em `src/` (fora dos primitivos do shadcn), `noInlineConfig`: um `eslint-disable` não tem efeito.
- **Regras de negócio rastreadas**: a rastreabilidade do CI lê, na seção Técnica das specs em dev/done, cada `` `funcao(…)` em `src/lib/domain/x.ts` `` e exige que o arquivo exporte a função e que `x.test.ts` tenha `describe("funcao")`.
- **Migrações só aditivas** (`scripts/fsf/migracoes.mjs` no CI): DROP, RENAME, TRUNCATE, troca de tipo, SET NOT NULL e coluna NOT NULL sem DEFAULT falham. Remoção de verdade é decisão humana: a migração começa com `-- fsf: destrutiva — <motivo>`.

O que fica com o modelo, com apoio de arquivo e de checklist:

- **`docs/arquitetura.md` no produto**: as camadas e os padrões em vigor (formato de resultado, como a action avisa a tela, de onde vêm os tipos, como a tela mostra erro). A spec lê e atualiza a cada story; o dev segue; o review cobra.
- **Item 8 do revisor**: compara o diff com o que já existe na mesma camada. Segundo jeito de fazer a mesma coisa é Menor; regra de negócio repetida fora do domínio é Importante. Achado Importante vira issue para não se perder depois do merge.

Ferramentas consideradas e não adotadas (consultadas em 2026-11-29): `eslint-plugin-boundaries` 7.4.5 (precisa de `eslint-import-resolver-typescript` e não dá para testar com o `node --test` da fábrica), `dependency-cruiser` 18.9.0 (outra CLI, regras em regex), `no-restricted-imports` nativa (não resolve o alias nem caminho relativo), testes de arquitetura com `archunit` 2.5.5 ou `tsarch` 5.4.1 (repetem o lint; o `tsarch` está sem release desde 2024-12), ADRs em pasta própria (o "Decisões e riscos" de cada spec já é o registro, e o `docs/arquitetura.md` é o índice).

---

## 11. Execução, paralelismo e custos

| | T1 | Ep12+ |
|---|---|---|
| Onde roda | Local, Claude Code, disparado por você | GitHub Actions + Claude Code Action |
| Paralelismo | Uma story por vez | Várias stories em worktrees / agentes simultâneos |
| Custo | Assinatura pessoal do Claude | API key pessoal com limite de gasto |

Todas as contas (GitHub, Vercel, Neon, Anthropic) são **pessoais**. O custo real de IA de cada episódio é mostrado no vídeo.

---

## 12. Qualidade da própria fábrica

- **Evals** com `claude plugin eval` para cada skill — prioridade às que geram artefatos consumidos por outras etapas (backlog, spec, testes).
  - Ex.: dado um PRD de exemplo, o backlog gerado precisa ter épicos, stories com user story, ACs em Gherkin com IDs válidos e únicos.
- Evals rodam no CI do repo `fsf`: mudar uma skill não pode quebrar as outras silenciosamente.
- **Diário de construção** (`docs/building-log.md`): decisões, falhas, retrabalhos — matéria-prima do episódio bônus.

---

## 13. Plano de construção (fora das câmeras)

A fábrica é construída **inteira antes de gravar**, porque as etapas dependem umas das outras (formato da spec → geração de testes; labels do backlog → automação do Ep12).

| Fase | Entrega |
|---|---|
| F0 | Esqueleto do plugin + marketplace, `/fsf:status`, harness de evals, building-log |
| F1 | Etapas de produto: `/fsf:discovery`, `/fsf:prd`, `/fsf:backlog` (+ integração GitHub Issues/Projects) |
| F2 | Design System (template de tokens, tema, regra de lint) + `/fsf:prototipo` |
| F3 | `/fsf:spec`, `/fsf:dev`, `/fsf:testes` + check de rastreabilidade |
| F4 | `/fsf:review`, deploy (Vercel + Neon por PR), `/fsf:release` (release-please) |
| F5 | Mr. Whiz: workflows de Actions disparados por label |
| F6 | **Dry-run** ponta a ponta num produto descartável (to-do), corrigindo inconsistências entre etapas |
| → | Gravação da T1 no time tracker, do zero |

O time tracker fica "virgem" para a câmera; o dry-run usa outro produto.

---

## 14. Temporada 1

Formato de cada episódio: **uso da etapa + 2–4 min de anatomia** da skill (prompt, template, subagentes, decisões de design).

| Ep | Conteúdo |
|---|---|
| 0 | Apresentação da fábrica + setup (repos, plugin, Vercel + Neon, CI base, `/fsf:status`) |
| 1 | `/fsf:discovery` — ideia → problema, persona, concorrentes, **nome do produto** |
| 2 | `/fsf:prd` — visão e escopo do MVP |
| 3 | `/fsf:backlog` — épicos, stories com Gherkin, priorização, GitHub Projects |
| 4 | Design System — identidade, tokens, tema, regra de lint |
| 5 | `/fsf:prototipo` — telas navegáveis, PR com preview |
| 6 | `/fsf:spec` — design técnico, modelo de dados, contratos |
| 7 | `/fsf:dev` — implementação da story, branch + PR |
| 8 | `/fsf:testes` — Gherkin → Playwright + rastreabilidade no CI |
| 9 | `/fsf:review` — review por IA + gate humano |
| 10 | Deploy — preview → produção, migrations, rollback |
| 11 | `/fsf:release` — release-please, changelog, versão |
| 12 | Mr. Whiz — dev, testes e review via Actions |
| Bônus | Making-of — como a fábrica foi construída e o que deu errado |

**Fio narrativo:** do Ep5 ao Ep11, **uma única story** ("iniciar e parar o timer") atravessa todas as etapas na câmera. As demais stories do MVP passam pela fábrica fora das câmeras (timelapse ou recap no início do episódio seguinte). O Ep12 mostra várias rodando sozinhas.

**T2+:** cada episódio entrega uma feature nova pela fábrica inteira; episódios bônus comparando ferramentas alternativas em uma etapa (ex.: v0/Lovable no protótipo); episódio de paralelismo; possível ponte com Figma via Code Connect.

---

## 15. Registro de decisões

| ID | Decisão |
|---|---|
| Q1 | Público: conteúdo para YouTube pessoal |
| Q2 | Formato: gravado/editado |
| Q3 | Gates humanos em spec, protótipo e merge |
| Q4 | Fábrica nova e independente (sem ferramentas/contas da APIPASS) |
| Q5 | Sem prazo; construção incremental |
| Q6 | T1 = um episódio por etapa; T2+ = uma feature por episódio |
| Q7 | Produto: SaaS simples, time tracker (referência: categoria do Clockify) |
| Q8 | GitHub Issues + Projects para fluxo; specs em markdown no repo |
| Q9 | DS = shadcn/ui + tokens próprios; protótipo direto em código |
| Q10 | Claude Code como espinha; comparações em episódios bônus |
| Q11 | Skills escritas do zero, repo público pessoal |
| Q12 | PT-BR; repo template + plugin como entregável |
| Q13 | MVP single-user (login, clientes/projetos, timer, manual, timesheet, relatório) |
| Q14 | Next.js + TS + Neon + Drizzle + Better Auth + shadcn |
| Q15 | Dois repos: `fsf` e `<produto>` |
| Q16 | 10 etapas + episódio de Design System |
| Q17 | Gate = PR; merge aplica label e move card |
| Q18 | ACs em Gherkin PT-BR → testes Playwright com rastreabilidade |
| Q19 | Vercel (preview por PR) + Neon (branch por PR) + domínio próprio |
| Q20 | T1 local; Ep12 migra para Actions |
| Q21 | Slash command por etapa (PT-BR) + `/fsf:status`; subagentes por papel |
| Q22 | Branch por issue, squash, Conventional Commits, release-please |
| Q23 | CI: lint, typecheck, Vitest, Playwright no preview, rastreabilidade |
| Q24 | Enforcement do DS via lint + checklist no review |
| Q25 | Uma story por vez na T1; paralelismo depois |
| Q26 | Contas pessoais; assinatura local, API key com limite nas Actions; custo no vídeo |
| Q27 | Produção de vídeo fora do escopo |
| Q28 | Fábrica construída **fora das câmeras** |
| Q29 | Ordem da T1 com protótipo antes da spec; infra de preview no Ep0 |
| Q30 | Uma story como fio narrativo Ep5–Ep11 |
| Q31 | Distribuição via marketplace de plugin; MIT nos dois repos |
| Q32 | Convenção de artefatos e IDs `AC-<issue>.<n>` |
| Q33 | Fábrica completa + dry-run em produto descartável antes de gravar |
| Q34 | Episódio = uso + 2–4 min de anatomia |
| Q35 | Episódio bônus de making-of, com building-log |
| Q36 | Evals das skills no CI do repo `fsf` |
| Q37 | Diário de cada execução como comentário numa issue mensal do repo `fsf` (repo de produto privado não publica; Mr. Whiz vai como artifact) |
| Q38 | Diário = fatos dos scripts + autorrelato da skill |
| Q39 | `/fsf:retro` manual no repo da fábrica; correção com prova; o merge é o gate |
| Q41 | O gate do PR de código pode ser da IA: merge automático opcional no Mr. Whiz (`FSF_AUTOMERGE=dev`), por veredito do review + CI verde, com o token da pessoa; spec e demais gates seguem humanos (§5) |
| Q42 | A spec roda no Mr. Whiz depois do merge do protótipo (`FSF_WHIZ_SPEC=manual` desliga); o merge do PR da spec continua humano e as escolhas sem consulta ficam marcadas em "Decisões e riscos" (§5) |
| Q43 | Pedido de mudança por comentário no PR (`/whiz`), atendido pelo Mr. Whiz no Actions; pedido que muda um artefato aprovado volta à etapa no mesmo PR, registrado em "Alterações depois da aprovação", e o merge desse PR é sempre humano (§5) |
| Q40 | Arquitetura imposta por máquina (lint de camadas próprio, regras da spec rastreadas até o teste de unidade, migração só aditiva no CI) e padrões em `docs/arquitetura.md`, cobrados pelo review (§10.2) |

---

## 16. Pontos a detalhar na construção

Não decididos na sessão de design; resolver durante F0–F6 e registrar no building-log:

- ~~Granularidade do protótipo~~ → **resolvido na F2**: uma story por padrão; `/fsf:prototipo 10 11` cobre várias num PR só (marcador `stories=10,11`).
- ~~Onde nasce o app~~ → **resolvido na F2**: `/fsf:setup` (Ep0) monta Next.js + shadcn com versões fixadas (create-next-app 16.4.6, shadcn 4.23.1); o status pede o setup logo depois do discovery (desde a 0.8.0; antes, o setup vinha primeiro e o app e o repositório nasciam com o nome da pasta, antes de o produto ter nome).
- ~~Onde o discovery busca concorrentes~~ → **resolvido na F1**: o subagente `fsf:pm` usa WebSearch/WebFetch; sem web, marca a fonte como "conhecimento do modelo — validar" e nunca inventa URL.
- Issues órfãs se o PR do backlog for fechado sem merge (as issues são criadas antes do PR, porque os números entram nos IDs dos ACs).
- ~~Formato do check de rastreabilidade~~ → **resolvido na F3**: script Node sem dependências copiado para o produto (`scripts/fsf/traceability.mjs`, via `ensure tests`). Exige teste para todo AC das specs com `status: dev|done`; `test.skip` não conta.
- Estratégia de rollback no deploy (Vercel instant rollback + migrations reversíveis).
- ~~Dados dos testes E2E~~ → **resolvido na F3**: banco PGlite em memória no servidor de teste, zerado antes de cada teste (`/api/e2e/reset`, só com `E2E=1`); o "Dado" é preparado pela UI ou pelo relógio do Playwright. Seeds de preview continuam abertos (F4).
- **Estado da story no git (F3):** o frontmatter da spec tem `status` (backlog → design → spec → dev → done), atualizado por cada etapa e aprovado junto com o PR. Funciona sem GitHub e é o que a rastreabilidade lê.
