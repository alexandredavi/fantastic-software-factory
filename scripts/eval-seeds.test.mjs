// As sementes dos evals da F2 representam um produto que já passou pelo /fsf:setup: precisam ter o que o
// setup cria e as skills seguintes leem. Sem src/components/estados, o /fsf:prototipo trata o produto como
// "montado antes do 0.14.0" e para no ensure.mjs componentes; sem docs/arquitetura.md, o /fsf:spec escreve
// um do zero, sem as camadas do template. Os dois casos reprovaram no CI desde a 0.14.0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPONENTES_DE_ESTADO } from "./setup.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TEMPLATES = join(ROOT, "templates");

// review-consistencia monta o próprio docs/arquitetura.md (um mini-Pauta com padrões registrados) de propósito.
const SEMENTES_DE_PRODUTO_MONTADO = ["design-system-ponteiro", "prototipo-timer", "prototipo-conteudo", "spec-timer", "spec-conteudo"];

// O que o setup.mjs grava a partir dos templates e as skills da F2 leem.
const DO_SETUP = [
  ["arquitetura.md", "docs/arquitetura.md"],
  ...COMPONENTES_DE_ESTADO.map(([from, to]) => [join("app", from), to]),
];

function rodarSemente(caso) {
  const cwd = mkdtempSync(join(tmpdir(), `seed-${caso}-`));
  const r = spawnSync("bash", [join(ROOT, "evals", caso, "seed.sh")], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `seed.sh de ${caso} falhou: ${r.stderr}`);
  return cwd;
}

for (const caso of SEMENTES_DE_PRODUTO_MONTADO) {
  test(`a semente de ${caso} tem o que o /fsf:setup cria (arquitetura e componentes de estado), igual ao template`, () => {
    const cwd = rodarSemente(caso);
    try {
      for (const [from, to] of DO_SETUP) {
        assert.ok(existsSync(join(cwd, to)), `${caso}: falta ${to}`);
        const want = readFileSync(join(TEMPLATES, from), "utf8").replace(/\r\n/g, "\n");
        assert.equal(readFileSync(join(cwd, to), "utf8"), want, `${caso}: ${to} difere de templates/${from}`);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}
