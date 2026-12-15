import { Fragment } from 'react';
import type { RelatorioSilo } from './relatorioSilos';
import { useCelular } from './components';
import { fmt, fmtData } from './util';

/**
 * Desenho da trincheira vista de lado, enchendo em rampa da cabeceira para a frente: cada talhão de
 * cada dia é uma faixa diagonal com área proporcional à massa verde.
 * Cores por capim (um tom por capim, variando a claridade entre os talhões do mesmo capim).
 * Ao lado, a quantidade de cada capim e de cada talhão no silo.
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
    g.talhoes.forEach((t, j) => {
      // do mais escuro ao mais claro dentro do capim
      const l = n === 1 ? 45 : 32 + (j * 36) / (n - 1);
      t.cor = `hsl(${h} 55% ${l}%)`;
    });
  });
  return lista;
}

const t0 = (v: number) => Math.round(v).toLocaleString('pt-BR');

export default function DiagramaSilo({ s }: { s: RelatorioSilo }) {
  const celular = useCelular();
  const grupos = capinsDoSilo(s);
  const cor = new Map(grupos.flatMap((g) => g.talhoes.map((t) => [t.talhaoId, t.cor] as const)));
  const total = s.camadas.reduce((x, c) => x + c.tMV, 0);
  if (!total) return null;

  // Trincheira vista de lado, como no simulador: a massa entra da cabeceira para a frente, em rampa.
  // Cada dia é a faixa diagonal entre a rampa do fim do dia anterior e a do fim do dia; a última rampa
  // é a face de trabalho. Altura exagerada para ver as camadas.
  const [w, h, r, fonte] = celular ? [300, 90, 70, 11] : [600, 130, 130, 12];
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
  const pt = (x: number, alt: number) => `${(x0 + x).toFixed(1)},${(yb - alt).toFixed(1)}`;
  /** Polígono entre a rampa a0 (embaixo/atrás) e a rampa a1 (em cima/à frente). */
  const faixa = (a0: number, a1: number) => {
    const xs = xsChave(a0, a1);
    return [...xs.map((x) => pt(x, alturaEm(a1, x))), ...xs.slice().reverse().map((x) => pt(x, alturaEm(a0, x)))].join(' ');
  };
  const linhaRampa = (a: number) => xsChave(a).filter((x) => alturaEm(a, x) > 0 || x <= a + r).map((x) => pt(x, alturaEm(a, x))).join(' ');

  // ocupação: volume estimado sobre a capacidade da trincheira (sem volume, desenha como cheia)
  const ocupacao = s.volumeM3 != null ? Math.min(1, s.volumeM3 / CAPACIDADE_TRINCHEIRA_M3) : 1;
  const falta = s.volumeM3 != null ? Math.max(0, CAPACIDADE_TRINCHEIRA_M3 - s.volumeM3) : null;

  // pedaços: dia a dia e, dentro do dia, os talhões na ordem em que as cargas saíram
  let acum = 0;
  const pedacos = s.camadas.flatMap((c) => {
    const ordem = [...new Set(c.lista.map((l) => l.talhao))];
    const partes = c.porTalhao.slice().sort((p, q) => (ordem.indexOf(p.nome) + 99 * +(ordem.indexOf(p.nome) < 0)) - (ordem.indexOf(q.nome) + 99 * +(ordem.indexOf(q.nome) < 0)));
    return partes.map((p) => {
      const a0 = frenteDa((acum / total) * ocupacao);
      acum += p.tMV;
      return { dia: c.dia, p, a0, a1: frenteDa((acum / total) * ocupacao) };
    });
  });
  // fronteiras onde muda o talhão (linha tracejada) e datas no topo, sem encostar uma na outra
  const marcas: { dia: string; a: number }[] = [];
  pedacos.forEach((x, i) => {
    if (i === 0) marcas.push({ dia: x.dia, a: x.a0 });
    else if (x.p.talhaoId !== pedacos[i - 1].p.talhaoId) marcas.push({ dia: x.dia, a: x.a0 });
  });
  const xTexto = (a: number) => Math.max(0, Math.min(w, a));
  let ultimoX = -Infinity;
  const rotulos = marcas.filter((m, i) => {
    const x = xTexto(m.a);
    // a primeira data é alinhada à esquerda: precisa de mais espaço até a seguinte
    if (i > 0 && x - ultimoX < fonte * (ultimoX <= 0 ? 4.4 : 3.2)) return false;
    ultimoX = x;
    return true;
  });
  const fim = pedacos[pedacos.length - 1];
  // data do fim no topo da face de trabalho (substitui a última data se não couber)
  const xFim = xTexto(fim.a1);
  if (ocupacao < 1 && rotulos[rotulos.length - 1].dia !== fim.dia) {
    while (rotulos.length > 1 && xFim - xTexto(rotulos[rotulos.length - 1].a) < fonte * (rotulos.length === 1 ? 4.4 : 3.2)) rotulos.pop();
    rotulos.push({ dia: fim.dia, a: fim.a1 });
  }

  return (
    <div className="diagrama-silo">
      <p className="ocupacao-silo">
        {s.volumeM3 != null
          ? <>Ocupação <strong>{fmt(ocupacao * 100, 0)}%</strong> · {t0(s.volumeM3)} de {t0(CAPACIDADE_TRINCHEIRA_M3)} m³{falta ? ` (faltam ${t0(falta)} m³)` : ''}</>
          : <>Capacidade {t0(CAPACIDADE_TRINCHEIRA_M3)} m³</>}
      </p>
      <svg viewBox={`0 0 ${W} ${Hv}`} role="img" aria-label={`Enchimento de ${s.silo} por talhão e capim`}>
        <rect x={x0} y={topo} width={w} height={h} fill="#f3f1ea" />
        {pedacos.map((x, i) => (
          <polygon key={i} points={faixa(x.a0, x.a1)} fill={cor.get(x.p.talhaoId) ?? '#999'} stroke={cor.get(x.p.talhaoId) ?? '#999'} strokeWidth={0.6}>
            <title>{`${fmtData(x.dia)} · ${x.p.nome} · ${t0(x.p.tMV)} t`}</title>
          </polygon>
        ))}
        {marcas.slice(1).map((m, i) => (
          <polyline key={i} points={linhaRampa(m.a)} fill="none" stroke="#fff" strokeOpacity={0.85} strokeWidth={1} strokeDasharray="4 3" />
        ))}
        <polyline points={`${x0 + w},${topo} ${x0},${topo}`} fill="none" stroke="#8a8a8a" strokeWidth={1} strokeDasharray="2 3" />
        <polyline points={`${x0 + w},${yb} ${x0},${yb} ${x0},${topo - 4}`} fill="none" stroke="#5b5b5b" strokeWidth={2.5} />
        {rotulos.map((m, i) => {
          const x = x0 + xTexto(m.a);
          return <text key={i} x={x} y={topo - 5} fontSize={fonte} fill="#666" textAnchor={i === 0 ? 'start' : x > x0 + w - fonte * 2 ? 'end' : 'middle'}>{fmtData(m.dia).slice(0, 5)}</text>;
        })}
        <text x={x0} y={Hv - 3} fontSize={fonte} fill="#888">cabeceira</text>
        <text x={x0 + w} y={Hv - 3} fontSize={fonte} fill="#888" textAnchor="end">frente</text>
      </svg>
      <table className="legenda-silo">
        <tbody>
          {grupos.map((g) => (
            <Fragment key={g.capim}>
              <tr className="capim">
                <th>{g.capim}</th>
                <td className="n">{t0(g.tMV)} t</td>
                <td className="n">{fmt(g.pct, 0)}%</td>
              </tr>
              {g.talhoes.map((t) => (
                <tr key={t.talhaoId}>
                  <td><span className="amostra-cor" style={{ background: t.cor }} />{t.nome}</td>
                  <td className="n">{t0(t.tMV)} t</td>
                  <td className="n mudo">{fmt(t.pct, 0)}%</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
      <small className="mudo nota-diagrama">Trincheira vista de lado: a massa entra da cabeceira para a frente, em rampa. Cada faixa é proporcional à massa verde que entrou; a parte vazia é o que falta até 11.000 m³. As datas marcam onde mudou o talhão.</small>
    </div>
  );
}
