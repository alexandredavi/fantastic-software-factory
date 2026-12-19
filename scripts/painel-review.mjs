// Achados e correções do review da fábrica, por story, lidos do PR (gh pr list --json reviews,comments,commits).
//
// - O review da fábrica é o comentário de review do /fsf:review, com o veredito que a máquina lê
//   (<!-- fsf:review sha=<commit> bloqueia=<sim|nao> -->) e a tabela de achados do agents/reviewer.md
//   (| # | Gravidade | Onde | Problema | Cenário que falha | Correção sugerida |). Na spec, o parecer ("Parecer da
//   fábrica") lista os ❌.
// - O que cada rodada corrigiu: os commits entre um review e o seguinte e, quando a rodada comenta no PR o que
//   corrigiu, esse comentário (MARCADOR_ACHADOS, ou um corpo que começa com "## Achados corrigidos").
// Puro: nada aqui chama o gh. O painel.mjs lê os PRs e passa para cá.

export const MARCADOR_REVIEW = /<!-- fsf:review sha=([0-9a-f]{7,40}) bloqueia=(sim|nao) -->/;
export const MARCADOR_ACHADOS = /<!-- fsf:achados rodada=(\d+)(?: sha=([0-9a-f]{7,40}))? -->/;
const TITULO_ACHADOS = /^\s*#{2,3}\s*Achados corrigidos/i;
const PARECER = /Parecer da fábrica/;
export const GRAVIDADES = ["Bloqueia", "Importante", "Menor"];
// A identidade git do Mr. Whiz (a mesma do status.mjs).
const WHIZ_EMAIL = "fsf-whiz@users.noreply.github.com";
const LIMITE_TEXTO = 8000;

// Texto de tabela do review para a página: sem negrito, sem crases (o "Onde" já sai em fonte de código) e sem <br>.
const limpar = (t) => String(t ?? "").replace(/\*\*|__/g, "").replace(/`/g, "").replace(/<br\s*\/?>/gi, " ").trim();
const cortar = (t, n = LIMITE_TEXTO) => {
  const s = String(t ?? "");
  return s.length > n ? `${s.slice(0, n)}\n…` : s;
};

function celulas(linha) {
  // "| a | b \| c |" → ["a", "b | c"]: a barra escapada fica dentro da célula.
  const s = linha.trim().replace(/^\|/, "").replace(/\|$/, "");
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

/** Os achados da tabela do review: [{ n, gravidade, onde, problema }]. Só as linhas com uma gravidade conhecida. */
export function achadosDaTabela(md) {
  const achados = [];
  for (const linha of String(md ?? "").split(/\r?\n/)) {
    if (!linha.trim().startsWith("|")) continue;
    const c = celulas(linha);
    if (c.length < 4) continue;
    const g = /^(?:[^\p{L}]*)(bloqueia|importante|menor)/iu.exec(limpar(c[1]));
    if (!g) continue;
    const gravidade = GRAVIDADES.find((x) => x.toLowerCase() === g[1].toLowerCase());
    achados.push({ n: limpar(c[0]), gravidade, onde: limpar(c[2]), problema: limpar(c[3]) });
  }
  return achados;
}

/** Os itens ❌ de um parecer de spec. */
export function reprovadosDoParecer(md) {
  return String(md ?? "")
    .split(/\r?\n/)
    .filter((l) => l.includes("❌"))
    .map((l) => limpar(l.replace(/^\s*[-*|]\s*/, "").replace(/\|/g, " ").replace(/\s+/g, " ")))
    .filter(Boolean)
    .slice(0, 30);
}

/** "Bloqueia o merge: sim — motivo" → { bloqueia, motivo }. */
export function vereditoDoTexto(md) {
  const m = /Bloqueia o merge:\s*\**\s*(sim|não|nao)\**\s*[—–-]*\s*(.*)/i.exec(String(md ?? ""));
  // "sim. O código…" ou "sim — o check…": o motivo começa depois da pontuação.
  return m ? { bloqueia: m[1].toLowerCase() === "sim", motivo: limpar(m[2]).replace(/^[.:;,—–-]+\s*/, "") || null } : null;
}

const quando = (x) => x.submittedAt ?? x.createdAt ?? x.committedDate ?? "";
const ehDaFabrica = (body) => MARCADOR_REVIEW.test(body ?? "") || PARECER.test(body ?? "");
const ehCorrecao = (body) => MARCADOR_ACHADOS.test(body ?? "") || TITULO_ACHADOS.test(body ?? "");

export function contarAchados(achados) {
  const c = {};
  for (const a of achados) c[a.gravidade] = (c[a.gravidade] ?? 0) + 1;
  return c;
}

/** "1 bloqueia · 2 menores", para a célula do Review na linha de produção. */
export function resumoDosAchados(achados) {
  const c = contarAchados(achados);
  const plural = { Bloqueia: ["bloqueia", "bloqueiam"], Importante: ["importante", "importantes"], Menor: ["menor", "menores"] };
  return GRAVIDADES.filter((g) => c[g]).map((g) => `${c[g]} ${plural[g][c[g] === 1 ? 0 : 1]}`).join(" · ");
}

/**
 * O review da fábrica de um PR: o último review (achados, veredito, se é do commit atual) e as rodadas de correção
 * que vieram depois de cada review. null quando o PR ainda não tem review da fábrica.
 */
export function reviewDaFabrica(pr) {
  const reviews = (pr?.reviews ?? []).filter((r) => ehDaFabrica(r.body)).sort((a, b) => quando(a).localeCompare(quando(b)));
  if (!reviews.length) return null;
  const ultimo = reviews.at(-1);
  const corpo = String(ultimo.body ?? "");
  const marca = MARCADOR_REVIEW.exec(corpo);
  const parecer = !marca && PARECER.test(corpo);
  const veredito = vereditoDoTexto(corpo);
  const achados = parecer ? reprovadosDoParecer(corpo).map((problema, i) => ({ n: String(i + 1), gravidade: "Reprovado", onde: "", problema })) : achadosDaTabela(corpo);
  const head = String(pr.headRefOid ?? "");
  const sha = marca?.[1] ?? null;

  // As correções comentadas no PR (comentário comum ou de review), com a rodada quando o marcador diz.
  const correcoes = [...(pr.comments ?? []), ...(pr.reviews ?? [])]
    .filter((c) => ehCorrecao(c.body))
    .map((c) => ({ em: quando(c), rodada: Number(MARCADOR_ACHADOS.exec(c.body)?.[1]) || null, texto: cortar(String(c.body).replace(MARCADOR_ACHADOS, "").trim()), url: c.url ?? null }))
    .sort((a, b) => a.em.localeCompare(b.em));
  const commits = [...(pr.commits ?? [])].sort((a, b) => quando(a).localeCompare(quando(b)));

  const rodadas = [];
  reviews.forEach((r, i) => {
    const de = quando(r);
    const ate = reviews[i + 1] ? quando(reviews[i + 1]) : null;
    const dentro = (em) => em > de && (ate === null || em <= ate);
    const cs = commits.filter((c) => dentro(quando(c)));
    const n = i + 1;
    const cr = correcoes.filter((c) => (c.rodada ? c.rodada === n : dentro(c.em)));
    if (!cs.length && !cr.length) return;
    rodadas.push({
      n,
      depoisDe: de,
      revisadoEm: ate,
      commits: cs.map((c) => ({
        oid: String(c.oid ?? "").slice(0, 7),
        titulo: limpar(c.messageHeadline ?? ""),
        em: quando(c),
        whiz: (c.authors ?? []).some((a) => String(a.email ?? "").toLowerCase() === WHIZ_EMAIL),
      })),
      correcoes: cr.map(({ em, texto, url }) => ({ em, texto, url })),
    });
  });

  return {
    tipo: parecer ? "parecer" : "review",
    em: quando(ultimo),
    sha: sha ? sha.slice(0, 7) : null,
    // Sem marcador (o parecer), não dá para dizer o commit: conta como atual só quando nada entrou depois dele.
    atual: sha ? head.startsWith(sha) : !commits.some((c) => quando(c) > quando(ultimo)),
    bloqueia: marca ? marca[2] === "sim" : veredito?.bloqueia ?? null,
    motivo: veredito?.motivo ?? null,
    achados,
    resumo: parecer ? (achados.length ? `${achados.length} ${achados.length === 1 ? "reprovado" : "reprovados"}` : "") : resumoDosAchados(achados),
    revisoes: reviews.length,
    rodadas,
    url: pr.url ?? null,
  };
}
