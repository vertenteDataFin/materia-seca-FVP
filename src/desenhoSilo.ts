import type { RelatorioSilo } from './relatorioSilos';
import { fmtData } from './util';

/**
 * Geometria do desenho da trincheira vista de lado (usada na tela e no PDF), como no simulador: a massa
 * entra da cabeceira para a frente, em rampa. Cada talhão de cada dia é a faixa diagonal entre a rampa
 * anterior e a seguinte, com área proporcional à massa verde; a última rampa é a face de trabalho.
 * A parte vazia é o que falta até a capacidade da trincheira. Altura exagerada para ver as camadas.
 * Cores por capim (um tom por capim, variando a claridade entre os talhões do mesmo capim).
 */

/** Capacidade de cada trincheira (m³), para desenhar quanto já foi ocupado. */
export const CAPACIDADE_TRINCHEIRA_M3 = 11000;

const MATIZES = [140, 30, 205, 280, 350, 55, 175, 240];

export interface GrupoCapim {
  capim: string;
  tMV: number;
  pct: number;
  talhoes: { talhaoId: string; nome: string; tMV: number; pct: number; cor: string }[];
}

/** hsl (graus, %, %) → #rrggbb (o PDF não entende hsl). */
function hslHex(h: number, s: number, l: number): string {
  const S = s / 100, L = l / 100;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Agrupa a origem do silo por capim (maior primeiro) e dá uma cor a cada talhão. */
export function capinsDoSilo(s: Pick<RelatorioSilo, 'origem'>): GrupoCapim[] {
  const grupos = new Map<string, GrupoCapim>();
  for (const o of s.origem) {
    const capim = o.capim?.trim() || 'Capim não informado';
    const g = grupos.get(capim) ?? { capim, tMV: 0, pct: 0, talhoes: [] };
    g.tMV += o.tMV;
    g.pct += o.pct;
    g.talhoes.push({ talhaoId: o.talhaoId, nome: o.nome, tMV: o.tMV, pct: o.pct, cor: '' });
    grupos.set(capim, g);
  }
  const lista = [...grupos.values()].sort((a, b) => b.tMV - a.tMV);
  lista.forEach((g, i) => {
    const h = MATIZES[i % MATIZES.length];
    g.talhoes.sort((a, b) => b.tMV - a.tMV);
    const n = g.talhoes.length;
    // do mais escuro ao mais claro dentro do capim
    g.talhoes.forEach((t, j) => (t.cor = hslHex(h, 55, n === 1 ? 45 : 32 + (j * 36) / (n - 1))));
  });
  return lista;
}

export type Ponto = [number, number];

export interface DesenhoSilo {
  grupos: GrupoCapim[];
  /** Fração da capacidade ocupada (0–1) e o que falta (m³; null sem volume). */
  ocupacao: number;
  falta: number | null;
  /** Caixa do desenho (unidades do desenho) e a trincheira dentro dela. */
  W: number;
  Hv: number;
  x0: number;
  w: number;
  topo: number;
  yb: number;
  fonte: number;
  faixas: { dia: string; talhaoId: string; nome: string; tMV: number; cor: string; pts: Ponto[] }[];
  /** Rampas onde muda o talhão (linha tracejada). */
  rampas: Ponto[][];
  /** Datas no topo, sem encostar uma na outra. */
  rotulos: { x: number; texto: string; alinhamento: 'left' | 'center' | 'right' }[];
}

export function desenhoSilo(s: RelatorioSilo, medidas: { w: number; h: number; r: number; fonte: number }): DesenhoSilo | null {
  const total = s.camadas.reduce((x, c) => x + c.tMV, 0);
  if (!total) return null;
  const { w, h, r, fonte } = medidas;
  const grupos = capinsDoSilo(s);
  const cor = new Map(grupos.flatMap((g) => g.talhoes.map((t) => [t.talhaoId, t.cor] as const)));
  const x0 = 8, topo = fonte + 8, yb = topo + h;
  const W = x0 + w + 6, Hv = yb + fonte + 8;

  const areaTotal = (w - r) * h + (r * h) / 2;
  const alturaEm = (a: number, x: number) => (x <= a ? h : x >= a + r ? 0 : h * (1 - (x - a) / r));
  const areaAte = (a: number) => {
    // integral de alturaEm(a, x) para x em [0, w]
    const plano = Math.max(0, Math.min(a, w)) * h;
    const u1 = Math.max(0, a), u2 = Math.min(w, a + r);
    const rampa = u2 > u1 ? h * ((u2 - u1) - ((u2 - a) ** 2 - (u1 - a) ** 2) / (2 * r)) : 0;
    return plano + rampa;
  };
  const frenteDa = (f: number) => {
    if (f <= 0) return -r;
    let lo = -r, hi = w - r;
    for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (areaAte(m) / areaTotal < f) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const xsChave = (...as: number[]) => [...new Set([0, w, ...as.flatMap((a) => [a, a + r])].map((x) => Math.max(0, Math.min(w, x))))].sort((p, q) => p - q);
  const pt = (x: number, alt: number): Ponto => [x0 + x, yb - alt];
  /** Polígono entre a rampa a0 (atrás) e a rampa a1 (à frente). */
  const faixa = (a0: number, a1: number): Ponto[] => {
    const xs = xsChave(a0, a1);
    return [...xs.map((x) => pt(x, alturaEm(a1, x))), ...xs.slice().reverse().map((x) => pt(x, alturaEm(a0, x)))];
  };
  const linhaRampa = (a: number): Ponto[] => xsChave(a).filter((x) => x <= a + r).map((x) => pt(x, alturaEm(a, x)));

  // ocupação: volume estimado sobre a capacidade da trincheira (sem volume, desenha como cheia)
  const ocupacao = s.volumeM3 != null ? Math.min(1, s.volumeM3 / CAPACIDADE_TRINCHEIRA_M3) : 1;
  const falta = s.volumeM3 != null ? Math.max(0, CAPACIDADE_TRINCHEIRA_M3 - s.volumeM3) : null;

  // pedaços: dia a dia e, dentro do dia, os talhões na ordem em que as cargas saíram
  let acum = 0;
  const pedacos = s.camadas.flatMap((c) => {
    const ordem = [...new Set(c.lista.map((l) => l.talhao))];
    const pos = (nome: string) => (ordem.includes(nome) ? ordem.indexOf(nome) : 99);
    return c.porTalhao.slice().sort((p, q) => pos(p.nome) - pos(q.nome)).map((p) => {
      const a0 = frenteDa((acum / total) * ocupacao);
      acum += p.tMV;
      return { dia: c.dia, p, a0, a1: frenteDa((acum / total) * ocupacao) };
    });
  });
  const marcas: { dia: string; a: number }[] = [];
  pedacos.forEach((x, i) => {
    if (i === 0 || x.p.talhaoId !== pedacos[i - 1].p.talhaoId) marcas.push({ dia: x.dia, a: x.a0 });
  });
  const xTexto = (a: number) => Math.max(0, Math.min(w, a));
  let ultimoX = -Infinity;
  const datas = marcas.filter((m, i) => {
    const x = xTexto(m.a);
    // a primeira data é alinhada à esquerda: precisa de mais espaço até a seguinte
    if (i > 0 && x - ultimoX < fonte * (ultimoX <= 0 ? 4.4 : 3.2)) return false;
    ultimoX = x;
    return true;
  });
  const fim = pedacos[pedacos.length - 1];
  // data do fim no topo da face de trabalho (substitui a última data se não couber)
  if (ocupacao < 1 && datas[datas.length - 1].dia !== fim.dia) {
    const xFim = xTexto(fim.a1);
    while (datas.length > 1 && xFim - xTexto(datas[datas.length - 1].a) < fonte * 3.2) datas.pop();
    datas.push({ dia: fim.dia, a: fim.a1 });
  }

  return {
    grupos,
    ocupacao,
    falta,
    W, Hv, x0, w, topo, yb, fonte,
    faixas: pedacos.map((x) => ({ dia: x.dia, talhaoId: x.p.talhaoId, nome: x.p.nome, tMV: x.p.tMV, cor: cor.get(x.p.talhaoId) ?? '#999999', pts: faixa(x.a0, x.a1) })),
    rampas: marcas.slice(1).map((m) => linhaRampa(m.a)),
    rotulos: datas.map((m, i) => {
      const x = x0 + xTexto(m.a);
      return { x, texto: fmtData(m.dia).slice(0, 5), alinhamento: i === 0 ? 'left' : x > x0 + w - fonte * 2 ? 'right' : 'center' };
    }),
  };
}
