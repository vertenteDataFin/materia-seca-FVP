import { Fragment } from 'react';
import type { RelatorioSilo } from './relatorioSilos';
import { useCelular } from './components';
import { fmt, fmtData } from './util';

/**
 * Desenho da trincheira em corte: cada dia de enchimento é uma camada (da base ao topo, altura
 * proporcional à massa verde do dia), dividida na largura pelos talhões que entraram naquele dia.
 * Cores por capim (um tom por capim, variando a claridade entre os talhões do mesmo capim).
 * Ao lado, a quantidade de cada capim e de cada talhão no silo.
 */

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

  // trincheira em corte: fundo mais estreito que a boca (no celular, menos unidades para o texto não ficar miúdo)
  const [W, H, recuo, fonte] = celular ? [300, 150, 20, 11] : [600, 220, 40, 12];
  const folga = fonte * 3.6;
  const forma = `M${recuo},${H} L${W - recuo},${H} L${W},0 L0,0 Z`;
  const idClip = `clip-silo-${s.silo.replace(/\W/g, '')}`;
  let y = H;
  const faixas = s.camadas.map((c) => {
    const h = (c.tMV / total) * H;
    y -= h;
    let x = 0;
    const partes = c.porTalhao.map((p) => {
      const w = (p.tMV / c.tMV) * W;
      const r = { ...p, x, w };
      x += w;
      return r;
    });
    return { c, y, h, partes };
  });
  // datas só onde muda o talhão (início de cada trecho) e no topo, sem encostar uma na outra
  const chave = (i: number) => faixas[i].c.porTalhao.map((p) => p.talhaoId).sort().join('|');
  const marcas = faixas
    .map((f, i) => ({ dia: f.c.dia, y: f.y + f.h, muda: i === 0 || chave(i) !== chave(i - 1) }))
    .filter((m) => m.muda);
  const topo = faixas[faixas.length - 1];
  if (marcas[marcas.length - 1].dia !== topo.c.dia) marcas.push({ dia: topo.c.dia, y: topo.y, muda: true });
  let ultimo = Infinity;
  const rotulos = marcas.filter((m) => {
    if (ultimo - m.y < fonte + 2) return false;
    ultimo = m.y;
    return true;
  });

  return (
    <div className="diagrama-silo">
      <svg viewBox={`-2 -2 ${W + folga + 4} ${H + 4}`} role="img" aria-label={`Enchimento de ${s.silo} por talhão e capim`}>
        <defs>
          <clipPath id={idClip}><path d={forma} /></clipPath>
        </defs>
        <g clipPath={`url(#${idClip})`}>
          {faixas.map((f) =>
            f.partes.map((p) => (
              <rect key={`${f.c.dia}-${p.talhaoId}`} x={p.x} y={f.y} width={p.w + 0.5} height={f.h + 0.5} fill={cor.get(p.talhaoId) ?? '#999'}>
                <title>{`${fmtData(f.c.dia)} · ${p.nome} · ${t0(p.tMV)} t`}</title>
              </rect>
            )),
          )}
          {marcas.filter((m) => m.y > 0.5 && m.y < H - 0.5).map((m) => (
            <line key={m.dia} x1={0} x2={W} y1={m.y} y2={m.y} stroke="#fff" strokeOpacity={0.8} strokeWidth={1} strokeDasharray="4 3" />
          ))}
        </g>
        <path d={forma} fill="none" stroke="#5b5b5b" strokeWidth={2} />
        {rotulos.map((m, i) => (
          <text key={`${m.dia}-${i}`} x={W + 5} y={Math.min(H, Math.max(fonte * 0.8, m.y + fonte * 0.35))} fontSize={fonte} fill="#666">{fmtData(m.dia).slice(0, 5)}</text>
        ))}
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
      <small className="mudo nota-diagrama">Camadas por dia, da base ao topo; a altura de cada uma é proporcional à massa verde do dia.</small>
    </div>
  );
}
