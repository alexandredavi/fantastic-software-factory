// A trava da migração no build (o migrate.mjs vai para o produto): nunca migrar sem pedido explícito.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shouldMigrate } from "../templates/app/fsf/migrate.mjs";

function repo(withJournal = true) {
  const dir = mkdtempSync(join(tmpdir(), "fsf-migrate-"));
  if (withJournal) {
    mkdirSync(join(dir, "drizzle/meta"), { recursive: true });
    writeFileSync(join(dir, "drizzle/meta/_journal.json"), "{}");
  }
  return dir;
}

test("sem DATABASE_URL (dev, CI) nunca migra", () => {
  assert.equal(shouldMigrate({ FSF_MIGRATE: "1" }, repo()).run, false);
});

test("com DATABASE_URL mas sem FSF_MIGRATE=1 (ex.: preview sem branch do Neon) não migra", () => {
  const d = shouldMigrate({ DATABASE_URL: "postgres://x", VERCEL_ENV: "preview" }, repo());
  assert.equal(d.run, false);
  assert.match(d.reason, /preview/);
  assert.equal(shouldMigrate({ DATABASE_URL: "postgres://x", FSF_MIGRATE: "true" }, repo()).run, false, "só o valor 1 liga");
});

test("com os dois ligados migra; sem migrações em ./drizzle não", () => {
  assert.equal(shouldMigrate({ DATABASE_URL: "postgres://x", FSF_MIGRATE: "1", VERCEL_ENV: "production" }, repo()).run, true);
  assert.equal(shouldMigrate({ DATABASE_URL: "postgres://x", FSF_MIGRATE: "1" }, repo(false)).run, false);
});

test("revisão F4: a migração usa o driver com transação e um advisory lock", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../templates/app/fsf/migrate.mjs", import.meta.url), "utf8");
  assert.match(src, /drizzle-orm\/neon-serverless\/migrator/);
  assert.doesNotMatch(src, /neon-http\/migrator/);
  assert.match(src, /pg_advisory_lock/);
  assert.match(src, /pg_advisory_unlock/);
});

// Retro 2026-12-19 (Lida, #18 e #19): o preview do PR da #19 tinha aplicada a 0007 antiga do próprio PR; a resolução
// dos conflitos trocou por outra 0007 (da #18), com `when` posterior. O Drizzle só compara com o created_at mais alto:
// tentou criar a tabela de novo e o build caiu com a mensagem do Postgres cortada. Com `when` anterior, teria pulado a
// migração em silêncio (o código subiria sem a tabela) — o mesmo que acontece em produção quando dois PRs com
// migração são mergeados na ordem inversa da geração.
import { conferirHistorico, migracoesLocais, mensagemDoErro } from "../templates/app/fsf/migrate.mjs";

test("histórico em dia, só migração nova pendente, e redeploy de um commit antigo: segue", () => {
  const locais = [{ tag: "0006_a", hash: "h6", when: 600 }, { tag: "0007_b", hash: "h7", when: 700 }];
  assert.equal(conferirHistorico([{ hash: "h6", created_at: 600 }], locais).ok, true);
  assert.equal(conferirHistorico([{ hash: "h6", created_at: "600" }, { hash: "h7", created_at: "700" }], locais).ok, true);
  assert.equal(conferirHistorico([], locais).ok, true, "banco novo");
  // Redeploy de um commit anterior: o banco tem migração que o branch não tem, mas nada local pendente.
  assert.equal(conferirHistorico([{ hash: "h6", created_at: 600 }, { hash: "h7", created_at: 700 }], locais.slice(0, 1)).ok, true);
});

test("o banco tem migração que saiu do branch e há migração local pendente: para com o caminho de correção", () => {
  const locais = [{ tag: "0006_a", hash: "h6", when: 600 }, { tag: "0007_elite_power_man", hash: "h7novo", when: 900 }];
  const r = conferirHistorico([{ hash: "h6", created_at: 600 }, { hash: "h7velho", created_at: 700 }], locais);
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /0007_elite_power_man/);
  assert.match(r.mensagem, /não está mais em \.\/drizzle/);
  assert.match(r.mensagem, /preview/i);
  assert.match(r.mensagem, /branch do Neon/);
});

test("migração local mais velha que a última aplicada: o Drizzle pularia em silêncio, então para", () => {
  const locais = [{ tag: "0007_b", hash: "h7", when: 700 }, { tag: "0008_c", hash: "h8", when: 650 }];
  const r = conferirHistorico([{ hash: "h7", created_at: 700 }], locais);
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /0008_c/);
  assert.match(r.mensagem, /pulada/);
  assert.match(r.mensagem, /db:generate/);
});

test("migracoesLocais calcula o hash como o Drizzle (sha256 do .sql inteiro)", async () => {
  const { createHash } = await import("node:crypto");
  const dir = repo(false);
  mkdirSync(join(dir, "drizzle/meta"), { recursive: true });
  writeFileSync(join(dir, "drizzle/meta/_journal.json"), JSON.stringify({ entries: [{ idx: 0, when: 123, tag: "0000_x" }] }));
  writeFileSync(join(dir, "drizzle/0000_x.sql"), "CREATE TABLE x (id text);\n");
  assert.deepEqual(migracoesLocais(dir), [{ tag: "0000_x", when: 123, hash: createHash("sha256").update("CREATE TABLE x (id text);\n").digest("hex") }]);
});

test("a falha mostra a mensagem do Postgres (cause), não só a do Drizzle", () => {
  const err = new Error("Failed query: CREATE TABLE \"valor_hora\" … params:");
  err.cause = { message: 'relation "valor_hora" already exists', code: "42P07" };
  assert.match(mensagemDoErro(err), /already exists/);
  assert.match(mensagemDoErro(err), /42P07/);
  assert.equal(mensagemDoErro(new Error("x")), "x");
});
