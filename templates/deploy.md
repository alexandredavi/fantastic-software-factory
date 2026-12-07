# Deploy — {{nome_do_produto}}

> Runbook gerado por `/fsf:deploy`. Vale para todo o ciclo: preview por PR, produção na `main`, migrações e rollback.

## Como funciona

| Quando | O que acontece | Banco |
|---|---|---|
| Abre ou atualiza um PR | A Vercel publica um **preview** com URL própria (comentário no PR) | Branch `preview/<branch>` do Neon, criado pela integração Neon |
| Merge do PR (o GitHub apaga o branch) | No próximo preview, a integração Neon apaga os branches `preview/*` cujo branch do Git não existe mais | O branch do preview some |
| Merge na `main` | A Vercel publica em **produção** | Banco principal do Neon |
| Todo build na Vercel | `scripts/fsf/migrate.mjs` aplica as migrações de `drizzle/` antes do `next build` | Só se `FSF_MIGRATE=1` naquele ambiente |
| CI (GitHub Actions) | Lint, tipos, unidade, build, rastreabilidade e aceite com banco em memória | Nenhum banco remoto |

## Configuração (uma vez)

A integração é a **Neon-Managed** (sua conta do Neon ligada à Vercel), não o banco criado pelo *Storage* da Vercel: só ela apaga sozinha o branch do banco de um PR que terminou. Na outra, o branch só some quando a Vercel apaga o deploy, e o plano gratuito do Neon (10 branches por projeto) acaba depois de alguns PRs ("Branch limit reached").

1. **Vercel:** vercel.com/new → *Import Git Repository* → este repo. Framework: Next.js (detectado). Não mude o build command: ele já é `npm run build`, que migra e builda.
2. **Neon:** crie a conta em neon.com (confirme o e-mail) e um projeto para o produto. No console do Neon: *Integrations* → *Vercel* → *Add* → *Install from Vercel Marketplace* → **Link Existing Neon Account**. Escolha o projeto da Vercel, o projeto do Neon, o branch de produção (o padrão), o banco e o role, e:
   - confira **Automatically delete obsolete Neon branches** ligado (em *Settings* → *Vercel* → *Branches* do projeto do Neon ele já vem ligado, junto com a escolha do branch de produção);
   - Development: se o fluxo oferece a opção, deixe **desligado**, porque o dev local usa o banco em memória. Pelo console do Neon (*Settings* → *Vercel* → o projeto da Vercel → *Connect*) **não há essa opção**: a integração cria sozinha um branch `vercel-dev` e define `DATABASE_URL` e `DATABASE_URL_UNPOOLED` também em Development. Isso ocupa uma vaga do plano e aponta para o `vercel-dev`, nunca para a produção. Só não traga essa URL para o dev local (`vercel env pull`): se trouxer, apague a `DATABASE_URL` do `.env.local` para voltar ao banco em memória.

   A integração cria um branch `preview/<branch>` para cada preview e define `DATABASE_URL` em Production e Preview. Se o projeto da Vercel já tem um banco criado pelo *Storage*, desconecte esse banco antes: as duas integrações não convivem no mesmo projeto.

   **O projeto da Vercel não aparece na lista do Neon?** A integração Neon-Managed já estava instalada no time da Vercel com acesso a projetos específicos (por exemplo, de outro produto). Em `vercel.com/<time>/~/integrations`, abra a entrada do Neon **sem** "Billed via Vercel" → *Manage Access* → acrescente o projeto → *Save*. Depois ele aparece no Neon.
3. **Migração:** em *Settings → Environment Variables*, crie `FSF_MIGRATE=1` em **Production** e em **Preview**. No Preview, a migração roda no branch do Neon daquele PR, nunca no banco de produção. Nunca crie uma `DATABASE_URL` à mão no Preview.
4. **GitHub:** em *Settings → General*, ligue **Automatically delete head branches**. A integração Neon só apaga o branch do preview quando o branch do Git some. Se fechar um PR sem merge, apague o branch dele também (botão *Delete branch* no PR).
5. Faça um redeploy da `main` e confira o log do build: `[fábrica] migrações aplicadas`. No primeiro PR, confira `[fábrica] migrando (preview)` no log e o branch `preview/<branch>` no Neon (*Branches*).

## Rollback

- **Código:** no painel da Vercel, *Deployments* → o deploy anterior → *Instant Rollback*. É imediato e não refaz o build.
- **Atenção:** depois de um Instant Rollback, a Vercel **para de promover sozinha** os deploys novos da `main` para produção. Quando o PR com a correção for mergeado, use **Undo Rollback** (ou *Promote* no deploy novo) para produção voltar a acompanhar a `main`.
- **Banco:** as migrações da fábrica são **só aditivas** (tabelas e colunas novas; coluna nova é nullable ou tem DEFAULT). Por isso o código anterior continua funcionando com o banco novo, e o rollback de código não exige rollback de banco.
- Se uma migração estiver errada: corrija com **uma nova migração** num PR (nunca edite a que já rodou).

## Diagnóstico

- `/fsf:deploy status` mostra o **último** deploy de produção (depois de um rollback, pode não ser o que está no ar) e o preview de cada PR aberto. Com a CLI da Vercel logada, também confere se o banco é o do *Storage* da Vercel (pela API `/v1/storage/stores`: um banco Neon ligado ao projeto ali é o "Billed via Vercel"; a Neon-Managed não aparece nessa lista) e avisa para trocar. Só nomes: nunca mostra URL nem valor de variável. Sem a CLI, diz que não conferiu.
- **Aviso de limite de branches** (`/fsf:status`): o plano gratuito do Neon tem 10 branches. Um é a produção e outro o `vercel-dev`; sobram 8 para os previews, um por PR aberto. Com 7 PRs abertos ou mais, o status avisa: mergeie ou feche PRs antes de abrir outros. Também avisa dos PRs fechados com o branch ainda no GitHub: a integração só apaga o `preview/*` quando o branch do Git some, então cada um deles ocupa uma vaga para sempre. Apague o branch (*Delete branch* no PR).
- Preview falhou sem log de build, com "Resource provisioning failed", "One or more integration resources failed to provision" ou "Branch limit reached": o Neon chegou ao limite de branches. A integração apaga os `preview/*` sem branch no Git **no próximo preview**; se ainda faltar vaga, confira o passo 4 (branch do Git apagado depois do merge ou do fechamento) e apague à mão, no Neon (*Branches*), os `preview/*` de PRs que já terminaram. Nunca renomeie um branch `preview/*` nem crie um branch filho dele: a limpeza automática deixa de funcionar. Se o banco foi criado pelo *Storage* da Vercel, a limpeza nunca vai acontecer: veja "Produto que já usa o banco do Storage da Vercel", abaixo.
- **Ver o motivo de um deploy que falhou sem log**: o painel só mostra o erro genérico. Pela API da Vercel, com a CLI logada (`vercel login`), use o id do deploy (`dpl_…`) ou a URL dele (`<projeto>-<hash>.vercel.app`):

  ```
  vercel api /v13/deployments/<id-ou-url>
  ```

  Procure `errorCode` (`BUILD_FAILED`), `errorMessage` e `integrations.status`. O limite de branches aparece como `errorMessage: "Resource provisioning failed"` com `integrations.status: "error"`. **No Git Bash do Windows**, rode com `MSYS_NO_PATHCONV=1 vercel api /v13/deployments/<id-ou-url>`: sem isso, o Git Bash converte o `/v13/...` num caminho do Windows (`C:/Program Files/Git/v13/...`) e a chamada não chega à API certa. No PowerShell e no Linux/macOS não precisa.
- **"The deployment has been canceled" no primeiro preview** de um branch (inclusive num `vercel redeploy`): é esperado, não é falha. A integração cancela o build disparado, cria o branch `preview/<branch>` no Neon e começa outro build, já com a `DATABASE_URL` dele. Acompanhe o build novo.
- Preview sem `[fábrica] migrando (preview)` no log: a integração não entregou a `DATABASE_URL` do branch para aquele build, e o preview roda com o banco em memória (nada chega à produção). Confira o passo 2 e faça um redeploy do preview.
- **PR aberto antes do `/fsf:deploy`**: o branch dele ainda tem `build` = `next build` e o preview não migra (nenhuma linha `[fábrica]` no log). Não faz mal, porque o `preview/<branch>` é uma cópia da produção, mas a migração nova do PR só é testada no preview depois de atualizar o branch com a `main` (*Update branch* no PR).
- Build falhou com `[fábrica] migração falhou`: o deploy não sobe, e a versão anterior continua no ar. Leia o erro no log da Vercel.

## Produto que já usa o banco do Storage da Vercel

Se o banco de produção nasceu pelo *Storage* da Vercel (*Storage* → *Create Database* → Neon: a integração Vercel-Managed, com o projeto do Neon numa organização "Vercel: …"), os branches `preview/*` só somem quando a Vercel apaga o deploy, e o plano gratuito do Neon (10 branches) acaba depois de alguns PRs: todo preview novo falha com "Resource provisioning failed". Esse banco não muda de integração, e a organização "Vercel: …" não deixa criar projetos. A saída é trocar para a Neon-Managed, num projeto novo, **sem perder os dados de produção**.

**Antes de começar:** o PR do `/fsf:deploy` está mergeado (o `build` é `node scripts/fsf/migrate.mjs && next build`; sem `FSF_MIGRATE=1` ele não migra nada, então o merge não toca no banco antigo). Separe uma **janela curta**, num horário sem uso, e avise o time: o deploy de produção que está no ar **segue gravando no banco antigo até o redeploy** do passo 5, e o que for gravado depois da cópia (passo 2) não vai para o banco novo. Faça os passos 2 a 5 em seguida. Nunca cole a URL de um banco no chat, numa issue ou num arquivo do repo.

1. **Projeto novo no Neon, numa organização gerenciada pelo Neon.** Em neon.com, crie a conta (ou entre na sua) e use uma organização sua (não a "Vercel: …"). O projeto fica **na mesma região** e **na mesma versão do Postgres** do banco antigo. Se for usar o *Import* do passo 2, ele mesmo cria o projeto: pule a criação aqui.
2. **Copiar os dados**, inteiros, incluindo o schema `drizzle` com a tabela `__drizzle_migrations`: é ela que diz ao `migrate.mjs` quais migrações já rodaram. Sem ela, o primeiro build tenta criar as tabelas de novo e falha com "already exists". Use as URLs **diretas** (sem `-pooler` no host) dos dois bancos, por um destes caminhos:
   - **Import do console do Neon** (*Projects* → *Import*, o Import Data Assistant), com a URL do banco antigo. Ele cria o projeto e importa num branch **novo, chamado `import`**, não no `production` padrão. Depois: abra o branch `import` → menu → **Set as default**. O `production` antigo fica vazio e ocupa uma vaga: pode apagar. Confira que o schema `drizzle` veio junto; se não veio, use o `pg_dump`.
   - **`pg_dump`/`pg_restore`** (o `pg_dump` da mesma versão do Postgres ou mais novo), com as URLs em variáveis de ambiente, não no comando:

     ```
     pg_dump -Fc --no-owner --no-acl -d "$BANCO_ANTIGO" -f producao.dump
     pg_restore --no-owner --no-acl -d "$BANCO_NOVO" producao.dump
     ```

     Sem `-n public`: o dump precisa levar todos os schemas, inclusive o `drizzle`. Apague o `producao.dump` depois (tem dados de produção).

   Conferência, nos dois bancos (*SQL Editor* do Neon): `select count(*) from drizzle.__drizzle_migrations;` dá o mesmo número, e a contagem das tabelas principais também.
3. **Desconectar o banco antigo da Vercel, sem apagar, antes de ligar o novo.** No projeto da Vercel, *Storage* → o banco → **Disconnect** do projeto (não *Delete*), ou pela CLI: `vercel integration-resource disconnect <banco> <projeto> --yes`. A `DATABASE_URL` e as outras variáveis dele saem de todos os ambientes do projeto, mas o deploy que está no ar continua com as dele até o redeploy. O banco antigo fica como cópia de segurança: apague só depois de alguns dias com a produção no banco novo.
4. **Ligar a integração Neon-Managed e o `FSF_MIGRATE=1`.** Siga os passos 2, 3 e 4 da Configuração, acima, escolhendo **o projeto novo** do Neon e, como branch de produção, o que ficou como padrão (o `import`, se usou o *Import*): *Automatically delete obsolete Neon branches* ligado, Development como o passo 2 explica, `FSF_MIGRATE=1` em Production e em Preview, e *Automatically delete head branches* no GitHub. Confira em *Settings → Environment Variables* que a `DATABASE_URL` de Production agora vem da integração Neon e que nenhuma variável do banco antigo ficou para trás.
5. **Redeploy da `main` e conferência.** *Deployments* → o último deploy da `main` → *Redeploy*. No log do build: `[fábrica] migrando (production)` e `[fábrica] migrações aplicadas` (com o `__drizzle_migrations` copiado, nenhuma migração que já rodou roda de novo). **Migração que nunca chegou à produção roda agora**: sem o `migrate.mjs`, as migrações eram aplicadas à mão e alguma pode ter ficado para trás (no Lida, a `0002` nunca tinha sido aplicada no banco antigo e entrou neste redeploy). Por isso confira o log e, no *SQL Editor*, que o `__drizzle_migrations` tem uma linha por arquivo de `drizzle/`. Abra o produto e confira os dados de antes (entrar, uma lista com registros). Depois, abra ou atualize um PR e confira `[fábrica] migrando (preview)` no log e o branch `preview/<branch>` no projeto novo do Neon (*Branches*).

**Se algo der errado depois do redeploy:** o *Instant Rollback* para o deploy anterior volta a usar o banco antigo (as variáveis ficam gravadas em cada deploy), mas o que foi gravado no banco novo nesse meio-tempo não vai junto. Corrija, faça o redeploy de novo e lembre do **Undo Rollback**, senão a `main` não volta a ser promovida.
