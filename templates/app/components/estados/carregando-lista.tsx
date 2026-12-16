// Instalado pela fábrica (/fsf:setup ou ensure.mjs componentes). É do produto: ajuste o esqueleto para
// lembrar a lista real do produto, sem mudar as props. Toda tela carrega por aqui (fsf-arch/estados barra
// Skeleton fora desta pasta). Formato novo de carregando (ex.: um formulário) entra nesta pasta, ao lado.

import { Skeleton } from "@/components/ui/skeleton";

type Props = {
  /** Lido por leitor de tela (ex.: "Carregando pedidos"). */
  rotulo: string;
  /** Quantas linhas de esqueleto mostrar. */
  itens?: number;
};

/** Carregando do produto: o esqueleto de um título e de uma lista. */
export function CarregandoLista({ rotulo, itens = 3 }: Props) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label={rotulo}>
      <Skeleton className="h-8 w-48" />
      {Array.from({ length: itens }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
      ))}
    </div>
  );
}
