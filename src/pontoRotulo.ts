/**
 * Ponto para o rótulo de um talhão: o ponto do polígono mais distante das bordas ("polo de inacessibilidade",
 * algoritmo polylabel da Mapbox). Diferente do centro do retângulo envolvente, fica sempre dentro do talhão,
 * mesmo em formatos em L, em U ou recortados por um pivô vizinho.
 *
 * Anéis em [lng, lat] (como no KML). A longitude é escalada por cos(lat) para medir distâncias em escala real.
 */
type P = [number, number];

function areaAnel(anel: P[]): number {
  let s = 0;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) s += (anel[j][0] - anel[i][0]) * (anel[j][1] + anel[i][1]);
  return Math.abs(s / 2);
}

/** Distância com sinal do ponto à borda dos anéis (positiva dentro, negativa fora). */
function distancia(x: number, y: number, aneis: P[][]): number {
  let dentro = false;
  let min = Infinity;
  for (const anel of aneis) {
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
      const [ax, ay] = anel[i];
      const [bx, by] = anel[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) dentro = !dentro;
      min = Math.min(min, distSegmento2(x, y, ax, ay, bx, by));
    }
  }
  return (dentro ? 1 : -1) * Math.sqrt(min);
}

function distSegmento2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  let x = ax;
  let y = ay;
  let dx = bx - x;
  let dy = by - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = bx; y = by; } else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

interface Celula { x: number; y: number; h: number; d: number; max: number }
const celula = (x: number, y: number, h: number, aneis: P[][]): Celula => {
  const d = distancia(x, y, aneis);
  return { x, y, h, d, max: d + h * Math.SQRT2 };
};

/** Polo de inacessibilidade de um polígono (anéis planos: o 1º é o contorno, os outros são buracos). */
export function poloInacessibilidade(aneis: P[][], precisao: number): P {
  const ext = aneis[0];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ext) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const lado = Math.min(maxX - minX, maxY - minY);
  if (lado === 0) return [minX, minY];
  let h = lado / 2;
  const fila: Celula[] = [];
  for (let x = minX; x < maxX; x += lado) for (let y = minY; y < maxY; y += lado) fila.push(celula(x + h, y + h, h, aneis));
  // melhor palpite inicial: o centroide, se estiver dentro; senão o centro do retângulo
  let melhor = celula((minX + maxX) / 2, (minY + maxY) / 2, 0, aneis);
  const cx = ext.reduce((s, p) => s + p[0], 0) / ext.length;
  const cy = ext.reduce((s, p) => s + p[1], 0) / ext.length;
  const c = celula(cx, cy, 0, aneis);
  if (c.d > melhor.d) melhor = c;
  let passos = 0;
  while (fila.length && passos++ < 5000) {
    // pega a célula mais promissora
    let k = 0;
    for (let i = 1; i < fila.length; i++) if (fila[i].max > fila[k].max) k = i;
    const cel = fila.splice(k, 1)[0];
    if (cel.d > melhor.d) melhor = cel;
    if (cel.max - melhor.d <= precisao) continue;
    h = cel.h / 2;
    fila.push(celula(cel.x - h, cel.y - h, h, aneis), celula(cel.x + h, cel.y - h, h, aneis), celula(cel.x - h, cel.y + h, h, aneis), celula(cel.x + h, cel.y + h, h, aneis));
  }
  return [melhor.x, melhor.y];
}

/**
 * Ponto do rótulo para a geometria do talhão (lista de anéis em [lng, lat]). Usa o maior anel
 * (os talhões não têm buracos; anéis extras são partes separadas) e devolve [lat, lng] para o Leaflet.
 */
export function pontoDoRotulo(geometria: P[][]): [number, number] {
  const aneis = geometria.filter((a) => a.length >= 3);
  if (!aneis.length) return [geometria[0]?.[0]?.[1] ?? 0, geometria[0]?.[0]?.[0] ?? 0];
  const maior = aneis.reduce((a, b) => (areaAnel(b) > areaAnel(a) ? b : a));
  const latMedia = maior.reduce((s, p) => s + p[1], 0) / maior.length;
  const k = Math.cos((latMedia * Math.PI) / 180) || 1;
  const plano = maior.map(([lng, lat]) => [lng * k, lat] as P);
  const [x, y] = poloInacessibilidade([plano], 1e-6);
  return [y, x / k];
}
