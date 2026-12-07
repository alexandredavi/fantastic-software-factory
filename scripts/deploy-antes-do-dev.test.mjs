// Retro do Lida (2026-12-07): o /fsf:dev da primeira story com login (#10) precisou de banco em produção. O banco
// nasceu pelo Storage da Vercel (Vercel-Managed), o /fsf:deploy nunca rodou (build só `next build`, migração de
// produção à mão) e, depois de 9 previews, o Neon Free chegou a 10 branches: todo preview novo falhou sem log, com
// "Resource provisioning failed" na API da Vercel. O status.mjs cobra o deploy antes do dev (status.test.mjs, testes
// "Lida: …"); aqui ficam as provas das skills e do runbook.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const secao = (md, titulo) => {
  const ini = md.indexOf(`## ${titulo}`);
  assert.ok(ini >= 0, `falta a seção ${titulo}`);
  const fim = md.indexOf("\n## ", ini + 3);
  return md.slice(ini, fim < 0 ? undefined : fim);
};

test("dev: story com banco e sem o /fsf:deploy para antes do passo 1 e nunca cria o banco pelo Storage da Vercel", () => {
  const md = read("skills/dev/SKILL.md");
  const pre = md.slice(md.indexOf("## 0. Pré-checagem"), md.indexOf("## 1. Preparar as camadas"));
  const linha = pre.split("\n").find((l) => l.startsWith("- **Banco em produção sem o `/fsf:deploy`**")) ?? "";
  assert.ok(linha, "a regra está na pré-checagem");
  assert.match(linha, /`artifacts\.deploy\.merged` é `false`/);
  assert.match(linha, /cria schema ou depende de banco em produção/);
  assert.match(linha, /\*\*pare antes do passo 1\*\*/);
  assert.match(linha, /Parei: a #<n> precisa de banco em produção e o \/fsf:deploy ainda não foi instalado\. Rode \/fsf:deploy antes do dev\./);
  assert.match(linha, /artifacts\.deploy\.pendingPr/);
  assert.match(linha, /\*\*nunca pelo \*Storage\* da Vercel\*\*/);
  assert.match(linha, /npm run db:migrate/, "também não migra a produção à mão");
  assert.match(linha, /Neon-Managed/);
  assert.match(linha, /Resource provisioning failed/);
  // Sem número, o dev acha a story mesmo quando o next aponta o /fsf:deploy.
  assert.match(pre, /se o `next\.command` for `\/fsf:deploy`, a primeira story `ready-for-dev`/);
});

test("whiz: não dispara o dev de story com banco sem o /fsf:deploy e avisa no fechamento", () => {
  const md = read("skills/whiz/SKILL.md");
  const disparo = md.slice(md.indexOf("## `<número>` — disparar o dev"), md.indexOf("## Padrão — instalar e verificar"));
  assert.match(disparo, /`artifacts\.deploy\.merged` é `false`[^\n]*\*\*não dispare\*\*/);
  assert.match(disparo, /Storage\* da Vercel/);
  const fechar = md.slice(md.indexOf("### 4. Fechar"), md.indexOf("## Diário da execução"));
  assert.match(fechar, /\*\*Sem o `\/fsf:deploy`\*\*/);
});

test("status (skill): explica o /fsf:deploy no next e mostra a linha do deploy", () => {
  const md = read("skills/status/SKILL.md");
  assert.match(md, /artifacts\.\{discovery,app,prd,backlog,designSystem,deploy\}/);
  assert.match(md, /`next\.command` = `\/fsf:deploy`/);
  assert.match(md, /\| Deploy \|/);
});

test("runbook: Resource provisioning failed é o limite de branches, e a API da Vercel mostra o motivo (MSYS_NO_PATHCONV no Git Bash)", () => {
  const diag = secao(read("templates/deploy.md"), "Diagnóstico");
  const linha = diag.split("\n").find((l) => l.includes("Preview falhou sem log de build")) ?? "";
  assert.match(linha, /"Resource provisioning failed"/);
  assert.match(linha, /"One or more integration resources failed to provision"/);
  assert.match(linha, /"Branch limit reached"/);
  assert.match(diag, /vercel api \/v13\/deployments\/<id-ou-url>/);
  assert.match(diag, /errorCode[^\n]*BUILD_FAILED/);
  assert.match(diag, /integrations\.status/);
  assert.match(diag, /MSYS_NO_PATHCONV=1 vercel api \/v13\/deployments\//);
  assert.match(diag, /Git Bash do Windows/);
});

test("runbook: troca do banco do Storage da Vercel para a Neon-Managed sem perder dados, na ordem certa", () => {
  const md = secao(read("templates/deploy.md"), "Produto que já usa o banco do Storage da Vercel");
  const passos = ["1. **Projeto novo no Neon", "2. **Copiar os dados", "3. **Desconectar o banco antigo", "4. **Ligar a integração Neon-Managed e o `FSF_MIGRATE=1`", "5. **Redeploy da `main` e conferência"];
  let ultimo = -1;
  for (const p of passos) {
    const i = md.indexOf(p);
    assert.ok(i > ultimo, `passo fora de ordem ou ausente: ${p}`);
    ultimo = i;
  }
  assert.match(md, /organização gerenciada pelo Neon/);
  assert.match(md, /Import data/);
  assert.match(md, /pg_dump -Fc --no-owner --no-acl -d "\$BANCO_ANTIGO"/);
  assert.match(md, /pg_restore --no-owner --no-acl -d "\$BANCO_NOVO"/);
  assert.match(md, /schema `drizzle` com a tabela `__drizzle_migrations`/);
  assert.match(md, /select count\(\*\) from drizzle\.__drizzle_migrations;/);
  assert.match(md, /Sem `-n public`/);
  assert.match(md, /\*\*Disconnect\*\* do projeto \(não \*Delete\*\)/);
  assert.match(md, /\*\*janela curta\*\*/);
  assert.match(md, /segue gravando no banco antigo até o redeploy/);
  assert.match(md, /\[fábrica\] migrações aplicadas/);
  assert.doesNotMatch(md, /postgres(ql)?:\/\//, "nenhuma URL de banco no runbook");
});

test("deploy (skill): passo 4 reconhece Resource provisioning failed e manda ver o motivo pela API; passo 3 trata o banco do Storage", () => {
  const md = read("skills/deploy/SKILL.md");
  const verificar = md.slice(md.indexOf("### 4. Verificar"), md.indexOf("### 5. Fechar"));
  assert.match(verificar, /"Resource provisioning failed"/);
  assert.match(verificar, /vercel api \/v13\/deployments\//);
  assert.match(verificar, /MSYS_NO_PATHCONV=1/);
  const config = md.slice(md.indexOf("### 3. Configuração única"), md.indexOf("### 4. Verificar"));
  assert.match(config, /"Produto que já usa o banco do Storage da Vercel"/);
  assert.match(config, /segue no banco antigo até o redeploy/);
  assert.match(config, /\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/deploy\.md/);
});
