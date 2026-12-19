#!/usr/bin/env node
// Aplica as migrações do Drizzle (./drizzle) no Neon, no começo do build da Vercel (v2).
// Instalado por /fsf:deploy; o script "build" do package.json roda este arquivo antes do `next build`.
//
// Só migra quando os DOIS estão definidos no ambiente:
//   DATABASE_URL       — o banco daquele ambiente. A integração Neon-Managed define em Production e,
//                        em cada preview, entrega a URL do branch `preview/<branch>` daquele PR.
//   FSF_MIGRATE=1      — ligado À MÃO, por ambiente, na Vercel:
//                        • Production: sempre.
//                        • Preview: sim, porque cada preview tem o seu branch do Neon. Nunca crie uma
//                          DATABASE_URL à mão no Preview: o preview migraria o banco de produção.
// Sem isso (dev local, CI, build sem banco), apenas avisa e segue.
// As migrações são só aditivas e com colunas novas nullable ou com DEFAULT (regra do /fsf:dev):
// um rollback do deploy não quebra o banco.
//
// Segurança da migração:
// - Driver neon-serverless (WebSocket), não o HTTP: o migrador do Drizzle aplica TODAS as migrações
//   pendentes numa transação. Se uma falha no meio, nada fica pela metade e o próximo build tenta de novo.
// - Advisory lock do Postgres: dois builds ao mesmo tempo (produção + preview no mesmo banco, ou builds
//   paralelos) migram um de cada vez; o segundo encontra tudo aplicado e não faz nada.
// - Histórico conferido antes (v2): o migrador do Drizzle só compara cada migração com o created_at da última
//   aplicada. Migração local mais velha que ela seria pulada em silêncio, e uma que trocou a do próprio PR já
//   aplicada no preview tenta criar de novo o que existe. Nos dois casos o build para com o caminho de correção.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function shouldMigrate(env, cwd = process.cwd()) {
  if (!env.DATABASE_URL) return { run: false, reason: "sem DATABASE_URL (dev local ou CI): migração pulada" };
  if (env.FSF_MIGRATE !== "1") {
    return { run: false, reason: `FSF_MIGRATE não está ligado neste ambiente${env.VERCEL_ENV ? ` (${env.VERCEL_ENV})` : ""}: migração pulada` };
  }
  if (!existsSync(join(cwd, "drizzle", "meta", "_journal.json"))) return { run: false, reason: "nenhuma migração em ./drizzle" };
  return { run: true, reason: `migrando${env.VERCEL_ENV ? ` (${env.VERCEL_ENV})` : ""}` };
}

// Chave fixa do advisory lock da fábrica (qualquer bigint; só precisa ser a mesma em todo build).
export const MIGRATION_LOCK = 4207202611;

/** As migrações de ./drizzle como o Drizzle as vê: tag, when (do _journal.json) e o sha256 do .sql inteiro. */
export function migracoesLocais(cwd = process.cwd()) {
  const journal = JSON.parse(readFileSync(join(cwd, "drizzle", "meta", "_journal.json"), "utf8"));
  return (journal.entries ?? []).map((e) => ({
    tag: e.tag,
    when: Number(e.when),
    hash: createHash("sha256").update(readFileSync(join(cwd, "drizzle", `${e.tag}.sql`)).toString()).digest("hex"),
  }));
}

/**
 * Confere o histórico do banco (drizzle.__drizzle_migrations: hash, created_at) contra ./drizzle antes de migrar.
 * Banco com migração que o branch não tem e nada local pendente é um redeploy de commit antigo: segue.
 */
export function conferirHistorico(noBanco, locais) {
  const aplicados = new Set(noBanco.map((m) => m.hash));
  const conhecidos = new Set(locais.map((m) => m.hash));
  const ultima = Math.max(0, ...noBanco.map((m) => Number(m.created_at)));
  const pendentes = locais.filter((m) => !aplicados.has(m.hash));
  const estranhas = noBanco.filter((m) => !conhecidos.has(m.hash));
  if (!pendentes.length) return { ok: true };
  if (estranhas.length) {
    return {
      ok: false,
      mensagem: `o banco deste ambiente tem ${estranhas.length} migração(ões) aplicada(s) que não está mais em ./drizzle, e ${pendentes.map((m) => m.tag).join(", ")} ainda não foi aplicada: o branch trocou uma migração que já tinha rodado aqui (ex.: a resolução de um conflito com a main). Num preview, apague ou resete o branch do Neon do preview deste PR (preview/<branch>) e refaça o deploy. Em produção, não troque migração já aplicada: crie uma migração nova.`,
    };
  }
  const puladas = pendentes.filter((m) => m.when <= ultima);
  if (puladas.length) {
    return {
      ok: false,
      mensagem: `${puladas.map((m) => m.tag).join(", ")} é mais velha que a última migração aplicada neste banco e seria pulada em silêncio pelo Drizzle (dois PRs com migração mergeados na ordem inversa da geração). Apague a migração no branch, rode npm run db:generate de novo a partir da main atual e abra o PR com a migração nova.`,
    };
  }
  return { ok: true };
}

/** A mensagem do erro com a do Postgres (o Drizzle põe a dele em cause e corta a sua em "params:"). */
export function mensagemDoErro(err) {
  const base = err?.message || err?.type || String(err);
  const causa = err?.cause?.message;
  return causa && !base.includes(causa) ? `${base} — Postgres: ${causa}${err.cause.code ? ` (${err.cause.code})` : ""}` : base;
}

async function main() {
  const decision = shouldMigrate(process.env);
  console.log(`[fábrica] ${decision.reason}`);
  if (!decision.run) return;
  const { Client } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-serverless");
  const { migrate } = await import("drizzle-orm/neon-serverless/migrator");
  const client = new Client(process.env.DATABASE_URL);
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    const temHistorico = (await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') AS t")).rows[0]?.t;
    const noBanco = temHistorico ? (await client.query("SELECT hash, created_at FROM drizzle.__drizzle_migrations")).rows : [];
    const historico = conferirHistorico(noBanco, migracoesLocais());
    if (!historico.ok) throw new Error(historico.mensagem);
    await migrate(drizzle(client), { migrationsFolder: join(process.cwd(), "drizzle") });
    console.log("[fábrica] migrações aplicadas");
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => {});
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[fábrica] migração falhou: ${mensagemDoErro(err)}`);
    process.exitCode = 1; // falha o build: nada de subir código novo com banco velho
  });
}
