import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { granulometriaMilho, METAS_MILHO, MS_MILHO, msMilho, situacaoMSMilho, TEXTO_SITUACAO_MS_MILHO } from './milhoReidratado';
import type { AmostraMilho } from './tipos';
import { fmt, fmtData } from './util';
import { fmtSaida } from './colheita';

const A = 100; // altura lógica (viewBox); a largura acompanha o cartão
const PX_POR_UNIDADE = 2.2;
const M = { topo: 8, dir: 24, base: 16, esq: 22 };
const HORA = 3600000;

/** O que o gráfico mostra: a MS ou uma das metas de granulometria (Penn State do milho). */
interface Medida {
  chave: string;
  botao: string;
  titulo: string;
  valor: (a: AmostraMilho) => number | null;
  ok: (v: number, a: AmostraMilho) => boolean;
  situacao: (v: number, a: AmostraMilho) => string;
  /** Faixa da meta, ao fundo. */
  faixa: [number, number];
  textoFaixa: string;
  /** Eixo mínimo (amplia se algum valor passar). */
  eixo: [number, number];
}

const MEDIDAS: Medida[] = [
  {
    chave: 'ms',
    botao: 'MS',
    titulo: 'MS',
    valor: (a) => msMilho(a),
    ok: (v) => situacaoMSMilho(v) === 'ok',
    situacao: (v) => TEXTO_SITUACAO_MS_MILHO[situacaoMSMilho(v)!],
    faixa: [MS_MILHO.meta, MS_MILHO.max],
    textoFaixa: `meta ${MS_MILHO.meta}–${MS_MILHO.max}%`,
    eixo: [50, 70],
  },
  ...METAS_MILHO.map((meta, i): Medida => ({
    chave: meta.chave,
    botao: meta.rotulo,
    titulo: `Penn State ${meta.rotulo}`,
    valor: (a) => granulometriaMilho(a)?.metas[i].pct ?? null,
    ok: (_v, a) => granulometriaMilho(a)!.metas[i].ok,
    situacao: (_v, a) => (granulometriaMilho(a)!.metas[i].ok ? 'dentro da meta' : 'fora da meta'),
    faixa: [meta.min ?? 0, meta.max ?? 100],
    textoFaixa: `meta ${meta.texto}`,
    eixo: meta.min != null ? [60, 100] : [0, Math.max(10, (meta.max ?? 0) + 10)],
  })),
];

interface Ponto {
  a: AmostraMilho;
  t: number;
  v: number;
}

/** Instante local da coleta (a data vem sem fuso: 'aaaa-mm-ddThh:mm'). */
const instante = (iso: string) => Date.parse(`${iso.length === 10 ? `${iso}T12:00` : iso.slice(0, 16)}:00Z`);

/** Pontos com valor, em ordem de coleta, e a média de cada dia (ao meio-dia). */
export function pontosMilho(amostras: AmostraMilho[], valor: (a: AmostraMilho) => number | null) {
  const pontos = amostras
    .map((a) => ({ a, t: instante(a.coletadaEm), v: valor(a) }))
    .filter((p): p is Ponto => p.v != null && Number.isFinite(p.t))
    .sort((x, y) => x.t - y.t);
  const porDia = new Map<string, number[]>();
  for (const p of pontos) {
    const d = p.a.coletadaEm.slice(0, 10);
    porDia.set(d, [...(porDia.get(d) ?? []), p.v]);
  }
  const medias = [...porDia].map(([dia, v]) => ({ dia, t: instante(dia), v: v.reduce((s, x) => s + x, 0) / v.length, n: v.length }));
  return { pontos, medias };
}

/**
 * Evolução do milho reidratado: MS ou uma meta de granulometria (botões acima). Cada amostra é um ponto
 * (verde dentro da meta, vermelho fora) e a linha liga a média de cada dia; a faixa verde ao fundo é a meta.
 */
export default function GraficoMSMilho({ amostras }: { amostras: AmostraMilho[] }) {
  const figRef = useRef<HTMLElement>(null);
  const [larg, setLarg] = useState(220);
  const [ativo, setAtivo] = useState<Ponto | null>(null);
  const [chave, setChave] = useState('ms');
  useEffect(() => {
    const el = figRef.current;
    if (!el) return;
    const medir = () => setLarg(Math.max(150, el.clientWidth / PX_POR_UNIDADE));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const med = MEDIDAS.find((m) => m.chave === chave) ?? MEDIDAS[0];
  const { pontos, medias } = pontosMilho(amostras, med.valor);
  if (pontosMilho(amostras, msMilho).pontos.length < 2 && pontos.length < 2) return null;

  // Tempo: dias inteiros, do primeiro ao último
  const primeiro = pontos[0]?.a.coletadaEm.slice(0, 10) ?? '';
  const ultimoDia = pontos[pontos.length - 1]?.a.coletadaEm.slice(0, 10) ?? '';
  const t0 = instante(primeiro) - 13 * HORA;
  const t1 = instante(ultimoDia) + 13 * HORA;
  const vals = pontos.map((p) => p.v);
  const y0 = Math.max(0, Math.min(med.eixo[0], Math.floor(Math.min(...vals, med.eixo[0]) / 10) * 10));
  const y1 = Math.min(100, Math.max(med.eixo[1], Math.ceil(Math.max(...vals, med.eixo[1]) / 10) * 10));
  const x = (t: number) => M.esq + ((t - t0) / (t1 - t0)) * (larg - M.esq - M.dir);
  const y = (v: number) => M.topo + ((y1 - v) / (y1 - y0)) * (A - M.topo - M.base);
  const yBase = A - M.base;

  const passoY = y1 - y0 > 50 ? 20 : y1 - y0 > 25 ? 10 : 5;
  const yTicks: number[] = [];
  for (let v = y0; v <= y1; v += passoY) yTicks.push(v);
  // Datas no eixo: todos os dias se couberem; senão, salteadas
  const dias = medias.map((m) => m.dia);
  const passo = Math.max(1, Math.ceil(dias.length / Math.max(1, Math.floor((larg - M.esq - M.dir) / 22))));
  const diasEixo = dias.filter((_, i) => i % passo === 0 || i === dias.length - 1);

  const caminho = medias.map((m, i) => `${i ? 'L' : 'M'}${x(m.t).toFixed(1)},${y(m.v).toFixed(1)}`).join(' ');
  const ultima = medias[medias.length - 1];
  const yFaixa = [y(Math.min(med.faixa[1], y1)), y(Math.max(med.faixa[0], y0))];

  function aoMover(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const xl = ((e.clientX - r.left) / r.width) * larg;
    const yl = ((e.clientY - r.top) / r.height) * A;
    let melhor: Ponto | null = null;
    let dist = Infinity;
    for (const p of pontos) {
      const d = Math.hypot(x(p.t) - xl, (y(p.v) - yl) * 0.5);
      if (d < dist) {
        dist = d;
        melhor = p;
      }
    }
    setAtivo(dist <= 12 ? melhor : null);
  }

  const descricao = medias.map((m) => `${fmtData(m.dia)} média ${fmt(m.v)}% (${m.n})`).join(', ');

  return (
    <figure ref={figRef} className="grafico-ms grafico-ms-milho">
      <figcaption>
        <div className="grafico-milho-botoes" role="group" aria-label="O que mostrar no gráfico">
          {MEDIDAS.map((m) => (
            <button key={m.chave} type="button" className={m.chave === med.chave ? 'sel' : ''} aria-pressed={m.chave === med.chave} onClick={() => { setChave(m.chave); setAtivo(null); }}>
              {m.botao}
            </button>
          ))}
        </div>
        <span className="mudo">
          <small>
            <strong>{med.titulo}</strong> ({med.textoFaixa}, faixa verde) · ● cada amostra (<span className="penn-ok">verde</span> na meta, <span className="penn-fora">vermelho</span> fora) · linha = média do dia
          </small>
        </span>
      </figcaption>
      {pontos.length === 0 ? (
        <p className="vazio">Nenhuma amostra com essa medida ainda.</p>
      ) : (
        <div className="grafico-ms-area">
          <svg
            viewBox={`0 0 ${larg} ${A}`}
            role="img"
            aria-label={`Evolução de ${med.titulo} do milho reidratado: ${descricao}`}
            onPointerMove={aoMover}
            onPointerDown={aoMover}
            onPointerLeave={() => setAtivo(null)}
          >
            <rect className="faixa-ideal" x={M.esq} y={yFaixa[0]} width={larg - M.esq - M.dir} height={Math.max(1.2, yFaixa[1] - yFaixa[0])} />
            {yTicks.map((v) => (
              <g key={v}>
                <line className="grade" x1={M.esq} x2={larg - M.dir} y1={y(v)} y2={y(v)} />
                <text className="eixo" x={M.esq - 3} y={y(v) + 2} textAnchor="end">{v}</text>
              </g>
            ))}
            {diasEixo.map((d) => (
              <text key={d} className="eixo" x={x(instante(d))} y={A - 5} textAnchor="middle">{fmtData(d).slice(0, 5)}</text>
            ))}
            <path className="linha linha-media" d={caminho} />
            {ativo && <line className="cursor" x1={x(ativo.t)} x2={x(ativo.t)} y1={M.topo} y2={yBase} />}
            {pontos.map((p) => (
              <circle key={p.a.id} className={`ponto ${med.ok(p.v, p.a) ? 'ok' : 'fora'}${ativo === p ? ' ativo' : ''}`} cx={x(p.t)} cy={y(p.v)} r={ativo === p ? 3.4 : 2.6} />
            ))}
            {!ativo && ultima && (
              // média do último dia, depois do último ponto
              <text className="valor" x={Math.max(...pontos.filter((p) => p.a.coletadaEm.startsWith(ultima.dia)).map((p) => x(p.t))) + 4} y={y(ultima.v) + 2.2} textAnchor="start">
                {fmt(ultima.v)}%
              </text>
            )}
          </svg>
          {ativo && (
            <div
              className={`grafico-ms-dica ${x(ativo.t) < larg * 0.3 ? 'esq' : x(ativo.t) > larg * 0.7 ? 'dir' : ''}`}
              style={{ left: `${(x(ativo.t) / larg) * 100}%`, top: `${(y(ativo.v) / A) * 100}%` }}
            >
              <strong>{fmt(ativo.v)}% {med.botao}</strong> · {med.situacao(ativo.v, ativo.a)}
              <br />
              {ativo.a.codigo ?? ativo.a.silo} · {fmtSaida(ativo.a.coletadaEm)}
              <br />
              <span className="mudo">média do dia {fmt(medias.find((m) => m.dia === ativo.a.coletadaEm.slice(0, 10))?.v ?? null)}%</span>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
