"use client";

// Instalado pela fábrica (/fsf:setup ou ensure.mjs componentes). É do produto: ajuste o visual pelo DS,
// sem mudar as props. Toda tela mostra erro por aqui (fsf-arch/estados barra Alert destructive fora desta pasta).

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

type Props = {
  /** O que não deu certo, do ponto de vista da pessoa (ex.: "Não deu para carregar os pedidos"). */
  titulo: string;
  /** O que ela pode fazer a respeito, em uma frase. */
  descricao: string;
  /** No error.tsx, o retry() do Next. Sem ele, o botão recarrega a página. */
  onTentarDeNovo?: () => void;
  /** Texto do botão, no tom do DS. */
  rotuloDaAcao?: string;
};

/** Estado de erro do produto: usado no error.tsx de cada rota e no ?estado=erro do protótipo. */
export function AvisoDeErro({ titulo, descricao, onTentarDeNovo, rotuloDaAcao = "Tentar de novo" }: Props) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{titulo}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <span>{descricao}</span>
        <Button size="lg" onClick={() => (onTentarDeNovo ? onTentarDeNovo() : window.location.reload())}>
          {rotuloDaAcao}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
