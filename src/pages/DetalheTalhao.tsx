import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { amostrasPorColeta, atualizarTalhao, useDados } from '../dados';
import { compararColetasDesc, type Talhao } from '../tipos';
import { areaAnelM2 } from '../kml';
import { capimFoto, mesmoCapim } from '../capinsFoto';
import { resumoColeta, statusMS } from '../calc';
import { CampoNumero, SeloMS } from '../components';
import { fmt, fmtData } from '../util';
import { useParametros } from '../parametros';
import { usePermissoes } from '../permissoes';
import { Icone } from '../Icone';
import { TabelaAmostrasCaminhao, TabelaCargas, TabelaMSPorDia, TabelaPorCaminhao, useColheitaTalhao } from './ColheitaTalhao';
import { motivoSemAmostragem, textoProgresso } from '../colheita';
import { FAIXAS_IDEAIS_PENN, PENEIRAS } from '../amostragemColheita';
import { PercentuaisPenn } from '../PennState';
import { origemPosicao } from '../geo';
import MapaTalhoes, { type Marcador } from '../MapaTalhoes';

/** Uma cor por coleta no mapa dos pontos (da mais recente para a mais antiga). */
const CORES_COLETA = ['#ff7a00', '#1a73e8', '#d81b60', '#8e24aa', '#00897b', '#fdd835', '#6d4c41', '#3949ab', '#c0ca33', '#00acc1'];

function Fonte({ rotulo, valor, confere }: { rotulo: string; valor: string; confere?: boolean | null }) {
  return (
    <tr>
      <th>{rotulo}</th>
      <td>
        {valor || <span className="mudo">—</span>}
        {confere === false && <span className="selo selo-alto" style={{ marginLeft: '0.5rem' }}>diverge</span>}
        {confere === true && <span className="selo selo-ideal" style={{ marginLeft: '0.5rem' }}>confere</span>}
      </td>
    </tr>
  );
}

/**
 * Detalhe do talhão: resumo em linhas (área, capim, amostragem de campo, estimativa e colheita), cada uma abre o detalhe:
 * fontes de capim e área (KML × foto), coletas e mapa dos pontos, amostras de caminhão, cargas e MS por dia. Menu "⋯" com as ações.
 */
export default function DetalheTalhao({ talhao: t, aoFechar, aoEditar, embutido = false }: { talhao: Talhao; aoFechar: () => void; aoEditar: (t: Talhao) => void; embutido?: boolean }) {
  const parametros = useParametros();
  const dados = useDados();
  const navigate = useNavigate();
  const { podeEditarTalhoes, podeRegistrar } = usePermissoes();
  const [menuAberto, setMenuAberto] = useState(false);
  // linhas do resumo abertas (detalhe à vista)
  const [abertas, setAbertas] = useState<Set<string>>(new Set());
  const colheitaInfo = useColheitaTalhao(t);
  const menuRef = useRef<HTMLDivElement>(null);

  // Fecha o menu ao tocar fora ou apertar Esc
  useEffect(() => {
    if (!menuAberto) return;
    const fora = (e: MouseEvent | TouchEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuAberto(false); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuAberto(false); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('touchstart', fora);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('touchstart', fora);
      document.removeEventListener('keydown', tecla);
    };
  }, [menuAberto]);

  const coletas = useMemo(() => {
    if (!dados) return [];
    const porColeta = amostrasPorColeta(dados.amostras);
    return dados.coletas
      .filter((c) => c.talhaoId === t.id)
      .sort(compararColetasDesc)
      .map((c) => ({ c, r: resumoColeta(c, porColeta.get(c.id) ?? []) }));
  }, [dados, t.id]);

  // Coletas que podem servir de estimativa (têm produção); a escolhida à mão, se ainda existir
  const comProducao = coletas.filter(({ r }) => r.tMVha != null && r.tMVha > 0);
  const escolhida = !!t.coletaReferenciaId && comProducao.some(({ c }) => c.id === t.coletaReferenciaId);

  // Todos os pontos com posição, de todas as coletas do talhão; cada coleta com uma cor
  const mapaPontos = useMemo(() => {
    if (!dados) return { marcadores: [] as Marcador[], coletasDe: [] as string[], legenda: [] as { id: string; data: string; cor: string; n: number }[] };
    const porColeta = amostrasPorColeta(dados.amostras);
    const marcadores: Marcador[] = [];
    const coletasDe: string[] = [];
    const legenda: { id: string; data: string; cor: string; n: number }[] = [];
    coletas.forEach(({ c }) => {
      const pts = (porColeta.get(c.id) ?? []).filter((a) => a.lat != null && a.lng != null).sort((a, b) => a.ponto - b.ponto);
      if (!pts.length) return;
      const cor = CORES_COLETA[legenda.length % CORES_COLETA.length];
      legenda.push({ id: c.id, data: c.data, cor, n: pts.length });
      for (const a of pts) {
        marcadores.push({ lat: a.lat!, lng: a.lng!, rotulo: `${fmtData(c.data).slice(0, 5)} P${a.ponto}`, cor, origem: origemPosicao(a) ?? undefined });
        coletasDe.push(c.id);
      }
    });
    return { marcadores, coletasDe, legenda };
  }, [dados, coletas]);

  const areaPoligono = useMemo(
    () => (t.geometria?.length ? t.geometria.reduce((s, anel) => s + areaAnelM2(anel), 0) / 10000 : null),
    [t.geometria],
  );
  const foto = capimFoto(t.nome);
  const kmlVsFoto = t.capimKml && foto ? mesmoCapim(t.capimKml, foto) : null;
  const difArea = t.areaKmlHa && areaPoligono ? (areaPoligono / t.areaKmlHa - 1) * 100 : null;

  const usarCapim = (c: string) => atualizarTalhao(t.id, { capim: c });
  const usarArea = (a: number) => atualizarTalhao(t.id, { areaHa: Math.round(a * 100) / 100 });
  const acao = (f: () => void) => () => { setMenuAberto(false); f(); };

  const podeNovaColeta = podeRegistrar && !(dados && motivoSemAmostragem(t, dados.cargas));
  const menu = (podeNovaColeta || podeEditarTalhoes) && (
        <div className="menu-acoes" ref={menuRef}>
          <button type="button" className="icone-acao" aria-haspopup="menu" aria-expanded={menuAberto} aria-label="Mais ações" title="Mais ações" onClick={() => setMenuAberto((v) => !v)}>
            <Icone nome="mais" />
          </button>
          {menuAberto && (
            <div className="menu-lista" role="menu">
              {/* talhão em colheita ou com colheita finalizada não recebe mais amostragem de campo */}
              {podeNovaColeta && (
                <button type="button" role="menuitem" onClick={acao(() => navigate(`/coletas/nova?talhao=${t.id}`))}><Icone nome="adicionar" /> Nova coleta</button>
              )}
              {podeEditarTalhoes && <button type="button" role="menuitem" onClick={acao(() => aoEditar(t))}><Icone nome="editar" /> Editar talhão</button>}

            </div>
          )}
        </div>
  );

  const linhaAberta = (id: string) => abertas.has(id);
  const alternar = (id: string) => setAbertas((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const nPontos = dados ? coletas.reduce((s, { c }) => s + dados.amostras.filter((a) => a.coletaId === c.id).length, 0) : 0;
  const col = colheitaInfo;
  const a = col?.andamento ?? null;
  const ha = (v: number) => fmt(v, Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2);

  // capim e área: as fontes (KML × foto × em uso), que abrem nas linhas do resumo
  const fontesCapim = (
    <>
      <table className="tabela-fontes">
        <tbody>
          <Fonte rotulo="KML (atividade)" valor={t.capimKml ?? ''} />
          <Fonte rotulo="Mapa (foto)" valor={foto ?? ''} confere={kmlVsFoto} />
          <tr>
            <th>Em uso</th>
            <td>
              <strong>{t.capim || '—'}</strong>
              {podeEditarTalhoes && (
                <div className="acoes-fontes">
                  {t.capimKml && !mesmoCapim(t.capim, t.capimKml) && <button type="button" className="link" onClick={() => usarCapim(t.capimKml!)}>Usar do KML</button>}
                  {foto && !mesmoCapim(t.capim, foto) && <button type="button" className="link" onClick={() => usarCapim(foto)}>Usar da foto</button>}
                </div>
              )}
            </td>
          </tr>
        </tbody>
      </table>
      {kmlVsFoto === false && <p className="aviso">KML e foto discordam sobre o capim deste talhão. Confirme em campo e escolha acima.</p>}
    </>
  );
  const fontesArea = (
    <>
      <table className="tabela-fontes">
        <tbody>
          <Fonte rotulo="Informada no KML" valor={fmt(t.areaKmlHa, 2)} />
          <Fonte
            rotulo="Polígono desenhado"
            valor={areaPoligono != null ? `${fmt(areaPoligono, 2)}${difArea != null ? ` (${difArea > 0 ? '+' : ''}${fmt(difArea, 0)}%)` : ''}` : ''}
            confere={difArea == null ? null : Math.abs(difArea) <= 5}
          />
          <tr>
            <th>Em uso</th>
            <td>
              {podeEditarTalhoes ? (
                <div className="area-em-uso">
                  <CampoNumero valor={t.areaHa} ariaLabel="Área em uso" aoSalvar={(v) => v != null && v > 0 && usarArea(v)} />
                  <div className="acoes-fontes">
                    {t.areaKmlHa && Math.abs(t.areaHa - t.areaKmlHa) > 0.01 && <button type="button" className="link" onClick={() => usarArea(t.areaKmlHa!)}>Usar declarada</button>}
                    {areaPoligono != null && Math.abs(t.areaHa - areaPoligono) > 0.01 && <button type="button" className="link" onClick={() => usarArea(areaPoligono)}>Usar polígono</button>}
                  </div>
                </div>
              ) : (
                <strong>{fmt(t.areaHa, 2)}</strong>
              )}
            </td>
          </tr>
        </tbody>
      </table>
      {difArea != null && Math.abs(difArea) > 5 && <p className="aviso">O contorno desenhado difere {fmt(Math.abs(difArea), 0)}% da área declarada — confira qual é a área real.</p>}
    </>
  );

  const listaColetas = !coletas.length ? (
    <p className="vazio">Nenhuma coleta ainda.</p>
  ) : (
    <div className="rolagem">
      <table className="tabela-cartoes lista-compacta">
        <thead>
          <tr>
            <th>Data</th>
            <th className="oculta-cel">Responsável</th>
            <th className="n col-pts">Pts.</th>
            <th className="n col-mv">MN t/ha</th>
            <th className="n col-ms">% MS</th>
            <th className="n oculta-cel">MS t/ha</th>
            <th className="oculta-cel">Situação</th>
          </tr>
        </thead>
        <tbody>
          {coletas.map(({ c, r }) => (
            <tr
              key={c.id}
              className={`clicavel${r.msPct != null ? ' com-selo-ms' : ''}`}
              tabIndex={0}
              role="link"
              aria-label={`Abrir coleta de ${fmtData(c.data)}`}
              onClick={() => navigate(`/coletas/${c.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/coletas/${c.id}`); } }}
            >
              <td className="nome-talhao largo-cel">
                <strong>{fmtData(c.data)}</strong>
                {c.id === col?.ref?.coletaId && <> <span className="selo selo-ideal">referência</span></>}
                <span className="so-cel mudo"><small>{c.responsavel || 'sem responsável'}</small></span>
              </td>
              <td className="oculta-cel">{c.responsavel || '—'}</td>
              <td className="n col-pts" data-rotulo="Pts.">{r.nPontos}</td>
              <td className="n col-mv" data-rotulo="MN t/ha">{fmt(r.tMVha)}</td>
              <td className="n col-ms" data-rotulo="% MS">
                {fmt(r.msPct)}
                {r.msPct != null && <span className="so-cel selo-ms"><SeloMS status={statusMS(r.msPct, parametros)} curto /></span>}
              </td>
              <td className="n oculta-cel">{fmt(r.tMSha)}</td>
              <td className="oculta-cel"><SeloMS status={statusMS(r.msPct, parametros)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const escolhaReferencia = comProducao.length > 0 && (
    <p className="dica escolha-referencia-talhao">
      {podeEditarTalhoes && comProducao.length > 1 ? (
        <label>
          Estimativa de produção pela coleta de{' '}
          <select value={escolhida ? t.coletaReferenciaId! : ''} onChange={(e) => atualizarTalhao(t.id, { coletaReferenciaId: e.target.value || null })}>
            <option value="">automática (a mais recente: {fmtData(comProducao[0].c.data)})</option>
            {comProducao.map(({ c, r }) => (
              <option key={c.id} value={c.id}>
                {fmtData(c.data)} · {fmt(r.tMVha, 1)} t MN/ha · {r.nPontos} ponto{r.nPontos === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>Estimativa de produção pela coleta de {fmtData((comProducao.find(({ c }) => escolhida && c.id === t.coletaReferenciaId) ?? comProducao[0]).c.data)}.</>
      )}
      {escolhida && <span className="mudo"> Escolhida à mão (a mais recente ficou de fora).</span>}
    </p>
  );

  const mapa = mapaPontos.marcadores.length > 0 && (
    <div className="mapa-pontos-talhao">
      <h4>Pontos coletados ({mapaPontos.marcadores.length})</h4>
      <MapaTalhoes
        talhoes={[t]}
        marcadores={mapaPontos.marcadores}
        aoClicarMarcador={(i) => navigate(`/coletas/${mapaPontos.coletasDe[i]}`)}
        altura="min(55vh, 460px)"
        zoomMax={17}
      />
      <p className="dica legenda-pontos-talhao">
        {mapaPontos.legenda.map((l) => (
          <span key={l.id} className="legenda-coleta">
            <span className="bolinha" style={{ background: l.cor }} aria-hidden="true" /> {fmtData(l.data)} ({l.n})
          </span>
        ))}
        <span className="mudo"> · toque num ponto para abrir a coleta</span>
      </p>
    </div>
  );

  const ref = col?.ref ?? null;
  const temColheita = !!col && (!!a || col.amostras.length > 0);
  const penn = col?.penn ?? null;

  /** Uma linha do resumo: rótulo e valor; com detalhe, abre e fecha com um toque. */
  const linha = (id: string, rotulo: string, valor: ReactNode, detalhe?: ReactNode, extra?: ReactNode) => {
    const pode = !!detalhe;
    const aberta = pode && linhaAberta(id);
    return (
      <Fragment key={id}>
        <tr className={`${pode ? 'clicavel' : ''}${aberta ? ' aberta' : ''}`} onClick={pode ? () => alternar(id) : undefined} aria-expanded={pode ? aberta : undefined}
          tabIndex={pode ? 0 : undefined} onKeyDown={pode ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(id); } } : undefined}>
          <th scope="row">
            {pode && <span className="seta-resumo" aria-hidden="true">{aberta ? '▾' : '▸'}</span>} {rotulo}
          </th>
          <td className="n">{valor}{extra}</td>
        </tr>
        {aberta && (
          <tr className="detalhe-resumo">
            <td colSpan={2}>{detalhe}</td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <div className={embutido ? 'detalhe-embutido' : 'cartao detalhe'}>
      <div className="cabecalho-cartao detalhe-topo">
        {embutido ? (
          <h3 className="detalhe-titulo">Resumo do talhão</h3>
        ) : (
          <div className="detalhe-titulo">
            <h2>
              {t.nome} {t.fazenda && <small className="mudo">· Faz. {t.fazenda}</small>}
            </h2>
          </div>
        )}
        {menu}
        {!embutido && <button type="button" className="icone-acao" onClick={aoFechar} aria-label="Fechar" title="Fechar"><Icone nome="fechar" /></button>}
      </div>

      <div className="resumo-com-mapa">
      {t.geometria?.length ? (
        // contorno do talhão sobre a imagem de satélite (no computador ao lado do resumo; no celular em cima)
        <div className="mapa-contorno-talhao">
          <MapaTalhoes talhoes={[t]} altura="100%" zoomMax={17} estilo={() => ({ rotuloExtra: null })} />
        </div>
      ) : null}
      <table className="resumo-talhao-linhas">
        <tbody>
          {linha('area', 'Área do talhão', t.areaHa > 0 ? `${ha(t.areaHa)} ha` : '—', fontesArea, difArea != null && Math.abs(difArea) > 5 ? <span className="selo selo-alto">confira</span> : null)}
          {linha('capim', 'Capim', t.capim || '—', fontesCapim, kmlVsFoto === false ? <span className="selo selo-alto">KML≠foto</span> : null)}
          {linha(
            'amostras',
            'Amostras de campo',
            nPontos ? `${nPontos}` : '—',
            <>
              <p className="mudo"><small>{nPontos} ponto{nPontos === 1 ? '' : 's'} em {coletas.length} coleta{coletas.length === 1 ? '' : 's'}. Toque numa coleta para abrir.</small></p>
              {listaColetas}
              {mapa}
            </>,
          )}
          {linha(
            'mscampo',
            'MS campo',
            ref?.msPct != null ? `${fmt(ref.msPct, 0)}%` : '—',
            coletas.length ? (
              <>
                <p className="mudo"><small>MS da coleta de referência{ref ? ` (${fmtData(ref.data)})` : ''}. Todas as coletas:</small></p>
                <ul className="lista-simples">
                  {coletas.map(({ c, r }) => (
                    <li key={c.id}>{fmtData(c.data)}: <strong>{r.msPct != null ? `${fmt(r.msPct, 1)}%` : 'a aferir'}</strong> {r.msPct != null && <SeloMS status={statusMS(r.msPct, parametros)} curto />}</li>
                  ))}
                </ul>
              </>
            ) : undefined,
          )}
          {a?.finalizada && a.tMVhaReal != null && t.areaHa > 0 ? (
            // Colheita finalizada: a produtividade real (entregue ÷ área) toma o lugar da estimativa, que fica no detalhe
            linha(
              'estimativa',
              'Produtividade real',
              `${fmt(a.tMVhaReal, 0)} t/ha`,
              <>
                <p>
                  {fmt(a.tMV, 0)} t de MN entregues ÷ {ha(t.areaHa)} ha = <strong>{fmt(a.tMVhaReal, 1)} t MN/ha</strong>
                  {a.tMS != null && <> · {fmt(a.tMS, 0)} t de MS = <strong>{fmt(a.tMS / t.areaHa, 1)} t MS/ha</strong></>}
                </p>
                <h4>Estimativa de produção (amostragem de campo)</h4>
                {ref ? (
                  <>
                    <p>
                      {fmt(ref.tMVha, 1)} t MN/ha × {ha(t.areaHa)} ha = <strong>{fmt(ref.tMVha * t.areaHa, 0)} t de MN</strong>
                      {ref.tMSha != null && <> · {fmt(ref.tMSha, 1)} t MS/ha = <strong>{fmt(ref.tMSha * t.areaHa, 0)} t de MS</strong></>}
                    </p>
                    {ref.tMVha > 0 && <p className="mudo">
                      <small>
                        Real {a.tMVhaReal >= ref.tMVha ? 'acima' : 'abaixo'} da estimativa em {fmt(Math.abs(a.tMVhaReal - ref.tMVha), 1)} t/ha (
                        {fmt(((a.tMVhaReal - ref.tMVha) / ref.tMVha) * 100, 0)}%).
                      </small>
                    </p>}
                    {escolhaReferencia}
                  </>
                ) : (
                  <p className="mudo">Sem amostragem de campo com produção.</p>
                )}
              </>,
            )
          ) : linha(
            'estimativa',
            'Estimativa de produção',
            ref ? `${fmt(ref.tMVha, 0)} t/ha` : '—',
            ref ? (
              <>
                <p>
                  {fmt(ref.tMVha, 1)} t MN/ha × {ha(t.areaHa)} ha = <strong>{fmt(ref.tMVha * t.areaHa, 0)} t de MN</strong>
                  {ref.tMSha != null && <> · {fmt(ref.tMSha, 1)} t MS/ha = <strong>{fmt(ref.tMSha * t.areaHa, 0)} t de MS</strong></>}
                </p>
                {escolhaReferencia}
              </>
            ) : undefined,
          )}
          {temColheita && col && (
            <>
              {linha(
                'duracao',
                'Duração colheita',
                col.duracaoDias != null ? `${col.duracaoDias} dia${col.duracaoDias === 1 ? '' : 's'}` : '—',
                a ? (
                  <ul className="lista-simples">
                    <li>Primeira carga: <strong>{fmtData(col.dias[0])}</strong></li>
                    <li>{a.finalizada ? 'Última carga' : 'Carga mais recente'}: <strong>{fmtData(col.dias[col.dias.length - 1])}</strong></li>
                    <li>Dias com carga: <strong>{col.dias.length}</strong>{col.duracaoDias != null && col.duracaoDias > col.dias.length ? ` (${col.duracaoDias - col.dias.length} parado${col.duracaoDias - col.dias.length === 1 ? '' : 's'})` : ''}</li>
                    <li>Ritmo: <strong>{a.ritmoTdia != null ? `${fmt(a.ritmoTdia, 0)} t/dia` : '—'}</strong></li>
                    <li>Colhido: <strong>{textoProgresso(a)}</strong>{a.areaColhidaHa != null && !a.finalizada ? ` (${fmt(a.areaColhidaHa, 1)} de ${ha(t.areaHa)} ha)` : ''}</li>
                  </ul>
                ) : undefined,
                a ? (a.finalizada ? <span className="selo selo-ideal">finalizada</span> : <span className="selo selo-baixo">em colheita</span>) : null,
              )}
              {linha('mscolheita', 'MS colheita', col.msCol ? `${fmt(col.msCol.media, 0)}%` : '—', col.amostras.length ? (
                <>
                  <p className="mudo"><small>Média de {col.msCol?.n ?? 0} amostra(s) de caminhão com MS.</small></p>
                  <TabelaAmostrasCaminhao amostras={col.amostras} talhao={t} />
                </>
              ) : undefined)}
              {linha('quantidade', 'Quantidade colhida', a ? `${fmt(a.tMV, 1)} t` : '—', col.pesadas.length ? (
                <>
                  <h4>Por caminhão</h4>
                  <TabelaPorCaminhao pesadas={col.pesadas} />
                  <h4>Cargas da balança</h4>
                  <TabelaCargas pesadas={col.pesadas} />
                </>
              ) : undefined)}
              {linha('mscolhida', 'MS colhida', a?.tMS != null ? `${fmt(a.tMS, 1)} t` : '—', col.pesadas.length ? (
                <>
                  <p className="mudo"><small>MS de cada carga pela média das amostras de caminhão do mesmo dia; sem amostra no dia, pela amostragem de campo.</small></p>
                  <TabelaMSPorDia info={col} />
                </>
              ) : undefined)}
              {linha('penn', 'Penn State', penn ? <PercentuaisPenn pct={penn.pct as [number, number, number, number]} /> : '—', penn ? (
                <table className="tabela-fontes">
                  <thead>
                    <tr><th>Peneira</th><th className="n">Média</th><th>Meta</th><th className="n">Na meta</th></tr>
                  </thead>
                  <tbody>
                    {PENEIRAS.map((p, i) => (
                      <tr key={p.campo}>
                        <th>{p.rotulo}</th>
                        <td className="n">{fmt(penn.pct[i], 1)}%</td>
                        <td>{FAIXAS_IDEAIS_PENN[i]?.rotulo ?? <span className="mudo">—</span>}</td>
                        <td className="n">{penn.pctDentro[i] != null ? `${fmt(penn.pctDentro[i]!, 0)}%` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td colSpan={4} className="mudo"><small>{penn.n} amostra(s); {fmt(penn.pctTodasMetas, 0)}% com todas as peneiras na meta</small></td></tr></tfoot>
                </table>
              ) : undefined, penn ? <small className="mudo"> %</small> : null)}
            </>
          )}
        </tbody>
      </table>
      </div>
      {temColheita && (
        <p className="mudo"><small><Link to="/colheita">Abrir a colheita →</Link></small></p>
      )}
      {t.observacoes && <p className="dica">Obs.: {t.observacoes}</p>}
    </div>
  );
}