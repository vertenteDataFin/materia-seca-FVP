import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDados } from '../dados';
import { useParametros } from '../parametros';
import { rotuloPeFdn, useConfigFdn } from '../fdn';
import { ListaIndicadores } from '../components';
import DiagramaSilo from '../DiagramaSilo';
import { FAIXAS_IDEAIS_PENN, PENEIRAS, classePenn } from '../amostragemColheita';
import { MS_MILHO } from '../milhoReidratado';
import { relatorioSilos, type RelatorioSilo } from '../relatorioSilos';
import { gerarPdfSilos, resumoSilo, textoPenn } from '../pdfSilos';
import { usePermissoes } from '../permissoes';
import { fmt, fmtData } from '../util';

const t0 = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('pt-BR'));
const curta = (d: string) => fmtData(d).slice(0, 5);

/** Relatório de formação de cada silo (trincheira): enchimento, origem, camadas por dia, qualidade e alertas. */
export default function Silos() {
  const { podeVerSilos } = usePermissoes();
  const dados = useDados();
  const parametros = useParametros();
  const cfgFdn = useConfigFdn();
  const rotulo = rotuloPeFdn(cfgFdn.pef);
  const rel = useMemo(() => (dados ? relatorioSilos(dados, parametros, cfgFdn) : null), [dados, parametros, cfgFdn]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [gerando, setGerando] = useState('');
  if (!podeVerSilos) return <div className="cartao"><p className="vazio">Relatório em teste, ainda não liberado para o seu usuário.</p></div>;
  if (!rel) return <div className="cartao"><p className="vazio">Carregando…</p></div>;

  async function pdf(apenas?: string) {
    if (!rel) return;
    setGerando(apenas ?? 'todos');
    try {
      await gerarPdfSilos(rel, parametros, rotulo, apenas);
    } finally {
      setGerando('');
    }
  }

  return (
    <div className="pagina-silos">
      <div className="cartao">
        <div className="cabecalho-cartao">
          <h2>Formação dos silos</h2>
          <button className="primario" disabled={!rel.silos.length || !!gerando} onClick={() => void pdf()}>{gerando === 'todos' ? 'Gerando…' : 'PDF de todos'}</button>
        </div>
        <p className="dica">
          Cada trincheira pelo que entrou nela: cargas da balança (silo, talhão, dia e peso), amostras de caminhão (Penn State, MS e FDN) e amostras de milho
          reidratado (granulometria e MS). As camadas vão da base (primeiro dia) ao topo. MS ideal {fmt(parametros.msMin, 0)}–{fmt(parametros.msMax, 0)}% · Penn
          State: {PENEIRAS.map((p, i) => (FAIXAS_IDEAIS_PENN[i] ? `${p.rotulo} ${FAIXAS_IDEAIS_PENN[i]!.rotulo}` : '')).filter(Boolean).join(', ')} · volume pela
          densidade de {fmt(parametros.densidadeKgM3, 0)} kg/m³ (<Link to="/config">alterar</Link>).
        </p>
        {rel.semSilo.cargas > 0 && (
          <p className="aviso">
            {rel.semSilo.cargas} carga(s) pesada(s) sem silo informado ({t0(rel.semSilo.tMV)} t) ficam fora do relatório. <Link to="/colheita">Corrigir na Colheita</Link>
          </p>
        )}
        {!rel.silos.length && <p className="vazio">Nenhuma carga ou amostra com silo ainda.</p>}
      </div>
      {rel.silos.map((s) => (
        <CartaoSilo
          key={s.silo}
          s={s}
          aberto={aberto === s.silo}
          alternar={() => setAberto(aberto === s.silo ? null : s.silo)}
          resumo={resumoSilo(s, parametros, rotulo)}
          rotulo={rotulo}
          gerando={gerando === s.silo}
          pdf={() => void pdf(s.silo)}
        />
      ))}
    </div>
  );
}

function CartaoSilo({ s, aberto, alternar, resumo, rotulo, gerando, pdf }: {
  s: RelatorioSilo; aberto: boolean; alternar: () => void; resumo: string[]; rotulo: string; gerando: boolean; pdf: () => void;
}) {
  const [diaAberto, setDiaAberto] = useState<string | null>(null);
  return (
    <div className="cartao silo">
      <div className="cabecalho-cartao">
        <h2>{s.silo}</h2>
        <span className="mudo">
          {s.inicio ? (s.inicio === s.fim ? fmtData(s.inicio) : `${curta(s.inicio)} a ${fmtData(s.fim!)}`) : 'só milho reidratado'}
        </span>
      </div>
      {!s.cargas && s.milho ? (
        <ListaIndicadores
          linhas={[
            { rotulo: 'MS do milho', valores: [{ valor: fmt(s.milho.msPct, 1), unidade: '%' }], destaque: true },
            ...[1, 2, 0].map((k) => ({ rotulo: s.milho!.metas[k].rotulo, valores: [{ valor: fmt(s.milho!.metas[k].pct, 1), unidade: `% (${s.milho!.metas[k].texto})` }] })),
            { rotulo: 'MS na meta', valores: [{ valor: fmt(s.milho.pctMSok, 0), unidade: '% das amostras' }] },
            { rotulo: 'Amostras de milho', valores: [{ valor: String(s.milho.n) }] },
          ]}
        />
      ) : (
        <ListaIndicadores
          linhas={[
            { rotulo: 'Matéria verde', valores: [{ valor: t0(s.tMV), unidade: 't' }], destaque: true },
            { rotulo: 'MS média', valores: [{ valor: fmt(s.msPct, 1), unidade: '%' }], destaque: true },
            { rotulo: 'Volume estimado', valores: [{ valor: t0(s.volumeM3), unidade: 'm³' }], destaque: true },
            { rotulo: 'Penn State (19 · 8 · 4 · F)', valores: [{ valor: s.penn ? textoPenn(s.penn.pct) : '—', unidade: '%' }] },
            { rotulo, valores: [{ valor: fmt(s.peFdn, 1), unidade: '% MS' }] },
            { rotulo: 'Amostras', valores: [{ valor: String(s.amostras + (s.milho?.n ?? 0)), unidade: s.amostrasPor100t != null ? `(${fmt(s.amostrasPor100t, 1)} / 100 t)` : '' }] },
          ]}
        />
      )}
      {s.alertas.length > 0 ? (
        <ul className="alertas-silo">{s.alertas.map((a) => <li key={a}>{a}</li>)}</ul>
      ) : (
        <p className="ok-silo">Sem alertas.</p>
      )}
      <div className="acoes-silo acoes-link">
        <button type="button" className="link" onClick={alternar}>{aberto ? 'Fechar detalhes' : 'Camadas, origem e qualidade'}</button>
        <button type="button" className="link" disabled={gerando} onClick={pdf}>{gerando ? 'Gerando…' : 'PDF'}</button>
      </div>
      {aberto && (
        <div className="detalhe-silo">
          {s.camadas.length > 0 && (
            <>
              <h3>Enchimento por capim e talhão</h3>
              <DiagramaSilo s={s} />
            </>
          )}
          <ul className="resumo-silo">{resumo.map((r) => <li key={r}>{r}</li>)}</ul>
          {s.origem.length > 0 && (
            <>
              <h3>Origem</h3>
              <div className="rolagem">
                <table className="tabela-silo">
                  <thead><tr><th>Talhão</th><th>Capim</th><th className="n">Cargas</th><th className="n">MV (t)</th><th className="n">% do silo</th></tr></thead>
                  <tbody>
                    {s.origem.map((o) => (
                      <tr key={o.talhaoId}><td>{o.nome}</td><td>{o.capim || '—'}</td><td className="n">{o.cargas}</td><td className="n">{t0(o.tMV)}</td><td className="n">{fmt(o.pct, 0)}%</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {s.camadas.length > 0 && (
            <>
              <h3>Camadas por dia <small className="mudo">da base ao topo</small></h3>
              <div className="rolagem">
                <table className="tabela-silo camadas">
                  <thead>
                    <tr><th>Dia</th><th className="n">Cargas</th><th className="n">MV (t)</th><th className="n">Acum. (t)</th><th>Talhões</th><th className="n">MS</th><th className="n">Amostras</th><th>Penn State</th><th className="n">{rotulo}</th></tr>
                  </thead>
                  <tbody>
                    {s.camadas.map((c) => (
                      <Fragment key={c.dia}>
                      <tr className={`clicavel${c.alertas.length ? ' com-alerta' : ''}${c.porTalhao.length > 1 ? ' mistura' : ''}`} title={c.alertas.join('; ')} onClick={() => setDiaAberto(diaAberto === c.dia ? null : c.dia)}>
                        <td>{curta(c.dia)} <span className="mudo">{diaAberto === c.dia ? '▴' : '▾'}</span></td>
                        <td className="n">{c.cargas}</td>
                        <td className="n">{t0(c.tMV)}</td>
                        <td className="n">{t0(c.tMVacumulado)}</td>
                        <td className="talhoes">{c.porTalhao.length > 1 ? c.porTalhao.map((x) => <div key={x.nome}>{x.nome} <span className="mudo">{t0(x.tMV)} t</span></div>) : c.talhoes[0]}</td>
                        <td className="n">{c.msPct == null ? '—' : `${fmt(c.msPct, 1)}%`}</td>
                        <td className="n">{c.amostras || <span className="desconto">0</span>}</td>
                        <td className="penn">
                          {c.penn ? c.penn.pct.map((v, i) => <span key={i} className={classePenn(i, v)}>{fmt(v, 0)}</span>) : '—'}
                        </td>
                        <td className="n">{c.peFdn == null ? '—' : fmt(c.peFdn, 1)}</td>
                      </tr>
                      {diaAberto === c.dia && (
                        <tr className="cargas-dia">
                          <td colSpan={9}>
                            <table>
                              <thead><tr><th>Saída</th><th>Romaneio</th><th>Caminhão</th><th>Talhão</th><th className="n">t</th><th className="n">MS</th></tr></thead>
                              <tbody>
                                {c.lista.map((l, i) => (
                                  <tr key={i}>
                                    <td>{l.saidaEm.slice(11, 16)}</td><td>{l.romaneio || '—'}</td><td>{l.placa || '—'}</td><td>{l.talhao}</td>
                                    <td className="n">{fmt(l.tMV, 1)}</td><td className="n">{l.msPct == null ? '—' : `${fmt(l.msPct, 1)}%`}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {c.porTalhao.length > 1 && <small className="mudo">Se alguma carga não foi para esta trincheira ou é de outro talhão, corrija na lista de cargas da Colheita.</small>}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {s.penn && (
            <>
              <h3>Penn State: amostras dentro das metas</h3>
              <table className="tabela-silo">
                <thead><tr><th>Peneira</th><th>Meta</th><th className="n">Média</th><th className="n">Na meta</th></tr></thead>
                <tbody>
                  {PENEIRAS.map((p, i) => (
                    <tr key={p.campo}>
                      <td>{p.rotulo}</td>
                      <td>{FAIXAS_IDEAIS_PENN[i]?.rotulo ?? 'sem meta'}</td>
                      <td className="n"><span className={classePenn(i, s.penn!.pct[i])}>{fmt(s.penn!.pct[i], 1)}%</span></td>
                      <td className="n">{s.penn!.pctDentro[i] == null ? '—' : `${fmt(s.penn!.pctDentro[i], 0)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {s.milho && (
            <>
              <h3>Milho reidratado <small className="mudo">{s.milho.n} amostra(s)</small></h3>
              <table className="tabela-silo">
                <thead><tr><th>Faixa</th><th>Meta</th><th className="n">Média</th><th className="n">Na meta</th></tr></thead>
                <tbody>
                  {s.milho.metas.map((m) => (
                    <tr key={m.rotulo}><td>{m.rotulo}</td><td>{m.texto}</td><td className="n">{fmt(m.pct, 1)}%</td><td className="n">{fmt(m.pctDentro, 0)}%</td></tr>
                  ))}
                  <tr><td>MS</td><td>{MS_MILHO.texto}</td><td className="n">{s.milho.msPct == null ? '—' : `${fmt(s.milho.msPct, 1)}%`}</td><td className="n">{s.milho.pctMSok == null ? '—' : `${fmt(s.milho.pctMSok, 0)}%`}</td></tr>
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </div>
  );
}
