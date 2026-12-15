import { Fragment } from 'react';
import type { RelatorioSilo } from './relatorioSilos';
import { useCelular } from './components';
import { CAPACIDADE_TRINCHEIRA_M3, desenhoSilo, type Ponto } from './desenhoSilo';
import { fmt, fmtData } from './util';

/**
 * Desenho da trincheira vista de lado, enchendo em rampa da cabeceira para a frente (geometria em
 * desenhoSilo.ts, a mesma do PDF). Ao lado, a quantidade de cada capim e de cada talhão no silo.
 */

const t0 = (v: number) => Math.round(v).toLocaleString('pt-BR');
const pontos = (ps: Ponto[]) => ps.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
const ANCORA = { left: 'start', center: 'middle', right: 'end' } as const;

export default function DiagramaSilo({ s }: { s: RelatorioSilo }) {
  const celular = useCelular();
  // no celular, menos unidades para o texto não ficar miúdo
  const d = desenhoSilo(s, celular ? { w: 300, h: 90, r: 70, fonte: 11 } : { w: 600, h: 130, r: 130, fonte: 12 });
  if (!d) return null;
  const { W, Hv, x0, w, topo, yb, fonte } = d;

  return (
    <div className="diagrama-silo">
      <p className="ocupacao-silo">
        {s.volumeM3 != null
          ? <>Ocupação <strong>{fmt(d.ocupacao * 100, 0)}%</strong> · {t0(s.volumeM3)} de {t0(CAPACIDADE_TRINCHEIRA_M3)} m³{d.falta ? ` (faltam ${t0(d.falta)} m³)` : ''}</>
          : <>Capacidade {t0(CAPACIDADE_TRINCHEIRA_M3)} m³</>}
      </p>
      <svg viewBox={`0 0 ${W} ${Hv}`} role="img" aria-label={`Enchimento de ${s.silo} por talhão e capim`}>
        <rect x={x0} y={topo} width={w} height={yb - topo} fill="#f3f1ea" />
        {d.faixas.map((f, i) => (
          <polygon key={i} points={pontos(f.pts)} fill={f.cor} stroke={f.cor} strokeWidth={0.6}>
            <title>{`${fmtData(f.dia)} · ${f.nome} · ${t0(f.tMV)} t`}</title>
          </polygon>
        ))}
        {d.rampas.map((ps, i) => (
          <polyline key={i} points={pontos(ps)} fill="none" stroke="#fff" strokeOpacity={0.85} strokeWidth={1} strokeDasharray="4 3" />
        ))}
        <polyline points={`${x0 + w},${topo} ${x0},${topo}`} fill="none" stroke="#8a8a8a" strokeWidth={1} strokeDasharray="2 3" />
        <polyline points={`${x0 + w},${yb} ${x0},${yb} ${x0},${topo - 4}`} fill="none" stroke="#5b5b5b" strokeWidth={2.5} />
        {d.rotulos.map((m, i) => (
          <text key={i} x={m.x} y={topo - 5} fontSize={fonte} fill="#666" textAnchor={ANCORA[m.alinhamento]}>{m.texto}</text>
        ))}
        <text x={x0} y={Hv - 3} fontSize={fonte} fill="#888">cabeceira</text>
        <text x={x0 + w} y={Hv - 3} fontSize={fonte} fill="#888" textAnchor="end">frente</text>
      </svg>
      <table className="legenda-silo">
        <tbody>
          {d.grupos.map((g) => (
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
      <small className="mudo nota-diagrama">Trincheira vista de lado: a massa entra da cabeceira para a frente, em rampa. Cada faixa é proporcional à massa verde que entrou; a parte vazia é o que falta até {t0(CAPACIDADE_TRINCHEIRA_M3)} m³. As datas marcam onde mudou o talhão.</small>
    </div>
  );
}
