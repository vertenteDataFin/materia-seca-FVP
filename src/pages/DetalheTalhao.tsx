import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
import ColheitaTalhao from './ColheitaTalhao';
import { motivoSemAmostragem } from '../colheita';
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
 * Detalhe do talhão: resumo enxuto (capim e área), menu "⋯" com as ações e, abaixo, as coletas em lista.
 * As fontes de capim/área (KML × foto × em uso) ficam recolhidas e abrem pelo menu.
 */
export default function DetalheTalhao({ talhao: t, aoFechar, aoEditar, embutido = false }: { talhao: Talhao; aoFechar: () => void; aoEditar: (t: Talhao) => void; embutido?: boolean }) {
  const parametros = useParametros();
  const dados = useDados();
  const navigate = useNavigate();
  const { podeEditarTalhoes, podeRegistrar } = usePermissoes();
  const [menuAberto, setMenuAberto] = useState(false);
  const [mostrarFontes, setMostrarFontes] = useState(false);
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

  const menu = (
        <div className="menu-acoes" ref={menuRef}>
          <button type="button" className="icone-acao" aria-haspopup="menu" aria-expanded={menuAberto} aria-label="Mais ações" title="Mais ações" onClick={() => setMenuAberto((v) => !v)}>
            <Icone nome="mais" />
          </button>
          {menuAberto && (
            <div className="menu-lista" role="menu">
              {/* talhão em colheita ou com colheita finalizada não recebe mais amostragem de campo */}
              {podeRegistrar && !(dados && motivoSemAmostragem(t, dados.cargas)) && (
                <button type="button" role="menuitem" onClick={acao(() => navigate(`/coletas/nova?talhao=${t.id}`))}><Icone nome="adicionar" /> Nova coleta</button>
              )}
              {podeEditarTalhoes && <button type="button" role="menuitem" onClick={acao(() => aoEditar(t))}><Icone nome="editar" /> Editar talhão</button>}
              <button type="button" role="menuitem" onClick={acao(() => setMostrarFontes((v) => !v))}>
                <Icone nome={mostrarFontes ? 'recolher' : 'expandir'} /> {mostrarFontes ? 'Ocultar fontes (KML × foto)' : 'Conferir capim e área (KML × foto)'}
              </button>
            </div>
          )}
        </div>
  );

  return (
    <div className={embutido ? 'detalhe-embutido' : 'cartao detalhe'}>
      {embutido ? (
        // dentro do card do talhão: nome, área e capim já estão no card; aqui só as coletas e o menu
        <div className="cabecalho-cartao detalhe-topo">
          <h3 className="detalhe-titulo">Coletas neste talhão</h3>
          {menu}
        </div>
      ) : (
      <div className="cabecalho-cartao detalhe-topo">
        <div className="detalhe-titulo">
          <h2>
            {t.nome} {t.fazenda && <small className="mudo">· Faz. {t.fazenda}</small>}
          </h2>
          <p className="resumo-talhao">
            <span><span className="mudo">Capim</span> <strong>{t.capim || '—'}</strong></span>
            <span><span className="mudo">Área</span> <strong>{t.areaHa > 0 ? `${fmt(t.areaHa, 2)} ha` : '—'}</strong></span>
          </p>
        </div>
        {menu}
        <button type="button" className="icone-acao" onClick={aoFechar} aria-label="Fechar" title="Fechar"><Icone nome="fechar" /></button>
      </div>
      )}

      {mostrarFontes && (
        <div className="colunas fontes-talhao">
          <div>
            <h3>Capim</h3>
            <table className="tabela-fontes">
              <tbody>
                <Fonte rotulo="KML (atividade)" valor={t.capimKml ?? ''} />
                <Fonte rotulo="Mapa (foto)" valor={foto ?? ''} confere={kmlVsFoto} />
                <tr>
                  <th>Em uso</th>
                  <td>
                    <strong>{t.capim || '—'}</strong>
                    {podeEditarTalhoes && (
                      <div className="acoes" style={{ marginTop: '0.4rem' }}>
                        {t.capimKml && !mesmoCapim(t.capim, t.capimKml) && <button onClick={() => usarCapim(t.capimKml!)}>Usar do KML</button>}
                        {foto && !mesmoCapim(t.capim, foto) && <button onClick={() => usarCapim(foto)}>Usar da foto</button>}
                      </div>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            {kmlVsFoto === false && (
              <p className="aviso">KML e foto discordam sobre o capim deste talhão. Confirme em campo e escolha acima.</p>
            )}
          </div>

          <div>
            <h3>Área (ha)</h3>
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
                        {t.areaKmlHa && Math.abs(t.areaHa - t.areaKmlHa) > 0.01 && <button onClick={() => usarArea(t.areaKmlHa!)}>Usar declarada</button>}
                        {areaPoligono != null && Math.abs(t.areaHa - areaPoligono) > 0.01 && <button onClick={() => usarArea(areaPoligono)}>Usar polígono</button>}
                      </div>
                    ) : (
                      <strong>{fmt(t.areaHa, 2)}</strong>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            {difArea != null && Math.abs(difArea) > 5 && (
              <p className="aviso">O contorno desenhado difere {fmt(Math.abs(difArea), 0)}% da área declarada — confira qual é a área real.</p>
            )}
          </div>
        </div>
      )}

      {!embutido && <h3>Coletas neste talhão</h3>}
      {!dados ? null : !coletas.length ? (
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
      )}
      {comProducao.length > 0 && (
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
      )}
      {mapaPontos.marcadores.length > 0 && (
        <div className="mapa-pontos-talhao">
          <h3 className="detalhe-titulo">Pontos coletados no talhão ({mapaPontos.marcadores.length})</h3>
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
      )}
      <ColheitaTalhao talhao={t} />
      {t.observacoes && <p className="dica">Obs.: {t.observacoes}</p>}
    </div>
  );
}
