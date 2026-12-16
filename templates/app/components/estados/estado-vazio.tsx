// Instalado pela fábrica (/fsf:setup ou ensure.mjs componentes). É do produto: ajuste o visual pelo DS,
// sem mudar as props. Toda tela mostra o vazio por aqui, com textos e ações passados pela tela.

import type { ReactNode } from "react";

type Props = {
  /** id do título, único na página (vira o aria-labelledby da seção). */
  id: string;
  /** O que não existe ainda, dito de forma direta (ex.: "Nenhum pedido nesta semana"). */
  titulo: string;
  /** O próximo passo, em uma frase. */
  descricao: string;
  /** Ações do próximo passo (botões ou links). */
  children?: ReactNode;
};

/** Estado vazio do produto: sempre diz o que aconteceu e oferece um próximo passo. */
export function EstadoVazio({ id, titulo, descricao, children }: Props) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id={id} className="font-heading text-xl font-semibold">
          {titulo}
        </h3>
        <p className="text-muted-foreground">{descricao}</p>
      </div>
      {children}
    </section>
  );
}
