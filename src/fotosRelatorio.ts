/**
 * Fotos ao lado do relatório em imagem (prints das amostras de milho e de caminhão):
 * arrumadas em linhas, cada uma com a sua proporção, na altura do relatório.
 */

/** Largura máxima da área de fotos ao lado do relatório. */
const LARGURA_MAX_FOTOS = 2400;
/** As fotos começam abaixo do cabeçalho (170 px) e terminam na margem de baixo. */
export const TOPO_FOTOS = 206;
const GAP_FOTOS = 20;
/** Distância entre o relatório e as fotos. */
const AFASTAMENTO = 32;

interface Retangulo {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Arruma as fotos em linhas (sem sobra entre elas) na altura útil, escolhendo quantas por linha deixa as
 * fotos maiores. Posições relativas ao canto da área de fotos.
 */
function arrumarFotos(fotos: ImageBitmap[], alturaUtil: number): { rets: Retangulo[]; largura: number } {
  // Prefere arrumações em que nenhuma linha precisou encolher (sem faixa vazia em cima e embaixo); entre elas, a de fotos maiores.
  let melhor = { rets: [] as Retangulo[], largura: 0, area: -1, cabe: false };
  for (let porLinha = 1; porLinha <= fotos.length; porLinha++) {
    const linhas = Math.ceil(fotos.length / porLinha);
    const hLinha = (alturaUtil - (linhas - 1) * GAP_FOTOS) / linhas;
    const rets: Retangulo[] = [];
    let largura = 0;
    let area = 0;
    let cabe = true;
    for (let l = 0; l < linhas; l++) {
      const daLinha = fotos.slice(l * porLinha, (l + 1) * porLinha);
      const gaps = (daLinha.length - 1) * GAP_FOTOS;
      const natural = daLinha.reduce((s, f) => s + (hLinha * f.width) / f.height, 0);
      const e = Math.min(1, (LARGURA_MAX_FOTOS - gaps) / natural);
      if (e < 1) cabe = false;
      const h = hLinha * e;
      let x = 0;
      for (const f of daLinha) {
        const w = (h * f.width) / f.height;
        rets.push({ x, y: l * (hLinha + GAP_FOTOS) + (hLinha - h) / 2, w, h });
        x += w + GAP_FOTOS;
        area += w * h;
      }
      largura = Math.max(largura, x - GAP_FOTOS);
    }
    if ((cabe && !melhor.cabe) || (cabe === melhor.cabe && area > melhor.area)) melhor = { rets, largura, area, cabe };
  }
  return melhor;
}

/**
 * Gera o PNG: `desenhar` pinta o relatório (fundo e cabeçalho na largura toda do canvas) e devolve a altura;
 * a 1ª passada só mede. Com fotos, o canvas fica mais largo e elas vão à direita do relatório.
 */
export async function gerarComFotos(
  largura: number,
  margem: number,
  fotos: ImageBitmap[],
  desenhar: (ctx: CanvasRenderingContext2D) => number,
): Promise<Blob> {
  const medida = document.createElement('canvas').getContext('2d');
  if (!medida) throw new Error('Este navegador não gera imagens.');
  medida.canvas.width = largura;
  medida.canvas.height = 4000;
  const altura = Math.ceil(desenhar(medida));
  const arrumacao = fotos.length ? arrumarFotos(fotos, altura - TOPO_FOTOS - margem) : null;
  const x0 = largura - margem + AFASTAMENTO;
  const canvas = document.createElement('canvas');
  canvas.width = arrumacao ? Math.ceil(x0 + arrumacao.largura + margem) : largura;
  canvas.height = altura;
  const ctx = canvas.getContext('2d')!;
  desenhar(ctx);
  arrumacao?.rets.forEach(({ x, y, w, h }, i) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x0 + x, TOPO_FOTOS + y, w, h, 18);
    ctx.clip();
    ctx.drawImage(fotos[i], x0 + x, TOPO_FOTOS + y, w, h);
    ctx.restore();
  });
  return new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('Falha ao gerar a imagem.'))), 'image/png'));
}
