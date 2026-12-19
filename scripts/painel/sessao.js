// Regras do diálogo da sessão que não dependem do DOM, à parte para o Node testar (como o markdown.js): o app.js usa
// globalThis.FsfSessao. Script clássico, sem import/export, para o navegador carregar sem build.
(function () {
  // Os eventos que faltam na tela, em ordem e sem repetir: o histórico lido ao abrir o diálogo mais os que chegaram
  // pelo fluxo enquanto a leitura corria. Sem isso, um evento novo que chegasse antes do histórico subia a numeração e
  // o histórico inteiro (com numeração menor) era descartado.
  function eventosNovos(ultimoSeq, ...listas) {
    const porSeq = new Map();
    for (const lista of listas) {
      for (const ev of lista ?? []) {
        const seq = ev?.seq;
        if (Number.isFinite(seq) && seq > ultimoSeq && !porSeq.has(seq)) porSeq.set(seq, ev);
      }
    }
    return [...porSeq.values()].sort((a, b) => a.seq - b.seq);
  }

  // A caixa do pedido (permissão ou perguntas) só é redesenhada quando o pedido muda. Redesenhar a cada evento ou a
  // cada rodada de 30 s apagava o que a pessoa já tinha marcado e escrito nas respostas.
  function chaveDoPendente(sessao, pendente) {
    return pendente ? `${sessao ?? ""}:${pendente.tipo ?? ""}:${pendente.id ?? ""}` : "";
  }

  globalThis.FsfSessao = { eventosNovos, chaveDoPendente };
})();
