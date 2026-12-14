/**
 * No celular as explicações (p.dica) mostram 3 linhas (styles.css); um toque abre ou fecha o texto inteiro.
 * Links, botões e campos dentro da explicação continuam funcionando normalmente.
 */
export function ativarDicasRecolhiveis(): () => void {
  const alternar = (e: MouseEvent) => {
    const alvo = e.target as Element | null;
    const p = alvo?.closest?.('p.dica');
    if (!p || alvo!.closest('a, button, input, select, label') || !window.matchMedia('(max-width: 700px)').matches) return;
    p.classList.toggle('aberta');
  };
  document.addEventListener('click', alternar);
  return () => document.removeEventListener('click', alternar);
}
