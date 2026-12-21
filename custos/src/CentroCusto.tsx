import { useMemo, useState } from 'react';
import type ExcelJS from 'exceljs';
import { carregarModulo } from '../../src/carregarModulo';
import { normalizarPlaca } from '../../src/colheita';
import { fmt, fmtData, hoje } from '../../src/util';
import { amostrasPorColeta } from '../../src/dados';
import { faturasMaquinas, type FaturaMaquinas } from '../../src/custoMaquinas';
import { capimDoTalhao, centroDeCusto, compararCapins, maquinasPorCapim, situacaoDaNota, totaisPorCapim, valorFatura, type MaquinasCapim, type NotaPorCapim, type ParteCapim } from './fretePorCapim';
import type { DadosCustos } from './dados';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (am: string) => `${MESES[Number(am.slice(5, 7)) - 1]} de ${am.slice(0, 4)}`;
const pct = (v: number, total: number) => (total > 0 ? `${fmt((v / total) * 100, 1)}%` : '—');
const cargasTexto = (n: number) => (Number.isInteger(n) ? String(n) : fmt(n, 1));

/** "4 · CRY4H95" */
function caminhaoDe(dados: DadosCustos, placa: string): string {
  return placa
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const n = dados.veiculos.find((v) => normalizarPlaca(v.placa) === normalizarPlaca(p))?.numero;
      return n != null ? `${n} · ${p}` : p;
    })
    .join(', ');
}

/**
 * Centro de custo dos fretes por capim (Mombaça, Miyagi…): quanto de cada nota cabe a cada capim, pelo capim
 * do talhão das cargas que a nota paga. Só para controle interno.
 */
export function CentroCusto({ dados }: { dados: DadosCustos }) {
  const centro = useMemo(() => centroDeCusto(dados), [dados]);
  const meses = useMemo(() => [...new Set(centro.notas.map((n) => n.pagamento.periodo.de.slice(0, 7)))].sort().reverse(), [centro]);
  const [mes, setMes] = useState('');
  const [gerando, setGerando] = useState(false);
  const notas = mes ? centro.notas.filter((n) => n.pagamento.periodo.de.startsWith(mes)) : centro.notas;
  const totais = totaisPorCapim(notas);
  const capins = totais.map((t) => t.capim);
  const totalNotas = totais.reduce((s, t) => s + t.valor, 0);
  const totalFrete = totais.reduce((s, t) => s + t.frete, 0);
  const totalT = totais.reduce((s, t) => s + t.toneladas, 0);
  const hj = hoje();
  const faturas = useMemo(
    () => faturasMaquinas(dados.talhoes, dados.cargas, dados.coletas, amostrasPorColeta(dados.amostras), dados.amostrasColheita, dados.maquinas, hj),
    [dados, hj],
  );
  const maquinas = maquinasPorCapim(faturas);

  async function baixar() {
    setGerando(true);
    try {
      await baixarCentroXlsx(dados, notas, totais, faturas, mes ? nomeMes(mes) : 'todas as notas');
    } finally {
      setGerando(false);
    }
  }

  return (
    <>
    <section className="cartao centro-custo">
      <div className="cabecalho">
        <h2>Centro de custo por capim</h2>
        <button onClick={baixar} disabled={gerando || (!notas.length && !faturas.length)}>{gerando ? 'Gerando…' : 'Excel'}</button>
      </div>
      <p className="dica">
        Só para o nosso controle (não vai para os motoristas). <strong>Fretes:</strong> o valor de cada nota é dividido entre os capins na proporção do frete das cargas que ela paga, pelo capim
        do talhão de cada carga (o do cadastro de Talhões). Diesel, descontos e acertos da nota entram na mesma proporção.
      </p>
      <h3>Fretes dos caminhões</h3>
      <div className="campos-periodo">
        <label>
          Notas com cargas de
          <select value={mes} onChange={(e) => setMes(e.target.value)}>
            <option value="">todos os meses</option>
            {meses.map((m) => <option key={m} value={m}>{nomeMes(m)}</option>)}
          </select>
        </label>
      </div>

      {!notas.length ? (
        <p className="vazio">Nenhuma nota ainda.</p>
      ) : (
        <>
          <div className="rolagem-x">
            <table className="tabela compacta resumo-capim">
              <thead><tr><th>Capim</th><th className="n">Cargas</th><th className="n">Toneladas</th><th className="n">Frete das cargas</th><th className="n">Valor das notas</th><th className="n">%</th></tr></thead>
              <tbody>
                {totais.map((t) => (
                  <tr key={t.capim}>
                    <td><strong>{t.capim}</strong></td>
                    <td className="n">{cargasTexto(t.cargas)}</td>
                    <td className="n">{fmt(t.toneladas, 1)} t</td>
                    <td className="n">{real(t.frete)}</td>
                    <td className="n"><strong>{real(t.valor)}</strong></td>
                    <td className="n">{pct(t.valor, totalNotas)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td>Total</td><td /><td className="n">{fmt(totalT, 1)} t</td><td className="n">{real(totalFrete)}</td><td className="n">{real(totalNotas)}</td><td /></tr></tfoot>
            </table>
          </div>

          <h3>Por nota</h3>
          <div className="rolagem-x">
            <table className="tabela compacta notas-capim">
              <thead>
                <tr>
                  <th>Motorista</th><th>Cargas de</th><th>Nota</th><th className="n">Valor da nota</th>
                  {capins.map((c) => <th key={c} className="n">{c}</th>)}
                </tr>
              </thead>
              <tbody>
                {notas.map((n) => <LinhaNota key={n.pagamento.id} dados={dados} n={n} capins={capins} />)}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>Total</td>
                  <td className="n">{real(totalNotas)}</td>
                  {totais.map((t) => <td key={t.capim} className="n">{real(t.valor)}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {centro.aFechar.length > 0 && (
        <>
          <h3>Cargas ainda sem nota</h3>
          <p className="dica">Frete das cargas transportadas que ainda não entraram em nenhuma nota (entram no próximo fechamento).</p>
          <table className="tabela compacta resumo-capim">
            <thead><tr><th>Capim</th><th className="n">Cargas</th><th className="n">Toneladas</th><th className="n">Frete</th></tr></thead>
            <tbody>
              {centro.aFechar.map((t) => (
                <tr key={t.capim}><td><strong>{t.capim}</strong></td><td className="n">{cargasTexto(t.cargas)}</td><td className="n">{fmt(t.toneladas, 1)} t</td><td className="n">{real(t.frete)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
    <MaquinasPorCapim faturas={faturas} totais={maquinas} fretes={mes ? null : totais} />
    </>
  );
}

function LinhaNota({ dados, n, capins }: { dados: DadosCustos; n: NotaPorCapim; capins: string[] }) {
  const p = n.pagamento;
  const de = (c: string) => n.partes.find((x) => x.capim === c);
  return (
    <tr>
      <td><strong>{n.titular}</strong> <span className="mudo"><small>{caminhaoDe(dados, p.placa)}</small></span></td>
      <td>{fmtData(p.periodo.de).slice(0, 5)} a {fmtData(p.periodo.ate)}</td>
      <td>{p.notaFiscal?.numero ? `nº ${p.notaFiscal.numero}` : '—'} <span className="mudo"><small>{situacaoDaNota(p)}</small></span></td>
      <td className="n"><strong>{real(n.valorNota)}</strong></td>
      {capins.map((c) => {
        const x = de(c);
        return (
          <td key={c} className="n">
            {x ? <>{real(x.valor)}{x.toneladas > 0 && <div className="mudo"><small>{fmt(x.toneladas, 1)} t · {pct(x.frete, n.frete)}</small></div>}</> : <span className="mudo">—</span>}
          </td>
        );
      })}
    </tr>
  );
}

/** Máquinas da colheita por capim (a fatura é por talhão) e, sem filtro de mês, o total com os fretes. */
function MaquinasPorCapim({ faturas, totais, fretes }: { faturas: FaturaMaquinas[]; totais: MaquinasCapim[]; fretes: ParteCapim[] | null }) {
  const [aberto, setAberto] = useState(false);
  if (!faturas.length) return null;
  const soma = (k: keyof Omit<MaquinasCapim, 'capim'>) => totais.reduce((s, x) => s + x[k], 0);
  const total = soma('valor');
  // fretes + máquinas por capim
  const capins = [...new Set([...(fretes ?? []).map((x) => x.capim), ...totais.map((x) => x.capim)])].sort(compararCapins);
  const geral = capins.map((c) => {
    const fr = fretes?.find((x) => x.capim === c)?.valor ?? 0;
    const mq = totais.find((x) => x.capim === c)?.valor ?? 0;
    return { capim: c, fretes: fr, maquinas: mq, total: fr + mq };
  });
  const totalGeral = geral.reduce((s, x) => s + x.total, 0);
  const ordenadas = [...faturas].sort((a, b) => compararCapins(capimDoTalhao(a.talhao), capimDoTalhao(b.talhao)) || a.talhao.nome.localeCompare(b.talhao.nome, 'pt-BR', { numeric: true }));
  return (
    <>
      <section className="cartao centro-custo">
        <h3>Máquinas da colheita</h3>
        <p className="dica">A fatura das máquinas é por talhão: vai inteira para o capim do talhão. Fatura paga conta pelo valor pago; as outras pelo calculado (a dos talhões em colheita ainda cresce).</p>
        <div className="rolagem-x">
          <table className="tabela compacta resumo-capim">
            <thead><tr><th>Capim</th><th className="n">Talhões</th><th className="n">Área colhida</th><th className="n">Colheita</th><th className="n">Compactação</th><th className="n">Total</th><th className="n">%</th></tr></thead>
            <tbody>
              {totais.map((x) => (
                <tr key={x.capim}>
                  <td>
                    <strong>{x.capim}</strong>
                    <small className="mudo bloco">
                      {[x.pago && `pago ${real(x.pago)}`, x.aPagar && `a pagar ${real(x.aPagar)}`, x.emColheita && `em colheita ${real(x.emColheita)}`].filter(Boolean).join(' · ')}
                    </small>
                  </td>
                  <td className="n">{x.talhoes}</td>
                  <td className="n">{fmt(x.areaHa, 1)} ha</td>
                  <td className="n">{real(x.colheita)}</td>
                  <td className="n">{real(x.compactacao)}</td>
                  <td className="n"><strong>{real(x.valor)}</strong></td>
                  <td className="n">{pct(x.valor, total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td>Total</td><td className="n">{soma('talhoes')}</td><td className="n">{fmt(soma('areaHa'), 1)} ha</td><td className="n">{real(soma('colheita'))}</td><td className="n">{real(soma('compactacao'))}</td><td className="n">{real(total)}</td><td /></tr></tfoot>
          </table>
        </div>
        <button className="link" onClick={() => setAberto(!aberto)}>{aberto ? 'esconder os talhões' : 'ver por talhão'}</button>
        {aberto && (
          <div className="rolagem-x">
            <table className="tabela compacta resumo-capim">
              <thead><tr><th>Talhão</th><th>Capim</th><th className="n">Área</th><th>Situação</th><th className="n">Valor</th></tr></thead>
              <tbody>
                {ordenadas.map((f) => (
                  <tr key={f.talhao.id}>
                    <td>{f.talhao.nome}</td>
                    <td>{capimDoTalhao(f.talhao)}</td>
                    <td className="n">{f.areaHa == null ? '—' : `${fmt(f.areaHa, 1)} ha`}</td>
                    <td>{f.situacao === 'paga' ? 'paga' : f.situacao === 'em colheita' ? 'em colheita' : 'a pagar'}</td>
                    <td className="n">{real(valorFatura(f))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {fretes && (
        <section className="cartao centro-custo">
          <h3>Total por capim (fretes + máquinas)</h3>
          <div className="rolagem-x">
            <table className="tabela compacta resumo-capim">
              <thead><tr><th>Capim</th><th className="n">Fretes (notas)</th><th className="n">Máquinas</th><th className="n">Total</th><th className="n">%</th></tr></thead>
              <tbody>
                {geral.map((x) => (
                  <tr key={x.capim}><td><strong>{x.capim}</strong></td><td className="n">{real(x.fretes)}</td><td className="n">{real(x.maquinas)}</td><td className="n"><strong>{real(x.total)}</strong></td><td className="n">{pct(x.total, totalGeral)}</td></tr>
                ))}
              </tbody>
              <tfoot><tr><td>Total</td><td className="n">{real(geral.reduce((s, x) => s + x.fretes, 0))}</td><td className="n">{real(total)}</td><td className="n">{real(totalGeral)}</td><td /></tr></tfoot>
            </table>
          </div>
          <p className="dica">Fretes: só o que já está em nota (as cargas ainda sem nota ficam de fora).</p>
        </section>
      )}
    </>
  );
}

// ---- Excel ----

const VERDE_X = 'FF2F6B3A';
const FUNDO_TOTAL = 'FFE8F3D6';
const MOEDA = '"R$" #,##0.00';
const diaExcel = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`);

async function gerarCentroXlsx(dados: DadosCustos, notas: NotaPorCapim[], totais: ParteCapim[], faturas: FaturaMaquinas[], quais: string): Promise<ArrayBuffer> {
  const { Workbook } = (await carregarModulo(() => import('exceljs'))).default;
  const wb: ExcelJS.Workbook = new Workbook();
  wb.creator = 'Silagem MS';
  const fonte = (cel: ExcelJS.Cell, extra: Partial<ExcelJS.Font> = {}) => (cel.font = { name: 'Arial', size: 10, ...extra });
  const cabecalho = (ws: ExcelJS.Worksheet, linha: number, titulos: string[]) => {
    const row = ws.getRow(linha);
    row.values = titulos;
    row.height = 30;
    row.eachCell((cel) => {
      fonte(cel, { bold: true, color: { argb: 'FFFFFFFF' } });
      cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE_X } };
      cel.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
  };
  const titulo = (ws: ExcelJS.Worksheet, texto: string) => {
    ws.getCell('A1').value = texto;
    fonte(ws.getCell('A1'), { bold: true, size: 13 });
    ws.getCell('A2').value = `Fonte: Silagem MS (cargas pesadas na balança e notas de frete do app de custos), ${quais}, gerado em ${fmtData(hoje())}. O valor de cada nota é dividido entre os capins na proporção do frete das cargas que ela paga (capim do talhão no cadastro); diesel, descontos e acertos entram na mesma proporção.`;
    fonte(ws.getCell('A2'), { italic: true, color: { argb: 'FF666666' } });
  };
  const rodape = (row: ExcelJS.Row) =>
    row.eachCell((cel) => {
      fonte(cel, { bold: true });
      cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_TOTAL } };
    });

  // 1. Resumo por capim (fórmulas sobre a aba Por nota, que vem depois)
  const ult = 4 + notas.reduce((s, n) => s + n.partes.length, 0);
  const ws = wb.addWorksheet('Por capim', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = [20, 10, 12, 18, 18, 10].map((width) => ({ width }));
  titulo(ws, 'Fretes por capim — resumo');
  cabecalho(ws, 4, ['Capim', 'Cargas', 'Toneladas', 'Frete das cargas (R$)', 'Valor das notas (R$)', '%']);
  // os capins dos fretes e também os que só têm máquinas
  const soMaquinas = [...new Set(faturas.map((fa) => capimDoTalhao(fa.talhao)))].filter((c) => !totais.some((x) => x.capim === c));
  const capins = [...totais, ...soMaquinas.map((capim) => ({ capim, cargas: 0, toneladas: 0, frete: 0, valor: 0 }))].sort((a, b) => compararCapins(a.capim, b.capim));
  const fimR = 4 + capins.length;
  capins.forEach((t, i) => {
    const l = 5 + i;
    const se = (col: string) => ({ formula: `SUMIF('Por nota'!$H$5:$H$${ult},$A${l},'Por nota'!${col}$5:${col}$${ult})` });
    const row = ws.getRow(l);
    row.values = [t.capim, { ...se('I'), result: t.cargas }, { ...se('J'), result: t.toneladas }, { ...se('K'), result: t.frete }, { ...se('L'), result: t.valor }, { formula: `IF($E$${fimR + 1}=0,0,E${l}/$E$${fimR + 1})` }];
    row.eachCell({ includeEmpty: true }, (cel) => fonte(cel));
  });
  const totC = ws.getRow(fimR + 1);
  totC.values = ['Total', { formula: `SUM(B5:B${fimR})` }, { formula: `SUM(C5:C${fimR})` }, { formula: `SUM(D5:D${fimR})` }, { formula: `SUM(E5:E${fimR})` }, null];
  rodape(totC);
  ws.getColumn('B').numFmt = '#,##0.##';
  ws.getColumn('C').numFmt = '#,##0.0';
  for (const c of ['D', 'E']) ws.getColumn(c).numFmt = MOEDA;
  ws.getColumn('F').numFmt = '0.0%';
  // 2. Por nota e capim (uma linha por capim de cada nota: serve para tabela dinâmica)
  const wn = wb.addWorksheet('Por nota', { views: [{ state: 'frozen', ySplit: 4 }] });
  wn.columns = [26, 18, 12, 12, 12, 16, 14, 16, 10, 12, 14, 14].map((width) => ({ width }));
  titulo(wn, 'Fretes por capim — por nota');
  cabecalho(wn, 4, ['Motorista (titular)', 'Caminhão', 'Cargas de', 'Cargas até', 'Nº da nota', 'Situação', 'Valor da nota (R$)', 'Capim', 'Cargas', 'Toneladas', 'Frete das cargas (R$)', 'Valor do capim (R$)']);
  let r = 5;
  for (const n of notas) {
    for (const x of n.partes) {
      const row = wn.getRow(r++);
      row.values = [
        n.titular,
        caminhaoDe(dados, n.pagamento.placa),
        diaExcel(n.pagamento.periodo.de),
        diaExcel(n.pagamento.periodo.ate),
        n.pagamento.notaFiscal?.numero || null,
        situacaoDaNota(n.pagamento),
        n.valorNota,
        x.capim,
        x.cargas,
        x.toneladas,
        x.frete,
        x.valor,
      ];
      row.eachCell({ includeEmpty: true }, (cel) => fonte(cel));
    }
  }
  const tot = wn.getRow(r);
  tot.values = ['Todos', null, null, null, null, null, null, null, { formula: `SUM(I5:I${ult})` }, { formula: `SUM(J5:J${ult})` }, { formula: `SUM(K5:K${ult})` }, { formula: `SUM(L5:L${ult})` }];
  rodape(tot);
  for (const c of ['C', 'D']) wn.getColumn(c).numFmt = 'dd/mm/yyyy';
  wn.getColumn('I').numFmt = '#,##0.##';
  wn.getColumn('J').numFmt = '#,##0.0';
  for (const c of ['G', 'K', 'L']) wn.getColumn(c).numFmt = MOEDA;
  wn.autoFilter = { from: 'A4', to: `L${ult}` };

  // 3. Máquinas por talhão (com o capim)
  const wm = wb.addWorksheet('Máquinas', { views: [{ state: 'frozen', ySplit: 4 }] });
  wm.columns = [26, 16, 14, 14, 14, 14, 14, 14].map((width) => ({ width }));
  wm.getCell('A1').value = 'Máquinas da colheita por capim — por talhão';
  fonte(wm.getCell('A1'), { bold: true, size: 13 });
  wm.getCell('A2').value = `Fonte: Silagem MS (área colhida dos talhões e formas de colher do app de custos), gerado em ${fmtData(hoje())}. Fatura paga pelo valor pago; as outras pelo calculado. Todos os talhões (sem filtro de mês).`;
  fonte(wm.getCell('A2'), { italic: true, color: { argb: 'FF666666' } });
  cabecalho(wm, 4, ['Talhão', 'Capim', 'Área colhida (ha)', 'Situação', 'Colheita (R$)', 'Compactação (R$)', 'Calculado (R$)', 'Valor (R$)']);
  const fats = [...faturas].sort((a, b) => compararCapins(capimDoTalhao(a.talhao), capimDoTalhao(b.talhao)) || a.talhao.nome.localeCompare(b.talhao.nome, 'pt-BR', { numeric: true }));
  fats.forEach((fa, i) => {
    const row = wm.getRow(5 + i);
    row.values = [fa.talhao.nome, capimDoTalhao(fa.talhao), fa.areaHa, fa.situacao === 'paga' ? 'paga' : fa.situacao === 'em colheita' ? 'em colheita' : 'a pagar', fa.colheita, fa.compactacao, fa.total, valorFatura(fa)];
    row.eachCell({ includeEmpty: true }, (cel) => fonte(cel));
  });
  const ultM = 4 + fats.length;
  const totM = wm.getRow(ultM + 1);
  totM.values = ['Todos', null, { formula: `SUM(C5:C${ultM})` }, null, { formula: `SUM(E5:E${ultM})` }, { formula: `SUM(F5:F${ultM})` }, { formula: `SUM(G5:G${ultM})` }, { formula: `SUM(H5:H${ultM})` }];
  rodape(totM);
  wm.getColumn('C').numFmt = '#,##0.00';
  for (const c of ['E', 'F', 'G', 'H']) wm.getColumn(c).numFmt = MOEDA;
  if (fats.length) wm.autoFilter = { from: 'A4', to: `H${ultM}` };
  // máquinas no resumo por capim (coluna G), pelo capim da aba Máquinas
  ws.getCell('G4').value = 'Máquinas (R$)';
  ws.getCell('H4').value = 'Fretes + máquinas (R$)';
  for (const c of ['G4', 'H4']) {
    fonte(ws.getCell(c), { bold: true, color: { argb: 'FFFFFFFF' } });
    ws.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE_X } };
    ws.getCell(c).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  }
  ws.getColumn('G').width = 16;
  ws.getColumn('H').width = 18;
  for (let l = 5; l <= fimR; l++) {
    ws.getCell(`G${l}`).value = { formula: `SUMIF('Máquinas'!$B$5:$B$${Math.max(5, ultM)},$A${l},'Máquinas'!$H$5:$H$${Math.max(5, ultM)})` };
    ws.getCell(`H${l}`).value = { formula: `E${l}+G${l}` };
    for (const c of ['G', 'H']) fonte(ws.getCell(`${c}${l}`));
  }
  ws.getCell(`G${fimR + 1}`).value = { formula: `SUM(G5:G${fimR})` };
  ws.getCell(`H${fimR + 1}`).value = { formula: `SUM(H5:H${fimR})` };
  for (const c of ['G', 'H']) {
    fonte(ws.getCell(`${c}${fimR + 1}`), { bold: true });
    ws.getCell(`${c}${fimR + 1}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_TOTAL } };
    ws.getColumn(c).numFmt = MOEDA;
  }

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

async function baixarCentroXlsx(dados: DadosCustos, notas: NotaPorCapim[], totais: ParteCapim[], faturas: FaturaMaquinas[], quais: string) {
  const buf = await gerarCentroXlsx(dados, notas, totais, faturas, quais);
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Fretes por capim ${hoje()}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
