import { Fragment, useMemo, useState } from 'react';
import { amostrasPorColeta } from '../../src/dados';
import {
  COMPACTACAO_POR_HA,
  DIAS_PAGAMENTO,
  FORMAS_COLHER,
  PCT_COLHEDORA_PADRAO,
  PRESTADOR_MAQUINAS,
  faturasMaquinas,
  totaisMaquinas,
  type DiaMaquinas,
  type FaturaMaquinas,
  type FormaColher,
  type FormaDia,
} from '../../src/custoMaquinas';
import { fmt, fmtData, hoje } from '../../src/util';
import { baixarMaquinasPdf, baixarMaquinasXlsx } from './relatorioMaquinas';
import { salvarFaturaPaga, salvarFormasColher, salvarPctColhedora, salvarTratorDia, type DadosCustos } from './dados';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const numero = (s: string) => {
  const limpo = s.replace(/\s|R\$/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(limpo);
  return limpo && Number.isFinite(n) ? n : null;
};
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaSemana = (d: string) => DIAS_SEMANA[new Date(`${d}T12:00:00`).getDay()];

function Situacao({ f }: { f: FaturaMaquinas }) {
  if (f.situacao === 'paga') return <span className="situacao sit-pago">paga em {fmtData(f.paga!.data).slice(0, 5)}</span>;
  if (f.situacao === 'em colheita') return <span className="situacao sit-pendente">em colheita</span>;
  if (f.situacao === 'vencida') return <span className="situacao sit-vencida">venceu em {fmtData(f.vencimento!).slice(0, 5)}</span>;
  return <span className="situacao sit-informado">pagar em {fmtData(f.vencimento!).slice(0, 5)}</span>;
}

/** Máquinas da colheita (Cottica & Grisuk): custo por talhão conforme a área colhida, fatura no fim da colheita do talhão. */
export function Maquinas({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const hj = hoje();
  const faturas = useMemo(
    () => faturasMaquinas(dados.talhoes, dados.cargas, dados.coletas, amostrasPorColeta(dados.amostras), dados.amostrasColheita, dados.maquinas, hj),
    [dados, hj],
  );
  const tot = totaisMaquinas(faturas);
  const [aberto, setAberto] = useState<string | null>(null);
  const semForma = faturas.reduce((s, f) => s + f.semForma, 0);
  const [gerando, setGerando] = useState<'pdf' | 'xlsx' | null>(null);
  const [erroRel, setErroRel] = useState('');
  // talhões fora do relatório (o padrão é todos; talhão novo já entra)
  const [fora, setFora] = useState<Set<string>>(new Set());
  const doRelatorio = faturas.filter((f) => !fora.has(f.talhao.id));
  const alternar = (id: string) => setFora((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function gerar(fn: () => Promise<void>, tipo: 'pdf' | 'xlsx' = 'pdf') {
    setGerando(tipo);
    setErroRel('');
    try {
      await fn();
    } catch (err) {
      setErroRel(`Não foi possível gerar o relatório: ${(err as Error).message}`);
    } finally {
      setGerando(null);
    }
  }
  return (
    <section className="cartao maquinas">
      <div className="cabecalho">
        <h2>Máquinas · {PRESTADOR_MAQUINAS}</h2>
        {faturas.length > 0 && (
          <div className="botoes-relatorio">
            <details className="filtro-talhoes">
              <summary>Talhões: {fora.size === 0 ? 'todos' : `${doRelatorio.length} de ${faturas.length}`}</summary>
              <div className="filtro-talhoes-lista">
                <div className="filtro-talhoes-acoes">
                  <button type="button" className="link" onClick={() => setFora(new Set())}>todos</button>
                  <button type="button" className="link" onClick={() => setFora(new Set(faturas.map((f) => f.talhao.id)))}>nenhum</button>
                </div>
                {faturas.map((f) => (
                  <label key={f.talhao.id}>
                    <input type="checkbox" checked={!fora.has(f.talhao.id)} onChange={() => alternar(f.talhao.id)} />
                    {f.talhao.nome}
                  </label>
                ))}
              </div>
            </details>
            <button onClick={() => gerar(() => baixarMaquinasPdf(doRelatorio, totaisMaquinas(doRelatorio)))} disabled={!!gerando || !doRelatorio.length}>{gerando === 'pdf' ? 'Gerando…' : 'PDF'}</button>
            <button onClick={() => gerar(() => baixarMaquinasXlsx(doRelatorio), 'xlsx')} disabled={!!gerando || !doRelatorio.length}>{gerando === 'xlsx' ? 'Gerando…' : 'Excel'}</button>
          </div>
        )}
      </div>
      {erroRel && <p className="erro">{erroRel}</p>}
      <p className="dica longa">
        Por hectare colhido, conforme a forma de colher de cada dia:{' '}
        {FORMAS_COLHER.map((x, i) => <Fragment key={x.forma}>{i ? '; ' : ''}<strong>{x.rotulo.toLowerCase()}</strong> {real(x.porHa)}/ha</Fragment>)}; mais a
        <strong> compactação com trator</strong>, {real(COMPACTACAO_POR_HA)}/ha nos dias em que o trator trabalhou (o padrão; desmarque no dia em que ele não trabalhou). A fatura do talhão sai quando a colheita dele é finalizada e o
        pagamento é {DIAS_PAGAMENTO} dias depois. Dia colhido das duas maneiras: escolha “As duas maneiras” e informe a parte (%) só com a colhedora. A área de cada dia é a área colhida do talhão repartida pela massa verde pesada no dia.
      </p>
      <div className="totais-maquinas">
        <div><small>Área colhida</small><strong>{fmt(tot.areaHa, 1)} ha</strong></div>
        <div><small>Faturado a pagar</small><strong>{real(tot.aPagar)}</strong>{tot.vencido > 0 && <small className="desconto">{real(tot.vencido)} vencido</small>}</div>
        <div><small>Em colheita (a faturar)</small><strong>{real(tot.emColheita)}</strong></div>
        <div><small>Pago</small><strong>{real(tot.pago)}</strong></div>
      </div>
      {semForma > 0 && (
        <p className="aviso-maquinas">
          {semForma} {semForma === 1 ? 'dia' : 'dias'} de colheita sem a forma de colher: até informar, esses dias só contam a compactação. Abra o talhão para escolher.
        </p>
      )}
      {!faturas.length ? (
        <p className="vazio">Nenhuma carga pesada ainda.</p>
      ) : (
        <table className="tabela faturas-maquinas">
          <thead><tr><th>Talhão</th><th className="n">Área</th><th>Situação</th><th className="n">Valor</th></tr></thead>
          <tbody>
            {faturas.map((f) => (
              <Fragment key={f.talhao.id}>
                <tr className="clicavel" onClick={() => setAberto(aberto === f.talhao.id ? null : f.talhao.id)}>
                  <td>
                    <strong>{f.talhao.nome}</strong>
                    <small className="mudo bloco">
                      {fmtData(f.dias[0].dia).slice(0, 5)}{f.dias.length > 1 ? ` a ${fmtData(f.dias[f.dias.length - 1].dia).slice(0, 5)}` : ''} · {f.dias.length} {f.dias.length === 1 ? 'dia' : 'dias'}
                      {f.semForma > 0 && <span className="desconto"> · {f.semForma} sem forma de colher</span>}
                    </small>
                  </td>
                  <td className="n">{f.areaHa == null ? '—' : `${fmt(f.areaHa, 1)} ha`}{!f.finalizada && f.areaHa != null && <small className="mudo bloco">de {fmt(f.talhao.areaHa, 1)} ha</small>}</td>
                  <td><Situacao f={f} /></td>
                  <td className="n"><strong>{real(f.total)}</strong></td>
                </tr>
                {aberto === f.talhao.id && (
                  <tr className="detalhe"><td colSpan={4}><FaturaTalhao f={f} usuario={usuario} /></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr><td>Todos</td><td className="n">{fmt(tot.areaHa, 1)} ha</td><td></td><td className="n">{real(faturas.reduce((s, f) => s + f.total, 0))}</td></tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

/** Dia colhido das duas maneiras: quanto da área foi só com a colhedora (%); o resto foi com o conjunto. */
function Divisao({ f, d, aoErro }: { f: FaturaMaquinas; d: DiaMaquinas; aoErro: (m: string) => void }) {
  const [texto, setTexto] = useState(String(d.pctColhedora ?? PCT_COLHEDORA_PADRAO));
  const pct = d.pctColhedora ?? PCT_COLHEDORA_PADRAO;
  async function gravar() {
    const v = numero(texto);
    if (v == null || v < 0 || v > 100) {
      setTexto(String(pct));
      return aoErro('A parte só com a colhedora vai de 0 a 100%.');
    }
    if (v === pct) return;
    try {
      await salvarPctColhedora(f.talhao.id, d.dia, v);
      aoErro('');
    } catch (err) {
      aoErro(`Não foi possível gravar: ${(err as Error).message}`);
    }
  }
  return (
    <div className="divisao-dia">
      <label>
        <input inputMode="decimal" value={texto} onChange={(e) => setTexto(e.target.value)} onBlur={gravar} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />% só colhedora
      </label>
      <small className="mudo">
        {fmt((d.ha * pct) / 100, 2)} ha colhedora · {fmt((d.ha * (100 - pct)) / 100, 2)} ha colh. + cort. + enl.
      </small>
    </div>
  );
}

function FaturaTalhao({ f, usuario }: { f: FaturaMaquinas; usuario: string }) {
  const [msg, setMsg] = useState('');
  const [todos, setTodos] = useState<FormaColher | ''>('');
  const [pg, setPg] = useState({ data: hoje(), valor: String(f.total).replace('.', ','), nota: '' });
  async function gravar(porDia: Record<string, FormaDia | null>) {
    try {
      await salvarFormasColher(f.talhao.id, porDia);
      setMsg('');
    } catch (err) {
      setMsg(`Não foi possível gravar: ${(err as Error).message}`);
    }
  }
  async function trator(dia: string, trabalhou: boolean) {
    try {
      await salvarTratorDia(f.talhao.id, dia, trabalhou);
      setMsg('');
    } catch (err) {
      setMsg(`Não foi possível gravar: ${(err as Error).message}`);
    }
  }
  async function pagar() {
    const valor = numero(pg.valor);
    if (valor == null || valor <= 0 || !pg.data) return setMsg('Informe a data e o valor pago.');
    try {
      await salvarFaturaPaga(f.talhao.id, { data: pg.data, valor, ...(pg.nota.trim() ? { nota: pg.nota.trim() } : {}) }, usuario);
      setMsg('');
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    }
  }
  async function desfazer() {
    if (!confirm('Desfazer o pagamento desta fatura?')) return;
    try {
      await salvarFaturaPaga(f.talhao.id, null, usuario);
    } catch (err) {
      setMsg(`Não foi possível desfazer: ${(err as Error).message}`);
    }
  }
  const semForma = f.dias.filter((d) => !d.forma);
  return (
    <div className="fatura-talhao">
      {f.areaHa == null && (
        <p className="aviso-maquinas">Sem amostragem nem área colhida informada neste talhão: não há como estimar a área, e o valor fica zerado até finalizar a colheita ou informar a área.</p>
      )}
      <table className="tabela compacta dias-maquinas">
        <thead><tr><th>Dia</th><th className="n">Massa verde</th><th className="n">Área</th><th>Forma de colher</th><th className="n">Colheita</th><th className="n"><span className="so-largo">Compactação</span><span className="so-estreito">Trator</span></th></tr></thead>
        <tbody>
          {f.dias.map((d) => (
            <tr key={d.dia} className={d.forma ? '' : 'sem-forma'}>
              <td className="data">{fmtData(d.dia).slice(0, 5)}<span className="so-largo"> {diaSemana(d.dia)}</span></td>
              <td className="n">{fmt(d.t, 1)} t</td>
              <td className="n">{fmt(d.ha, 2)} ha</td>
              <td>
                <select value={d.forma ?? ''} onChange={(e) => gravar({ [d.dia]: (e.target.value || null) as FormaDia | null })}>
                  <option value="">a definir</option>
                  {FORMAS_COLHER.map((x) => <option key={x.forma} value={x.forma}>{x.curto} · {real(x.porHa)}/ha</option>)}
                  <option value="ambas">As duas maneiras</option>
                </select>
                {d.forma === 'ambas' && <Divisao f={f} d={d} aoErro={setMsg} />}
              </td>
              <td className="n">{d.colheita == null ? '—' : real(d.colheita)}</td>
              <td className="n">
                <label className="trator" title="Desmarque se o trator de compactação não trabalhou neste dia">
                  <input type="checkbox" checked={d.trator} onChange={(e) => trator(d.dia, e.target.checked)} />
                  <span className="so-largo">{d.trator ? real(d.compactacao) : <span className="mudo">sem trator</span>}</span>
                </label>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td>Total</td><td className="n">{fmt(f.dias.reduce((s, d) => s + d.t, 0), 1)} t</td><td className="n">{f.areaHa == null ? '—' : `${fmt(f.areaHa, 2)} ha`}</td><td></td><td className="n">{real(f.colheita)}</td><td className="n">{real(f.compactacao)}</td></tr>
        </tfoot>
      </table>
      {semForma.length > 1 && (
        <div className="linha-form">
          <label>
            Nos {semForma.length} dias a definir
            <select value={todos} onChange={(e) => setTodos(e.target.value as FormaColher | '')}>
              <option value="">escolha…</option>
              {FORMAS_COLHER.map((x) => <option key={x.forma} value={x.forma}>{x.curto} · {real(x.porHa)}/ha</option>)}
            </select>
          </label>
          <button disabled={!todos} onClick={() => todos && gravar(Object.fromEntries(semForma.map((d) => [d.dia, todos])))}>Aplicar</button>
        </div>
      )}
      <div className="resumo-fatura">
        <p>
          <strong>Fatura {PRESTADOR_MAQUINAS}:</strong> colheita {real(f.colheita)} + compactação {real(f.compactacao)} = <strong>{real(f.total)}</strong>
          {f.semForma > 0 && <span className="desconto"> (incompleta: {f.semForma} {f.semForma === 1 ? 'dia' : 'dias'} sem a forma de colher)</span>}
        </p>
        {!f.finalizada ? (
          <p className="mudo">Colheita em andamento: a fatura sai quando o talhão for finalizado no Silagem MS, com pagamento {DIAS_PAGAMENTO} dias depois. O valor cresce com a área colhida.</p>
        ) : f.paga ? (
          <p>
            Paga em {fmtData(f.paga.data)}: {real(f.paga.valor)}{f.paga.nota ? ` · nota ${f.paga.nota}` : ''}
            {Math.abs(f.paga.valor - f.total) >= 0.01 && <span className="desconto"> (diferença de {real(f.paga.valor - f.total)} do calculado)</span>}{' '}
            <button className="link" onClick={desfazer}>desfazer</button>
          </p>
        ) : (
          <>
            <p className="mudo">Colheita terminou em {fmtData(f.fim!)}: pagar até {fmtData(f.vencimento!)}.</p>
            <div className="linha-form">
              <label>Pago em<input type="date" value={pg.data} onChange={(e) => setPg({ ...pg, data: e.target.value })} /></label>
              <label>Valor<input inputMode="decimal" value={pg.valor} onChange={(e) => setPg({ ...pg, valor: e.target.value })} /></label>
              <label>Nº da nota<input value={pg.nota} onChange={(e) => setPg({ ...pg, nota: e.target.value })} placeholder="opcional" /></label>
              <button className="primario" onClick={pagar}>Registrar pagamento</button>
            </div>
          </>
        )}
      </div>
      {msg && <p className="erro">{msg}</p>}
    </div>
  );
}
