import { useMemo, useRef, useState, type FormEvent } from 'react';
import { atualizarTalhao, useDados } from './dados';
import { textoFaixa } from './frete';
import { cargaPesada } from './colheita';
import { baixarRelatorioPagamento, lerArquivoPagamento, montarRelatorioPagamento, TAXAS_PADRAO, valorPorTDoTalhao } from './relatorioPagamento';
import {
  CAMPOS_BANCARIOS,
  dieselNoPeriodo,
  infoDoRelatorio,
  mudancaDaPlanilha,
  PAGAMENTO_VAZIO,
  salvarPagamento,
  usePagamentoCaminhoes,
  type DadosBancarios,
} from './pagamentoCaminhoes';
import { fmt, hoje, parseNum } from './util';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (am: string) => `${MESES[Number(am.slice(5, 7)) - 1]} de ${am.slice(0, 4)}`;

/** Último dia do mês "AAAA-MM". */
function fimDoMes(am: string): string {
  const [a, m] = am.split('-').map(Number);
  return `${am}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
}

/** Campo de texto que grava ao sair (só se mudou). */
function CampoTexto({ valor, rotulo, aoSalvar, largura }: { valor: string; rotulo: string; aoSalvar: (v: string) => void; largura?: string }) {
  const [v, setV] = useState(valor);
  const [antes, setAntes] = useState(valor);
  if (valor !== antes) { setAntes(valor); setV(valor); }
  return (
    <input
      aria-label={rotulo}
      value={v}
      style={largura ? { width: largura } : undefined}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== valor && aoSalvar(v.trim())}
      autoComplete="off"
    />
  );
}

/**
 * Relatório de pagamento dos caminhões (Excel): período, frete por talhão (distância até a trincheira) e os
 * dados de pagamento de cada caminhão (diesel do mês, nota, CNPJ e dados bancários), gravados no app só
 * para os gestores de pagamento.
 */
export default function FormRelatorioPagamento({ aoFechar }: { aoFechar: () => void }) {
  const dados = useDados();
  const pagamento = usePagamentoCaminhoes(true);
  const arquivo = useRef<HTMLInputElement>(null);
  const meses = useMemo(
    () => [...new Set((dados?.cargas ?? []).filter(cargaPesada).map((c) => c.saidaEm.slice(0, 7)))].sort().reverse(),
    [dados],
  );
  const primeiro = useMemo(() => (dados?.cargas ?? []).filter(cargaPesada).map((c) => c.saidaEm.slice(0, 10)).sort()[0] ?? hoje(), [dados]);
  const [de, setDe] = useState(primeiro);
  const [ate, setAte] = useState(hoje());
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [gerando, setGerando] = useState(false);
  const [editarPagamento, setEditarPagamento] = useState(false);

  if (!dados) return null;
  const periodo = { de, ate };
  const rel = montarRelatorioPagamento(dados, periodo);
  const t = rel.caminhoes.reduce((s, c) => s + c.t, 0);
  const pg = pagamento.dados ?? PAGAMENTO_VAZIO;
  const mesUnico = de.slice(0, 7) === ate.slice(0, 7) ? de.slice(0, 7) : null;
  const mesSelecionado = mesUnico && de.endsWith('-01') && ate === fimDoMes(mesUnico) ? mesUnico : '';
  const info = infoDoRelatorio(pg, rel.caminhoes.map((c) => c.placa), periodo);
  const semDados = rel.caminhoes.filter((c) => !info.has(c.placa)).length;

  const escolherMes = (am: string) => {
    if (!am) { setDe(primeiro); setAte(hoje()); return; }
    setDe(`${am}-01`);
    setAte(fimDoMes(am));
  };

  const gravar = async (mudanca: Parameters<typeof salvarPagamento>[0], msg = '') => {
    setErro('');
    try {
      await salvarPagamento(mudanca, pg);
      if (msg) setOk(msg);
    } catch (e) {
      setErro(`Não foi possível gravar: ${(e as Error).message}`);
    }
  };

  async function importarPlanilha(f: File) {
    setErro('');
    setOk('');
    try {
      const lida = await lerArquivoPagamento(f);
      const mes = mesUnico ?? de.slice(0, 7);
      const mud = mudancaDaPlanilha(lida, mes);
      const nB = Object.keys(mud.porPlaca ?? {}).length;
      const nD = Object.keys(mud.diesel?.[mes] ?? {}).length;
      if (!nB && !nD) throw new Error('nenhum caminhão com dados de pagamento na planilha.');
      if (!confirm(`Gravar no app os dados bancários de ${nB} caminhão(ões)${nD ? ` e o diesel de ${nD} caminhão(ões) em ${nomeMes(mes)}` : ''}? Substitui o que já estiver gravado para esses caminhões.`)) return;
      await gravar(mud, `${f.name}: dados de ${nB} caminhão(ões) gravados${nD ? `, diesel de ${nomeMes(mes)}` : ''}.`);
    } catch (e) {
      setErro(`Não foi possível ler a planilha: ${(e as Error).message}`);
    } finally {
      if (arquivo.current) arquivo.current.value = '';
    }
  }

  async function gerar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setGerando(true);
    try {
      await baixarRelatorioPagamento(rel, TAXAS_PADRAO, info);
    } catch (err) {
      setErro(`Não foi possível gerar o Excel: ${(err as Error).message}`);
    } finally {
      setGerando(false);
    }
  }

  return (
    <form className="form-pagamento" onSubmit={gerar}>
      <h3>Relatório de pagamento (Excel)</h3>
      <p className="dica">
        Peso líquido de cada caminhão separado por talhão, com a data de finalização da colheita do talhão (ou a da última carga, se ainda
        estiver em colheita), o frete pela distância até a trincheira, o diesel e os dados bancários.
      </p>
      <div className="form-pagamento-campos">
        <label>
          Mês
          <select value={mesSelecionado} onChange={(e) => escolherMes(e.target.value)}>
            <option value="">Todo o período / outro</option>
            {meses.map((m) => (
              <option key={m} value={m}>{nomeMes(m)}</option>
            ))}
          </select>
        </label>
        <label>
          De
          <input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} />
        </label>
        <label>
          Até
          <input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} />
        </label>
      </div>

      {rel.talhoes.length > 0 && (
        <div className="distancias-frete">
          <strong>Frete por talhão</strong>{' '}
          <small className="mudo">
            (trecho até as trincheiras: até 10 km R$ {fmt(TAXAS_PADRAO.ate10km, 0)}/t; mais de 10 km R$ {fmt(TAXAS_PADRAO.acima10km, 0)}/t)
          </small>
          <table className="lista-compacta">
            <thead>
              <tr>
                <th>Talhão</th>
                <th className="n">Linha reta (km)</th>
                <th>Trecho</th>
                <th className="n">R$/t</th>
                <th className="n">t no período</th>
              </tr>
            </thead>
            <tbody>
              {rel.talhoes.map((tl) => {
                const auto = tl.frete.origem === 'escolhida' ? null : tl.frete;
                const motivo = { 'distância informada': 'distância informada', fazenda: 'Cauã, pela estrada', 'linha reta': 'linha reta', 'sem contorno': 'sem contorno: confira', escolhida: '' };
                return (
                  <tr key={tl.talhaoId}>
                    <td>{tl.talhao}</td>
                    <td className="n">{fmt(tl.frete.linhaRetaKm, 1)}</td>
                    <td>
                      <select
                        aria-label={`Trecho de ${tl.talhao} até as trincheiras`}
                        value={tl.frete.origem === 'escolhida' ? (tl.frete.acima10km ? 'acima' : 'ate') : ''}
                        onChange={(e) => atualizarTalhao(tl.talhaoId, { freteAcima10km: e.target.value === '' ? null : e.target.value === 'acima' })}
                      >
                        <option value="">{auto ? `automático: ${textoFaixa(auto)} (${motivo[auto.origem]})` : 'automático'}</option>
                        <option value="ate">até 10 km</option>
                        <option value="acima">mais de 10 km</option>
                      </select>
                    </td>
                    <td className="n">
                      {fmt(valorPorTDoTalhao(tl.frete.acima10km), 0)}
                      {tl.frete.origem === 'sem contorno' && <small className="aviso-conferir"> confira</small>}
                    </td>
                    <td className="n">{fmt(tl.t, 1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="dados-pagamento">
        <strong>Dados de pagamento</strong>{' '}
        <small className="mudo">
          {pagamento.erro || (pagamento.dados ? `${rel.caminhoes.length - semDados} de ${rel.caminhoes.length} caminhão(ões) do período com dados` : 'carregando…')}
          {' · '}só você vê estes dados.
        </small>
        <div className="acoes">
          <button type="button" onClick={() => setEditarPagamento((v) => !v)} disabled={!pagamento.dados}>
            {editarPagamento ? 'Ocultar dados de pagamento' : 'Ver / editar dados de pagamento'}
          </button>
          <button type="button" onClick={() => arquivo.current?.click()} disabled={!pagamento.dados} title="Lê a planilha (placa, DIESEL, nota, CNPJ, banco, agência, conta) e grava no app">
            Importar da planilha
          </button>
          <input ref={arquivo} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => e.target.files?.[0] && importarPlanilha(e.target.files[0])} />
        </div>
        {editarPagamento && pagamento.dados && (
          <div className="rolagem">
            <table className="lista-compacta tabela-dados-pagamento">
              <thead>
                <tr>
                  <th>Caminhão</th>
                  <th className="n">Diesel {mesUnico ? `(${MESES[Number(mesUnico.slice(5, 7)) - 1]})` : '(período)'}</th>
                  {CAMPOS_BANCARIOS.map((c) => <th key={c.campo}>{c.rotulo}</th>)}
                </tr>
              </thead>
              <tbody>
                {rel.caminhoes.map((c) => {
                  const b = pg.porPlaca[c.placa] ?? {};
                  const diesel = dieselNoPeriodo(pg, c.placa, periodo);
                  return (
                    <tr key={c.placa}>
                      <td>{c.numero != null ? `${c.numero} · ` : ''}{c.placa}<div className="mudo"><small>{c.motorista}</small></div></td>
                      <td className="n">
                        {mesUnico ? (
                          <CampoTexto
                            rotulo={`Diesel de ${c.placa}`}
                            largura="6rem"
                            valor={diesel != null ? String(diesel).replace('.', ',') : ''}
                            aoSalvar={(v) => {
                              const n = parseNum(v);
                              void gravar({ diesel: { [mesUnico]: { ...(pg.diesel[mesUnico] ?? {}), [c.placa]: n ?? 0 } } });
                            }}
                          />
                        ) : (
                          fmt(diesel, 2)
                        )}
                      </td>
                      {CAMPOS_BANCARIOS.map(({ campo, rotulo }) => (
                        <td key={campo}>
                          <CampoTexto
                            rotulo={`${rotulo} de ${c.placa}`}
                            largura={campo === 'cnpj' ? '10rem' : campo === 'agencia' ? '4.5rem' : '7rem'}
                            valor={(b as Partial<DadosBancarios>)[campo] ?? ''}
                            aoSalvar={(v) => void gravar({ porPlaca: { [c.placa]: { ...b, [campo]: v } } })}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!mesUnico && <p className="dica">Para lançar o diesel, escolha um mês.</p>}
          </div>
        )}
      </div>

      <p className="resumo-importacao">
        {rel.cargas.length} carga(s) · {rel.caminhoes.length} caminhão(ões) · {rel.talhoes.length} talhão(ões) · {fmt(t, 1)} t
      </p>
      {rel.cargas.some((x) => x.suspeita) && (
        <p className="erro">
          Atenção: {rel.cargas.filter((x) => x.suspeita).map((x) => `romaneio ${x.romaneio || '—'} (${x.placa}, ${fmt(x.liquidoKg / 1000, 1)} t)`).join(', ')} com peso fora do normal. Corrija a carga
          antes de pagar (aviso no topo da Colheita).
        </p>
      )}
      {ok && <p className="ok">{ok}</p>}
      {erro && <p className="erro">{erro}</p>}
      <div className="acoes">
        <button type="submit" className="primario" disabled={gerando || !rel.cargas.length}>{gerando ? 'Gerando…' : 'Baixar Excel'}</button>
        <button type="button" onClick={aoFechar}>Fechar</button>
      </div>
    </form>
  );
}
