#!/usr/bin/env node
// Gera os seed.sh autocontidos dos evals a partir de fontes únicas (o runner de evals não garante
// de onde o scaffold_script roda, então nada de "source" entre arquivos).
// node scripts/eval-seeds/build.mjs        → escreve
// node scripts/eval-seeds/build.mjs --check → falha se algum seed.sh estiver desatualizado (usado no npm test)

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { COMPONENTES_DE_ESTADO } from "../setup.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "../..");
const TEMPLATES = join(ROOT, "templates");

// O que o /fsf:setup grava a partir dos templates e as skills seguintes leem: docs/arquitetura.md (camadas,
// componentes e padrões) e os componentes de estado (0.14.0). Copiado dos templates para a semente não
// envelhecer: sem eles, o /fsf:prototipo trata o produto como antigo e o /fsf:spec escreve a arquitetura do zero.
const DO_SETUP = [
  ["arquitetura.md", "docs/arquitetura.md"],
  ...COMPONENTES_DE_ESTADO.map(([from, to]) => [join("app", from), to]),
];
const setupFiles = DO_SETUP.map(([from, to]) => {
  const body = readFileSync(join(TEMPLATES, from), "utf8").replace(/\r\n/g, "\n");
  if (/^FSF_TEMPLATE$/m.test(body)) throw new Error(`templates/${from} tem uma linha FSF_TEMPLATE, o delimitador do heredoc.`);
  return `mkdir -p ${dirname(to)}\ncat > ${to} <<'FSF_TEMPLATE'\n${body.endsWith("\n") ? body : `${body}\n`}FSF_TEMPLATE\n`;
}).join("");

const app = `${readFileSync(join(HERE, "app.sh"), "utf8").replace(/^#!.*\n/, "").replace(/^set -euo pipefail\n/m, "").trimEnd()}
# Do /fsf:setup (gerado de templates/ por build.mjs):
${setupFiles}`;

const SPEC_10 = readFileSync(join(HERE, "spec-10.md"), "utf8");
const DS_README = readFileSync(join(HERE, "design-readme.md"), "utf8");
const SPEC_10_DESIGN = readFileSync(join(HERE, "spec-10-design.md"), "utf8");
const TYPES = readFileSync(join(HERE, "tipos-tempo.ts"), "utf8");
const SPEC_20 = readFileSync(join(HERE, "spec-20.md"), "utf8");
const SESSAO = readFileSync(join(HERE, "sessao.ts"), "utf8");
const ACTIONS = readFileSync(join(HERE, "actions-registros.ts"), "utf8");
const SPEC_20_DESIGN = readFileSync(join(HERE, "spec-20-design.md"), "utf8");
const PRIVACIDADE = readFileSync(join(HERE, "privacidade-page.tsx"), "utf8");
const REVIEW_CONSISTENCIA = readFileSync(join(HERE, "review-consistencia.sh"), "utf8");

export const SEEDS = {
  "evals/design-system-ponteiro/seed.sh": app,
  "evals/prototipo-timer/seed.sh": `${app}
mkdir -p docs/specs docs/design
cat > docs/design/README.md <<'EOF'
${DS_README.trimEnd()}
EOF
cat > docs/specs/10-timer-iniciar-parar.md <<'EOF'
${SPEC_10.trimEnd()}
EOF
`,
  "evals/prototipo-conteudo/seed.sh": `${app}
mkdir -p docs/specs docs/design src/lib src/app
cat > docs/design/README.md <<'EOF'
${DS_README.trimEnd()}
EOF
cat > docs/specs/20-pagina-privacidade.md <<'EOF'
${SPEC_20.trimEnd()}
EOF
cat > src/lib/sessao.ts <<'EOF'
${SESSAO.trimEnd()}
EOF
cat > src/app/actions.ts <<'EOF'
${ACTIONS.trimEnd()}
EOF
`,
  "evals/spec-conteudo/seed.sh": `${app}
mkdir -p docs/specs docs/design src/lib src/app/privacidade
cat > docs/design/README.md <<'EOF'
${DS_README.trimEnd()}
EOF
cat > docs/specs/20-pagina-privacidade.md <<'EOF'
${SPEC_20_DESIGN.trimEnd()}
EOF
cat > src/lib/sessao.ts <<'EOF'
${SESSAO.trimEnd()}
EOF
cat > src/app/actions.ts <<'EOF'
${ACTIONS.trimEnd()}
EOF
cat > src/app/privacidade/page.tsx <<'EOF'
${PRIVACIDADE.trimEnd()}
EOF
`,
  "evals/review-consistencia/seed.sh": `${app}
${REVIEW_CONSISTENCIA.trimEnd()}
`,
  "evals/spec-timer/seed.sh": `${app}
mkdir -p docs/specs docs/design src/lib/types
cat > docs/design/README.md <<'EOF'
${DS_README.trimEnd()}
EOF
cat > docs/specs/10-timer-iniciar-parar.md <<'EOF'
${SPEC_10_DESIGN.trimEnd()}
EOF
cat > src/lib/types/tempo.ts <<'EOF'
${TYPES.trimEnd()}
EOF
`,
};

const header = (src) => `#!/usr/bin/env bash
# GERADO por scripts/eval-seeds/build.mjs — não edite à mão.
set -euo pipefail
${src.trimStart()}`;

const check = process.argv.includes("--check");
let stale = [];
for (const [rel, body] of Object.entries(SEEDS)) {
  const path = join(ROOT, rel);
  const want = header(body);
  if (check) { if (!existsSync(path) || readFileSync(path, "utf8") !== want) stale.push(rel); }
  else writeFileSync(path, want);
}
if (stale.length) { console.error(`seed.sh desatualizado: ${stale.join(", ")}. Rode: node scripts/eval-seeds/build.mjs`); process.exit(1); }
