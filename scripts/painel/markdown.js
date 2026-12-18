// Markdown do painel: um subconjunto do que o Claude escreve (parágrafos, títulos,
// listas, citações, blocos de código, tabelas, código, negrito, itálico e links https).
// Devolve uma árvore de dados, não HTML: o app.js monta os nós com createElement e
// textContent, então nada do texto vira marcação. As tags saem só desta lista fixa.
// Script clássico, sem import/export, para o navegador carregar sem build; o Node
// testa importando o arquivo e lendo globalThis.FsfMarkdown.
(function () {
  const ATRIBUTOS_DE_LINK = { target: "_blank", rel: "noopener noreferrer" };
  const LISTA = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const CERCA = /^\s*(`{3,}|~{3,})/;
  const TITULO = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
  const LINHA_HORIZONTAL = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const CITACAO = /^\s*>\s?/;
  const SEPARADOR_DE_TABELA = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

  function https(url) {
    try {
      const u = new URL(url);
      return u.protocol === "https:" ? u.href : null;
    } catch {
      return null;
    }
  }

  function inline(texto) {
    const saida = [];
    const re = /`([^`\n]+)`|\*\*([^*\n]+?)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\w*])|(https:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g;
    let pos = 0;
    let m;
    while ((m = re.exec(texto))) {
      if (m.index > pos) saida.push(texto.slice(pos, m.index));
      if (m[1] != null) saida.push({ t: "code", c: [m[1]] });
      else if (m[2] != null) saida.push({ t: "strong", c: inline(m[2]) });
      else if (m[3] != null) {
        const href = https(m[4]);
        saida.push(href ? { t: "a", a: { href, ...ATRIBUTOS_DE_LINK }, c: inline(m[3]) } : m[0]);
      } else if (m[5] != null) saida.push({ t: "em", c: inline(m[5]) });
      else if (m[6] != null) {
        const href = https(m[6]);
        saida.push(href ? { t: "a", a: { href, ...ATRIBUTOS_DE_LINK }, c: [m[6]] } : m[6]);
      }
      pos = re.lastIndex;
    }
    if (pos < texto.length) saida.push(texto.slice(pos));
    return saida;
  }

  // Quebras de linha simples continuam quebras: o Claude escreve assim.
  const comQuebras = (linhas) => linhas.flatMap((l, k) => (k ? [{ t: "br", c: [] }, ...inline(l.trim())] : inline(l.trim())));

  function celulas(linha) {
    let s = linha.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  }

  const ehTabela = (linhas, i) => linhas[i].includes("|") && i + 1 < linhas.length && linhas[i + 1].includes("|") && SEPARADOR_DE_TABELA.test(linhas[i + 1]);
  const vazia = (l) => !l.trim();
  const comecaBloco = (linhas, i) => {
    const l = linhas[i];
    return CERCA.test(l) || TITULO.test(l) || LISTA.test(l) || CITACAO.test(l) || LINHA_HORIZONTAL.test(l) || ehTabela(linhas, i);
  };

  function arvore(texto) {
    const linhas = String(texto ?? "").replace(/\r\n?/g, "\n").split("\n");
    const n = linhas.length;
    const blocos = [];
    let i = 0;
    while (i < n) {
      const l = linhas[i];
      let m;
      if (vazia(l)) {
        i++;
      } else if ((m = CERCA.exec(l))) {
        const cerca = m[1];
        const corpo = [];
        i++;
        while (i < n && !linhas[i].trim().startsWith(cerca)) corpo.push(linhas[i++]);
        i++;
        blocos.push({ t: "pre", c: [{ t: "code", c: [corpo.join("\n")] }] });
      } else if ((m = TITULO.exec(l))) {
        blocos.push({ t: m[1].length <= 2 ? "h4" : "h5", c: inline(m[2]) });
        i++;
      } else if (LINHA_HORIZONTAL.test(l)) {
        blocos.push({ t: "hr", c: [] });
        i++;
      } else if (ehTabela(linhas, i)) {
        const cabeca = celulas(l);
        i += 2;
        const corpo = [];
        while (i < n && !vazia(linhas[i]) && linhas[i].includes("|")) corpo.push(celulas(linhas[i++]));
        blocos.push({
          t: "div",
          a: { class: "md-tabela" },
          c: [
            {
              t: "table",
              c: [
                { t: "thead", c: [{ t: "tr", c: cabeca.map((c) => ({ t: "th", c: inline(c) })) }] },
                { t: "tbody", c: corpo.map((r) => ({ t: "tr", c: cabeca.map((_, k) => ({ t: "td", c: inline(r[k] ?? "") })) })) },
              ],
            },
          ],
        });
      } else if (CITACAO.test(l)) {
        const corpo = [];
        while (i < n && CITACAO.test(linhas[i])) corpo.push(linhas[i++].replace(CITACAO, ""));
        blocos.push({ t: "blockquote", c: arvore(corpo.join("\n")) });
      } else if ((m = LISTA.exec(l))) {
        const ordenada = /\d/.test(m[1]);
        const itens = [];
        while (i < n) {
          const mi = LISTA.exec(linhas[i]);
          if (mi && /\d/.test(mi[1]) === ordenada) {
            itens.push([mi[2]]);
            i++;
          } else if (itens.length && !vazia(linhas[i]) && /^\s+\S/.test(linhas[i]) && !mi) {
            itens[itens.length - 1].push(linhas[i++]);
          } else break;
        }
        const inicio = ordenada ? parseInt(m[1], 10) : 1;
        blocos.push({ t: ordenada ? "ol" : "ul", a: ordenada && inicio !== 1 ? { start: String(inicio) } : undefined, c: itens.map((partes) => ({ t: "li", c: comQuebras(partes) })) });
      } else {
        const corpo = [];
        while (i < n && !vazia(linhas[i]) && !(corpo.length && comecaBloco(linhas, i))) corpo.push(linhas[i++]);
        blocos.push({ t: "p", c: comQuebras(corpo) });
      }
    }
    return blocos;
  }

  globalThis.FsfMarkdown = { arvore, inline };
})();
