import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';

/** Distância (px) a partir da qual soltar o card dispara a ação. */
export const LIMITE_ARRASTE = 90;

/**
 * Arrastar a linha/card para os lados no lugar de botões de lápis e lixeira:
 * para a direita = editar, para a esquerda = excluir. Funciona com o dedo e com o mouse.
 * Movimento mais vertical que horizontal é rolagem da página e não arrasta.
 * O CSS (.arrastavel / .arrastando) mostra a faixa com o nome da ação (data-dir / data-esq).
 */
export function useArraste(opcoes: {
  podeDireita: boolean;
  podeEsquerda: boolean;
  aoDireita: (id: string) => void;
  aoEsquerda: (id: string) => void;
  rotuloDireita?: string;
  rotuloEsquerda?: string;
}) {
  const [arraste, setArraste] = useState<{ id: string; dx: number } | null>(null);
  const toque = useRef<{ id: string; x: number; y: number; ativo: boolean; pointerId: number } | null>(null);
  const arrastou = useRef(false);
  const ativo = opcoes.podeDireita || opcoes.podeEsquerda;

  function props(id: string, classe = '') {
    const dx = arraste?.id === id ? arraste.dx : 0;
    return {
      className: [
        classe,
        ativo ? 'arrastavel' : '',
        dx ? `arrastando ${dx < 0 ? 'para-esq' : 'para-dir'}${Math.abs(dx) >= LIMITE_ARRASTE ? ' pronto' : ''}` : '',
      ]
        .filter(Boolean)
        .join(' ') || undefined,
      style: dx ? ({ '--arraste': `${dx}px` } as CSSProperties) : undefined,
      'data-dir': opcoes.rotuloDireita ?? 'Editar',
      'data-esq': opcoes.rotuloEsquerda ?? 'Excluir',
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (!ativo) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if ((e.target as Element).closest('input, select, textarea')) return;
        toque.current = { id, x: e.clientX, y: e.clientY, ativo: false, pointerId: e.pointerId };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const i = toque.current;
        if (!i || i.pointerId !== e.pointerId) return;
        const ddx = e.clientX - i.x;
        const ddy = e.clientY - i.y;
        if (!i.ativo) {
          if (Math.abs(ddx) < 12) return;
          if (Math.abs(ddy) > Math.abs(ddx)) { toque.current = null; return; }
          i.ativo = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        let d = Math.max(-150, Math.min(150, ddx));
        if (d > 0 && !opcoes.podeDireita) d = 0;
        if (d < 0 && !opcoes.podeEsquerda) d = 0;
        setArraste({ id: i.id, dx: d });
      },
      onPointerUp: () => {
        const i = toque.current;
        toque.current = null;
        const d = arraste?.id === id ? arraste.dx : 0;
        setArraste(null);
        if (!i?.ativo) return;
        arrastou.current = true; // o clique que vem depois do arraste não abre nada
        if (d <= -LIMITE_ARRASTE) opcoes.aoEsquerda(id);
        else if (d >= LIMITE_ARRASTE) opcoes.aoDireita(id);
      },
      onPointerCancel: () => { toque.current = null; setArraste(null); },
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (arrastou.current) { arrastou.current = false; e.stopPropagation(); e.preventDefault(); }
      },
    };
  }
  return { props, ativo };
}
