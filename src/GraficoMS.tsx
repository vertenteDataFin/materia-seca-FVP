import { Fragment, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import type { Parametros } from './calc';
import { diaDe, faixaDias, faixaMS, type PontoMS, type SerieMS } from './evolucaoMS';
import { Icone } from './Icone';
import { nomeComSigla } from './MapaTalhoes';
import { fmt, fmtData } from './util';

const L = 150; // largura lógica do desenho (viewBox); a largura real vem do CSS
const A = 96; // altura lógica (no gráfico ampliado, acompanha o formato da tela)
const M = { topo: 8, dir: 10, base: 18, esq: 26 };

interface Escalas {
  x: (dia: number) => number;
  y: (ms: number) => number;
  dias: [number, number];
  ms: [number, number];
}

function escalas(dias: [number, number], ms: [number, number], larg = L, alt = A): Escalas {
  const x = (d: number) => M.esq + ((d - dias[0]) / (dias[1] - dias[0])) * (larg - M.esq - M.dir);
  const y = (v: number) => M.topo + ((ms[1] - v) / (ms[1] - ms[0])) * (alt - M.topo - M.base);
  return { x, y, dias, ms };
}

/** Datas para marcar no eixo do tempo: primeira, última e, se couber, as do meio. */
function marcasTempo(dias: [number, number]): number[] {
  const [a, b] = dias;
  const n = b - a;
  if (n <= 0) return [a];
  const passo = n <= 14 ? Math.max(1, Math.ceil(n / 3)) : n <= 60 ? 7 : n <= 180 ? 30 : 90;
  const marcas: number[] = [];
  for (let d = a; d <= b; d += passo) marcas.push(d);
  if (marcas[marcas.length - 1] !== b) marcas.push(b);
  return marcas;
}

function dataDoDia(dia: number): string {
  return new Date(dia * 86400000).toISOString().slice(0, 10);
}

function dataCurta(iso: string): string {
  return fmtData(iso).slice(0, 5); // dd/mm
}

/**
 * Tamanho lógico do desenho ampliado: ocupa a tela (descontado o título) com cerca de 2,6 px por unidade,
 * para letras e pontos ficarem do mesmo tamanho no celular e no computador.
 */
function tamanhoTela(): { larg: number; alt: number } {
  const w = Math.max(240, window.innerWidth - 32);
  const h = Math.max(200, window.innerHeight - 90);
  const larg = Math.max(L, w / 2.6);
  return { larg, alt: Math.max(A * 0.8, (h * larg) / w) };
}

/** Pixels por unidade lógica no gráfico em linha: letras e pontos do mesmo tamanho em qualquer largura. */
const PX_POR_UNIDADE = 2.2;

/** Um painel: a MS média de cada coleta de um talhão ao longo do tempo, com a faixa ideal ao fundo. */
function PainelMS({ serie, faixa, p }: { serie: SerieMS; faixa: { dias: [number, number]; ms: [number, number] }; p: Parametros }) {
  const navigate = useNavigate();
  const [ativo, setAtivo] = useState<PontoMS | null>(null);
  const [expandido, setExpandido] = useState(false);
  const [tela, setTela] = useState({ larg: L, alt: A });
  // Um gráfico por linha: a largura lógica acompanha a largura do cartão; a altura fica fixa.
  const figRef = useRef<HTMLElement>(null);
  const [largLinha, setLargLinha] = useState(L);
  useEffect(() => {
    const el = figRef.current;
    if (!el || expandido) return;
    const medir = () => setLargLinha(Math.max(L, el.clientWidth / PX_POR_UNIDADE));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expandido]);

  // Ampliado: acompanha o tamanho da tela, fecha com Esc e trava a rolagem da página por trás.
  useEffect(() => {
    if (!expandido) return;
    const medir = () => setTela(tamanhoTela());
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandido(false);
    };
    medir();
    window.addEventListener('resize', medir);
    window.addEventListener('keydown', tecla);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('resize', medir);
      window.removeEventListener('keydown', tecla);
      document.body.style.overflow = overflow;
    };
  }, [expandido]);

  const { larg, alt } = expandido ? tela : { larg: largLinha, alt: A };
  const esc = escalas(faixa.dias, faixa.ms, larg, alt);
  const pontos = serie.pontos;
  const medidos = pontos.filter((pt): pt is PontoMS & { msPct: number } => pt.msPct != null);
  const caminho = medidos.map((pt, i) => `${i ? 'L' : 'M'}${esc.x(diaDe(pt.data)).toFixed(1)},${esc.y(pt.msPct).toFixed(1)}`).join(' ');
  const ultimo = medidos[medidos.length - 1];
  const yBase = alt - M.base;
  const yDe = (pt: PontoMS) => (pt.msPct == null ? yBase : esc.y(pt.msPct));
  const yTicks: number[] = [];
  for (let v = esc.ms[0]; v <= esc.ms[1]; v += 10) yTicks.push(v);

  /** Ponto (coleta) mais perto do cursor/dedo na horizontal; null se longe de todos. */
  function pontoPerto(e: PointerEvent<SVGSVGElement> | MouseEvent<SVGSVGElement>): PontoMS | null {
    const r = e.currentTarget.getBoundingClientRect();
    const xl = ((e.clientX - r.left) / r.width) * larg;
    let melhor: PontoMS | null = null;
    let dist = Infinity;
    for (const pt of pontos) {
      const d = Math.abs(esc.x(diaDe(pt.data)) - xl);
      if (d < dist) {
        dist = d;
        melhor = pt;
      }
    }
    return dist <= 14 ? melhor : null;
  }

  function aoMover(e: PointerEvent<SVGSVGElement>) {
    setAtivo(pontoPerto(e));
  }

  // Pequeno: o toque amplia o gráfico. Ampliado: o toque no ponto abre a coleta com os resultados.
  function aoClicar(e: MouseEvent<SVGSVGElement>) {
    if (!expandido) {
      setAtivo(null);
      setExpandido(true);
      return;
    }
    const pt = pontoPerto(e);
    if (pt) navigate(pt.link);
  }

  const xInicio = serie.inicioColheita ? esc.x(diaDe(serie.inicioColheita)) : 0;
  const yFaixaTopo = esc.y(p.msMax);
  const yFaixaBase = esc.y(p.msMin);
  const xUltimo = ultimo ? esc.x(diaDe(ultimo.data)) : 0;
  const rotuloADireita = xUltimo < larg - M.dir - 22;
  const descricao = pontos.map((pt) => `${fmtData(pt.data)} ${pt.msPct == null ? 'a aferir' : `${fmt(pt.msPct)}%`}`).join(', ');

  const figura = (
    <figure ref={expandido ? undefined : figRef} className={`grafico-ms${expandido ? ' grafico-ms-tela' : ''}`}>
      <figcaption>
        <Link to={`/talhoes?talhao=${serie.talhao.id}`}><strong>{nomeComSigla(serie.talhao.nome, serie.talhao.fazenda)}</strong></Link>
        <span className="mudo"> {serie.talhao.capim}</span>
        {expandido && (
          <button type="button" className="icone-acao grafico-ms-fechar" onClick={() => setExpandido(false)} aria-label="Fechar o gráfico ampliado" title="Fechar (Esc)">
            <Icone nome="fechar" />
          </button>
        )}
      </figcaption>
      <div className="grafico-ms-area">
        <svg
          viewBox={`0 0 ${larg} ${alt}`}
          role="img"
          aria-label={`Evolução da MS de ${nomeComSigla(serie.talhao.nome, serie.talhao.fazenda)}: ${descricao}`}
          onPointerMove={aoMover}
          onPointerDown={aoMover}
          onPointerLeave={() => setAtivo(null)}
          onClick={aoClicar}
          style={{ cursor: !expandido ? 'zoom-in' : ativo ? 'pointer' : 'default' }}
        >
          <rect className="faixa-ideal" x={M.esq} y={yFaixaTopo} width={larg - M.esq - M.dir} height={Math.max(0, yFaixaBase - yFaixaTopo)} />
          {yTicks.map((v) => (
            <g key={v}>
              <line className="grade" x1={M.esq} x2={larg - M.dir} y1={esc.y(v)} y2={esc.y(v)} />
              <text className="eixo" x={M.esq - 3} y={esc.y(v) + 2.5} textAnchor="end">{v}</text>
            </g>
          ))}
          {marcasTempo(esc.dias).map((d) => (
            <text key={d} className="eixo" x={esc.x(d)} y={alt - 5} textAnchor={d === esc.dias[0] ? 'start' : d === esc.dias[1] ? 'end' : 'middle'}>
              {dataCurta(dataDoDia(d))}
            </text>
          ))}
          {serie.inicioColheita && (
            <g className="inicio-colheita">
              <line x1={xInicio} x2={xInicio} y1={M.topo} y2={yBase} />
              <text x={xInicio > larg - M.dir - 30 ? xInicio - 1.5 : xInicio + 1.5} y={M.topo + 4} textAnchor={xInicio > larg - M.dir - 30 ? 'end' : 'start'}>
                colheita
              </text>
            </g>
          )}
          {serie.fimColheita && serie.fimColheita !== serie.inicioColheita && (
            <g className="inicio-colheita">
              <line x1={esc.x(diaDe(serie.fimColheita))} x2={esc.x(diaDe(serie.fimColheita))} y1={M.topo} y2={yBase} />
              <text x={esc.x(diaDe(serie.fimColheita)) - 1.5} y={M.topo + 4} textAnchor="end">fim</text>
            </g>
          )}
          {caminho && <path className="linha" d={caminho} />}
          {ativo && <line className="cursor" x1={esc.x(diaDe(ativo.data))} x2={esc.x(diaDe(ativo.data))} y1={M.topo} y2={yBase} />}
          {pontos.map((pt) => {
            const r = ativo?.coletaId === pt.coletaId ? 4.5 : 3.5;
            const cls = `ponto${pt.msPct == null ? ' pendente' : ''}${ativo?.coletaId === pt.coletaId ? ' ativo' : ''}`;
            const cx = esc.x(diaDe(pt.data));
            const cy = yDe(pt);
            // amostra de caminhão (colheita): quadrado; coleta de campo: redondo
            return pt.origem === 'colheita' ? (
              <rect key={pt.coletaId} className={cls} x={cx - r * 0.9} y={cy - r * 0.9} width={r * 1.8} height={r * 1.8} />
            ) : (
              <circle key={pt.coletaId} className={cls} cx={cx} cy={cy} r={r} />
            );
          })}
          {!ativo && ultimo && (
            // rótulo do último valor: à direita do ponto; se não couber, acima dele
            <text
              className="valor"
              x={rotuloADireita ? xUltimo + 6 : xUltimo + 3}
              y={rotuloADireita ? esc.y(ultimo.msPct) + 2.5 : esc.y(ultimo.msPct) - 6.5}
              textAnchor={rotuloADireita ? 'start' : 'end'}
            >
              {fmt(ultimo.msPct)}%
            </text>
          )}
        </svg>
        {ativo && (
          <div
            className={`grafico-ms-dica ${esc.x(diaDe(ativo.data)) < larg * 0.3 ? 'esq' : esc.x(diaDe(ativo.data)) > larg * 0.7 ? 'dir' : ''}`}
            style={{ left: `${(esc.x(diaDe(ativo.data)) / larg) * 100}%`, top: `${(yDe(ativo) / alt) * 100}%` }}
          >
            <strong>{ativo.msPct == null ? 'MS a aferir' : `${fmt(ativo.msPct)}% MS`}{ativo.origem === 'colheita' ? ' · colheita' : ''}</strong>
            <br />
            <Link to={ativo.link}>{fmtData(ativo.data)}</Link> · {ativo.msPct == null ? ativo.nPontos : ativo.nPontosMS} {ativo.origem === 'colheita' ? 'caminhão(ões)' : 'amostra(s)'}
          </div>
        )}
      </div>
    </figure>
  );

  // Ampliado: o gráfico vai para uma camada de tela cheia; no lugar dele fica um espaço vazio do mesmo tamanho.
  return expandido ? (
    <>
      <figure className="grafico-ms grafico-ms-reserva" aria-hidden="true" style={{ height: A * PX_POR_UNIDADE + 24 }} />
      {createPortal(
        <div className="grafico-ms-fundo" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setExpandido(false)}>
          {figura}
        </div>,
        document.body,
      )}
    </>
  ) : (
    figura
  );
}

/** Largura do elemento (px), acompanhando o redimensionamento. */
function useLargura<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Pontos de máximo (rótulo acima) e mínimo (rótulo abaixo) da série; um ponto só leva o rótulo acima. */
function extremos(pts: PontoMS[]): { pt: PontoMS; acima: boolean }[] {
  if (!pts.length) return [];
  const max = pts.reduce((a, b) => (b.msPct! > a.msPct! ? b : a));
  const min = pts.reduce((a, b) => (b.msPct! < a.msPct! ? b : a));
  return max.msPct === min.msPct ? [{ pt: max, acima: true }] : [{ pt: max, acima: true }, { pt: min, acima: false }];
}

const ALT_LINHA = 46;
/** Espaço acima e abaixo da linha para os rótulos dos extremos. */
const ROTULO = 13;

/**
 * Uma linha por talhão com a evolução da MS, todas na mesma escala de datas: pontos pequenos (da largura da
 * linha), vermelhos fora da faixa ideal; faixa ideal ao fundo e o período da colheita em amarelo. Tocar no
 * talhão abre o gráfico dele; tocar num ponto mostra a data e a MS, com o link para a coleta.
 */
function LinhasMS({ series, faixa, p, abertos, alternar }: {
  series: SerieMS[];
  faixa: { dias: [number, number]; ms: [number, number] };
  p: Parametros;
  abertos: Set<string>;
  alternar: (id: string) => void;
}) {
  const [eixoRef, larg] = useLargura<HTMLDivElement>();
  const [sel, setSel] = useState<{ talhao: string; pt: PontoMS } | null>(null);
  // ordenar pela última MS: sem ordem (nome) → maior primeiro → menor primeiro
  const [ordem, setOrdem] = useState<'' | 'desc' | 'asc'>('');
  const ultimaDe = (s: SerieMS) => [...s.pontos].reverse().find((x) => x.msPct != null)?.msPct ?? null;
  const ordenadas = !ordem
    ? series
    : [...series].sort((a, b) => {
        const va = ultimaDe(a);
        const vb = ultimaDe(b);
        if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
        return ordem === 'desc' ? vb - va : va - vb;
      });
  const valores = series.flatMap((s) => s.pontos.map((x) => x.msPct)).filter((v): v is number => v != null);
  const ms: [number, number] = [Math.min(p.msMin, ...valores) - 1, Math.max(p.msMax, ...valores) + 1];
  const [d0, d1] = faixa.dias;
  const W = Math.max(60, larg);
  const X = (d: number) => 4 + ((d - d0) / Math.max(1, d1 - d0)) * (W - 8);
  const Y = (v: number) => ALT_LINHA - ROTULO - ((Math.min(ms[1], Math.max(ms[0], v)) - ms[0]) / (ms[1] - ms[0])) * (ALT_LINHA - 2 * ROTULO);
  const fora = (v: number) => v < p.msMin || v > p.msMax;
  // datas do eixo sem se encostar (a última sempre aparece)
  const marcas = marcasTempo([d0, d1]).filter((d, i, l) => i === l.length - 1 || (X(l[l.length - 1]) - X(d) >= 46 && (i === 0 || X(d) - X(l[0]) >= 46)));
  return (
    <div className="linhas-ms">
      <div className="linha-ms cabecalho-linhas-ms">
        <span />
        <div className="eixo-ms" ref={eixoRef}>
          {larg > 0 && marcas.map((d) => <span key={d} style={{ left: X(d) }}>{dataCurta(dataDoDia(d))}</span>)}
        </div>
        <button type="button" className="link ultima-ms ordenar-ms" title="Ordenar pela última MS" onClick={() => setOrdem(ordem === '' ? 'desc' : ordem === 'desc' ? 'asc' : '')}>
          última {ordem === 'desc' ? '▼' : ordem === 'asc' ? '▲' : '⇅'}
        </button>
      </div>
      {ordenadas.map((s) => {
        const pts = s.pontos;
        const comMS = pts.filter((x) => x.msPct != null);
        const ult = comMS[comMS.length - 1]?.msPct ?? null;
        const aberto = abertos.has(s.talhao.id);
        const ini = s.inicioColheita ? X(diaDe(s.inicioColheita)) : null;
        const fim = s.fimColheita ? X(diaDe(s.fimColheita)) : null;
        return (
          <Fragment key={s.talhao.id}>
            <div className={`linha-ms${aberto ? ' aberta' : ''}`}>
              <button type="button" className="link link-talhao-ms" aria-expanded={aberto} onClick={() => alternar(s.talhao.id)} title="Ver o gráfico deste talhão">
                <span className="seta-ms" aria-hidden="true">{aberto ? '▾' : '▸'}</span> <strong>{nomeComSigla(s.talhao.nome, s.talhao.fazenda)}</strong>
              </button>
              <svg width={W} height={ALT_LINHA} className="spark-ms" role="img" aria-label={`MS de ${s.talhao.nome} ao longo do tempo`}>
                {ini != null && <rect x={ini} y={1} width={(fim ?? W - 2) - ini} height={ALT_LINHA - 2} fill="#fff4d6" />}
                <rect x={0} y={Y(p.msMax)} width={W} height={Y(p.msMin) - Y(p.msMax)} fill="#e6f2dc" opacity={0.75} />
                {ini != null && <line x1={ini} x2={ini} y1={1} y2={ALT_LINHA - 1} stroke="#d98b2b" strokeDasharray="3 2" />}
                {fim != null && <line x1={fim} x2={fim} y1={1} y2={ALT_LINHA - 1} stroke="#d98b2b" strokeDasharray="3 2" />}
                {comMS.slice(1).map((b, i) => {
                  const a = comMS[i];
                  return <line key={b.coletaId} x1={X(diaDe(a.data))} y1={Y(a.msPct!)} x2={X(diaDe(b.data))} y2={Y(b.msPct!)} stroke="#4f8a5b" strokeWidth={2} strokeLinecap="round" />;
                })}
                {extremos(comMS).map(({ pt, acima }) => {
                  const x = Math.min(W - 12, Math.max(12, X(diaDe(pt.data))));
                  const y = Y(pt.msPct!) + (acima ? -5 : 11);
                  return (
                    <text key={`r${pt.coletaId}`} x={x} y={y} className="rotulo-spark" textAnchor="middle" fill={fora(pt.msPct!) ? '#c0392b' : '#2f6b3a'}>
                      {fmt(pt.msPct!)}
                    </text>
                  );
                })}
                {pts.map((pt) => {
                  const x = X(diaDe(pt.data));
                  const escolhido = sel?.pt.coletaId === pt.coletaId;
                  const cor = pt.msPct == null ? '#9aa39a' : fora(pt.msPct) ? '#c0392b' : '#2f6b3a';
                  const y = pt.msPct == null ? ALT_LINHA - 3 : Y(pt.msPct);
                  const r = escolhido ? 3.6 : 2.4;
                  const titulo = `${fmtData(pt.data)} · ${pt.msPct == null ? 'a aferir' : `${fmt(pt.msPct)}%`} · ${pt.origem === 'colheita' ? 'caminhões' : 'campo'}`;
                  return (
                    <g key={pt.coletaId} className="ponto-spark" onClick={() => setSel(escolhido ? null : { talhao: s.talhao.id, pt })}>
                      <title>{titulo}</title>
                      <circle cx={x} cy={y} r={9} fill="transparent" />
                      {pt.msPct == null ? (
                        <circle cx={x} cy={y} r={r} fill="#fff" stroke={cor} strokeWidth={1.2} />
                      ) : pt.origem === 'colheita' ? (
                        <rect x={x - r} y={y - r} width={2 * r} height={2 * r} fill={cor} />
                      ) : (
                        <circle cx={x} cy={y} r={r} fill={cor} />
                      )}
                    </g>
                  );
                })}
              </svg>
              <span className={`ultima-ms${ult != null && fora(ult) ? ' fora' : ''}`}>{ult == null ? '—' : `${fmt(ult)}%`}</span>
            </div>
            {sel?.talhao === s.talhao.id && (
              <p className="ponto-sel-ms">
                {fmtData(sel.pt.data)} · <strong className={sel.pt.msPct != null && fora(sel.pt.msPct) ? 'fora' : ''}>{sel.pt.msPct == null ? 'MS a aferir' : `MS ${fmt(sel.pt.msPct)}%`}</strong> ·{' '}
                {sel.pt.origem === 'colheita' ? 'amostras de caminhão (média do dia)' : 'amostragem de campo'} · <Link to={sel.pt.link}>abrir</Link>{' '}
                <button type="button" className="link" onClick={() => setSel(null)}>fechar</button>
              </p>
            )}
            {aberto && (
              <div className="grafico-linha-ms">
                <PainelMS serie={s} faixa={faixa} p={p} />
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

/** Tabela de MS por talhão e data (padrão); tocar no talhão abre o gráfico dele logo abaixo. Alterna para todos os gráficos. */
export default function GraficoMS({ series, parametros }: { series: SerieMS[]; parametros: Parametros }) {
  // celular: começa nas linhas (uma por talhão, com o minigráfico), mais compactas; computador: na tabela
  const [tabela, setTabela] = useState(() => !window.matchMedia('(max-width: 700px)').matches);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const alternar = (id: string) =>
    setAbertos((a) => {
      const n = new Set(a);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  if (!series.length) return <p className="vazio">Nenhuma coleta ainda.</p>;
  const faixa = { dias: faixaDias(series), ms: faixaMS(series, parametros.msMin, parametros.msMax) };
  // Colunas: os dias com coleta e os dias de início e fim da colheita de cada talhão
  const datas = [
    ...new Set(series.flatMap((s) => [...s.pontos.map((pt) => pt.data), ...(s.inicioColheita ? [s.inicioColheita] : []), ...(s.fimColheita ? [s.fimColheita] : [])])),
  ].sort();

  return (
    <>
      <p className="dica">
        MS média de cada coleta, por talhão, ao longo do tempo: ● amostragem de campo, ■ amostras de caminhão na colheita (média do dia); <span className="fora-ms">vermelho</span> = fora da faixa de ensilar ({fmt(parametros.msMin, 0)}–{fmt(parametros.msMax, 0)}%, a faixa verde clara). O período da colheita fica destacado em amarelo, entre os tracejados de início e fim.
        Ponto vazio na base = coleta ainda sem MS (a aferir no laboratório). Toque no nome do talhão para ver o gráfico dele{tabela ? '' : '; toque num ponto para ver a data e a MS'}.{' '}
        <button type="button" className="link" onClick={() => setTabela(!tabela)}>{tabela ? 'ver em linhas' : 'ver tabela'}</button>
      </p>
      {tabela ? (
        <div className="rolagem">
          <table className="tabela-cartoes tabela-simples tabela-ms">
            <thead>
              <tr>
                <th>Talhão</th>
                {datas.map((d) => <th key={d} className="n">{dataCurta(d)}</th>)}
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <Fragment key={s.talhao.id}>
                <tr className={abertos.has(s.talhao.id) ? 'linha-sel' : ''}>
                  <td className="largo-cel">
                    <button type="button" className="link link-talhao-ms" aria-expanded={abertos.has(s.talhao.id)} onClick={() => alternar(s.talhao.id)} title="Ver o gráfico deste talhão">
                      <span className="seta-ms" aria-hidden="true">{abertos.has(s.talhao.id) ? '▾' : '▸'}</span> <strong>{nomeComSigla(s.talhao.nome, s.talhao.fazenda)}</strong>
                    </button>
                  </td>
                  {datas.map((d) => {
                    const pt = s.pontos.find((x) => x.data === d);
                    // No celular (cartões) ficam só as 3 últimas amostras do talhão
                    const recente = [...new Set(s.pontos.map((x) => x.data))].slice(-3).includes(d);
                    const inicio = d === s.inicioColheita;
                    const fim = d === s.fimColheita;
                    // período da colheita do talhão: do início ao fim (sem fim, até a última coluna)
                    const colhendo = !!s.inicioColheita && d >= s.inicioColheita && (!s.fimColheita || d <= s.fimColheita);
                    const cls = ['n', recente ? '' : 'oculta-cel', colhendo ? 'em-colheita' : '', inicio ? 'marco-inicio' : '', fim ? 'marco-fim' : ''].filter(Boolean).join(' ');
                    return (
                      <td key={d} className={cls} data-rotulo={dataCurta(d)}>
                        {!pt ? '—' : <Link to={pt.link}>{pt.msPct == null ? 'a aferir' : `${fmt(pt.msPct)}%`}</Link>}
                        {(inicio || fim) && (
                          <span className="marco-colheita" title={inicio && fim ? 'Início e fim da colheita' : inicio ? 'Início da colheita' : 'Fim da colheita'}>
                            {inicio && fim ? 'início e fim' : inicio ? 'início colheita' : 'fim colheita'}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
                {abertos.has(s.talhao.id) && (
                  <tr className="linha-detalhe linha-grafico-ms">
                    <td colSpan={datas.length + 1}>
                      <PainelMS serie={s} faixa={faixa} p={parametros} />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <LinhasMS series={series} faixa={faixa} p={parametros} abertos={abertos} alternar={alternar} />
      )}
    </>
  );
}
