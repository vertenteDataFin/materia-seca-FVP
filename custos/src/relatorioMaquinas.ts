import type ExcelJS from 'exceljs';
import { carregarModulo } from '../../src/carregarModulo';
import {
  COMPACTACAO_POR_HA,
  DIAS_PAGAMENTO,
  FORMAS_COLHER,
  PCT_COLHEDORA_PADRAO,
  PRESTADOR_MAQUINAS,
  type DiaMaquinas,
  type FaturaMaquinas,
  type TotaisMaquinas,
} from '../../src/custoMaquinas';
import { fmtData, hoje } from '../../src/util';

/**
 * Relatório das máquinas da colheita (Cottica & Grisuk): resumo por talhão (área, situação, colheita,
 * compactação, total) e o detalhe de cada dia (massa verde, área, forma de colher, valores), em PDF e Excel.
 */

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v: number, casas: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const curta = (iso: string) => fmtData(iso).slice(0, 5);

export function textoSituacao(f: FaturaMaquinas): string {
  if (f.situacao === 'paga') return `paga em ${fmtData(f.paga!.data)}`;
  if (f.situacao === 'em colheita') return 'em colheita';
  if (f.situacao === 'vencida') return `venceu em ${fmtData(f.vencimento!)}`;
  return `pagar em ${fmtData(f.vencimento!)}`;
}

export function textoForma(d: DiaMaquinas): string {
  if (!d.forma) return 'a definir';
  if (d.forma === 'ambas') return `As duas maneiras (${num(d.pctColhedora ?? PCT_COLHEDORA_PADRAO, 0)}% só colhedora)`;
  return FORMAS_COLHER.find((x) => x.forma === d.forma)?.rotulo ?? d.forma;
}

const periodo = (f: FaturaMaquinas) =>
  f.dias.length ? `${curta(f.dias[0].dia)}${f.dias.length > 1 ? ` a ${curta(f.dias[f.dias.length - 1].dia)}` : ''}` : '—';

const precos = () =>
  `${FORMAS_COLHER.map((x) => `${x.rotulo.toLowerCase()} ${real(x.porHa)}/ha`).join('; ')}; compactação com trator ${real(COMPACTACAO_POR_HA)}/ha nos dias em que o trator trabalhou. Pagamento ${DIAS_PAGAMENTO} dias depois do fim da colheita do talhão.`;

const nomeArquivo = (ext: string) => `Maquinas ${PRESTADOR_MAQUINAS.replace(/[^\w ]/g, '').replace(/\s+/g, ' ')} ${hoje()}.${ext}`;

// ---- PDF ----

const VERDE: [number, number, number] = [47, 107, 58];
const VERMELHO: [number, number, number] = [192, 57, 43];

/** Gera o PDF (o documento do jsPDF). */
export async function gerarMaquinasPdf(faturas: FaturaMaquinas[], tot: TotaisMaquinas) {
  const [{ jsPDF }, { default: autoTable }] = await carregarModulo(() => Promise.all([import('jspdf'), import('jspdf-autotable')]));
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const largura = doc.internal.pageSize.getWidth();
  const altura = doc.internal.pageSize.getHeight();
  const fim = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  let y = 16;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(`Máquinas da colheita — ${PRESTADOR_MAQUINAS}`, 14, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90);
  const p = doc.splitTextToSize(`Emitido em ${fmtData(hoje())}. Por hectare colhido, conforme a forma de colher de cada dia: ${precos()}`, largura - 28) as string[];
  doc.text(p, 14, y);
  y += p.length * 4 + 2;
  doc.setTextColor(0);

  // totais
  const totalGeral = faturas.reduce((s, f) => s + f.total, 0);
  autoTable(doc, {
    startY: y,
    head: [['Área colhida', 'Faturado a pagar', 'Vencido', 'Em colheita (a faturar)', 'Pago', 'Total']],
    body: [[`${num(tot.areaHa, 1)} ha`, real(tot.aPagar), real(tot.vencido), real(tot.emColheita), real(tot.pago), real(totalGeral)]],
    theme: 'grid',
    styles: { fontSize: 9.5, cellPadding: 1.8, halign: 'center' },
    headStyles: { fillColor: [247, 249, 245], textColor: 70, fontStyle: 'normal', fontSize: 8 },
    bodyStyles: { fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = fim() + 4;
  const semForma = faturas.reduce((s, f) => s + f.semForma, 0);
  if (semForma) {
    doc.setFontSize(8.5);
    doc.setTextColor(...VERMELHO);
    doc.text(`${semForma} ${semForma === 1 ? 'dia' : 'dias'} de colheita sem a forma de colher: até informar, esses dias só contam a compactação.`, 14, y + 1);
    doc.setTextColor(0);
    y += 5;
  }

  // resumo por talhão
  autoTable(doc, {
    startY: y,
    head: [['Talhão', 'Período', 'Dias', 'Área', 'Situação', 'Colheita', 'Compactação', 'Total']],
    body: faturas.map((f) => [
      f.talhao.nome + (f.semForma ? `\n${f.semForma} sem forma de colher` : ''),
      periodo(f),
      String(f.dias.length),
      f.areaHa == null ? '—' : `${num(f.areaHa, 1)} ha${f.finalizada ? '' : `\nde ${num(f.talhao.areaHa, 1)} ha`}`,
      textoSituacao(f),
      real(f.colheita),
      real(f.compactacao),
      real(f.total),
    ]),
    foot: [['Todos', '', String(faturas.reduce((s, f) => s + f.dias.length, 0)), `${num(tot.areaHa, 1)} ha`, '',
      real(faturas.reduce((s, f) => s + f.colheita, 0)), real(faturas.reduce((s, f) => s + f.compactacao, 0)), real(totalGeral)]],
    styles: { fontSize: 8.5, cellPadding: 1.5 },
    headStyles: { fillColor: VERDE },
    footStyles: { fillColor: [232, 243, 214], textColor: 20, fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right', fontStyle: 'bold' } },
    didParseCell: (h) => {
      if ([2, 3, 5, 6, 7].includes(h.column.index)) h.cell.styles.halign = 'right';
      if (h.section !== 'body') return;
      const f = faturas[h.row.index];
      if (h.column.index === 4 && f?.situacao === 'vencida') h.cell.styles.textColor = VERMELHO;
      if (h.column.index === 4 && f?.situacao === 'paga') h.cell.styles.textColor = VERDE;
    },
    margin: { left: 14, right: 14 },
  });
  y = fim() + 8;

  // detalhe de cada talhão
  for (const f of faturas) {
    if (y > altura - 50) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(f.talhao.nome, 14, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(90);
    const linha = [
      `${periodo(f)} · ${f.dias.length} ${f.dias.length === 1 ? 'dia' : 'dias'}`,
      textoSituacao(f),
      f.finalizada ? `colheita finalizada em ${fmtData(f.fim!)}` : 'colheita em andamento (área estimada)',
      f.paga ? `pago ${real(f.paga.valor)}${f.paga.nota ? ` · nota ${f.paga.nota}` : ''}` : '',
    ].filter(Boolean).join(' · ');
    doc.text(linha, 14, y + 4.5);
    doc.setTextColor(0);
    autoTable(doc, {
      startY: y + 7,
      head: [['Dia', 'Massa verde', 'Área', 'Forma de colher', 'Colheita', 'Compactação']],
      body: f.dias.map((d) => [
        `${curta(d.dia)}`,
        `${num(d.t, 1)} t`,
        `${num(d.ha, 2)} ha`,
        textoForma(d),
        d.colheita == null ? '—' : real(d.colheita),
        d.trator ? real(d.compactacao) : 'sem trator',
      ]),
      foot: [['Total', `${num(f.dias.reduce((s, d) => s + d.t, 0), 1)} t`, f.areaHa == null ? '—' : `${num(f.areaHa, 2)} ha`, `Fatura: ${real(f.total)}`, real(f.colheita), real(f.compactacao)]],
      styles: { fontSize: 8, cellPadding: 1.2 },
      headStyles: { fillColor: VERDE },
      footStyles: { fillColor: [232, 243, 214], textColor: 20, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
      didParseCell: (h) => {
        if ([1, 2, 4, 5].includes(h.column.index)) h.cell.styles.halign = 'right';
        if (h.section === 'body' && h.column.index === 3 && !f.dias[h.row.index]?.forma) h.cell.styles.textColor = VERMELHO;
      },
      margin: { left: 14, right: 14 },
    });
    y = fim() + 8;
  }

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Custos da colheita · Máquinas · Fazenda Vertente · página ${i} de ${paginas}`, 14, altura - 7);
  }
  return doc;
}

export async function baixarMaquinasPdf(faturas: FaturaMaquinas[], tot: TotaisMaquinas) {
  (await gerarMaquinasPdf(faturas, tot)).save(nomeArquivo('pdf'));
}

// ---- Excel ----

const VERDE_X = 'FF2F6B3A';
const FUNDO_TOTAL = 'FFE8F3D6';
const MOEDA = '"R$" #,##0.00';

function diaExcel(iso: string): Date {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

/** Gera o .xlsx (conteúdo do arquivo): abas Por talhão e Por dia. */
export async function gerarMaquinasXlsx(faturas: FaturaMaquinas[]): Promise<ArrayBuffer> {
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
    ws.getCell('A2').value = `Fonte: Silagem MS (cargas pesadas da balança e área colhida dos talhões), gerado em ${fmtData(hoje())}. ${precos()}`;
    fonte(ws.getCell('A2'), { italic: true, color: { argb: 'FF666666' } });
  };
  const rodape = (row: ExcelJS.Row) =>
    row.eachCell((cel) => {
      fonte(cel, { bold: true });
      cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_TOTAL } };
    });

  // 1. Resumo por talhão
  const ws = wb.addWorksheet('Por talhão', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = [26, 12, 12, 7, 12, 12, 20, 12, 14, 14, 14, 12, 14, 14, 16, 18].map((width) => ({ width }));
  titulo(ws, `Máquinas da colheita — ${PRESTADOR_MAQUINAS}`);
  cabecalho(ws, 4, ['Talhão', 'Início', 'Fim', 'Dias', 'Área colhida (ha)', 'Área do talhão (ha)', 'Situação', 'Vencimento', 'Colheita (R$)', 'Compactação (R$)', 'Total (R$)', 'Dias sem forma de colher', 'Pago em', 'Valor pago (R$)', 'Nº da nota', 'Colheita do talhão']);
  faturas.forEach((f, i) => {
    const r = 5 + i;
    const row = ws.getRow(r);
    row.values = [
      f.talhao.nome,
      f.dias.length ? diaExcel(f.dias[0].dia) : null,
      f.dias.length ? diaExcel(f.dias[f.dias.length - 1].dia) : null,
      f.dias.length,
      f.areaHa,
      f.talhao.areaHa,
      textoSituacao(f),
      f.vencimento ? diaExcel(f.vencimento) : null,
      f.colheita,
      f.compactacao,
      { formula: `I${r}+J${r}`, result: f.total },
      f.semForma || null,
      f.paga ? diaExcel(f.paga.data) : null,
      f.paga?.valor ?? null,
      f.paga?.nota ?? null,
      f.finalizada ? 'finalizada' : 'em andamento (área estimada)',
    ];
    row.eachCell({ includeEmpty: true }, (cel) => fonte(cel));
    if (f.situacao === 'vencida') fonte(row.getCell(7), { color: { argb: 'FFC0392B' }, bold: true });
    if (f.semForma) fonte(row.getCell(12), { color: { argb: 'FFC0392B' } });
  });
  const ult = 4 + faturas.length;
  const tot = ws.getRow(ult + 1);
  tot.values = ['Todos', null, null, { formula: `SUM(D5:D${ult})` }, { formula: `SUM(E5:E${ult})` }, null, null, null,
    { formula: `SUM(I5:I${ult})` }, { formula: `SUM(J5:J${ult})` }, { formula: `SUM(K5:K${ult})` }, { formula: `SUM(L5:L${ult})` }, null, { formula: `SUM(N5:N${ult})` }];
  rodape(tot);
  for (const c of ['B', 'C', 'H', 'M']) ws.getColumn(c).numFmt = 'dd/mm/yyyy';
  for (const c of ['E', 'F']) ws.getColumn(c).numFmt = '#,##0.00';
  for (const c of ['I', 'J', 'K', 'N']) ws.getColumn(c).numFmt = MOEDA;
  ws.autoFilter = { from: 'A4', to: `P${ult}` };

  // 2. Detalhe por dia
  const wd = wb.addWorksheet('Por dia', { views: [{ state: 'frozen', ySplit: 4 }] });
  wd.columns = [26, 12, 14, 12, 38, 14, 12, 14, 14, 14, 14].map((width) => ({ width }));
  titulo(wd, `Máquinas da colheita — ${PRESTADOR_MAQUINAS} — dia a dia`);
  cabecalho(wd, 4, ['Talhão', 'Dia', 'Massa verde (t)', 'Área (ha)', 'Forma de colher', '% só colhedora', 'Trator', 'Colheita (R$)', 'Compactação (R$)', 'Total (R$)', 'Situação da fatura']);
  let r = 5;
  for (const f of faturas) {
    for (const d of f.dias) {
      const row = wd.getRow(r);
      row.values = [
        f.talhao.nome,
        diaExcel(d.dia),
        d.t,
        d.ha,
        textoForma(d),
        d.forma === 'ambas' ? (d.pctColhedora ?? PCT_COLHEDORA_PADRAO) / 100 : null,
        d.trator ? 'sim' : 'não',
        d.colheita,
        d.compactacao,
        { formula: `IF(H${r}="",0,H${r})+I${r}`, result: (d.colheita ?? 0) + d.compactacao },
        textoSituacao(f),
      ];
      row.eachCell({ includeEmpty: true }, (cel) => fonte(cel));
      if (!d.forma) fonte(row.getCell(5), { color: { argb: 'FFC0392B' } });
      r++;
    }
  }
  const ultD = r - 1;
  const totD = wd.getRow(r);
  totD.values = ['Todos', null, { formula: `SUM(C5:C${ultD})` }, { formula: `SUM(D5:D${ultD})` }, null, null, null,
    { formula: `SUM(H5:H${ultD})` }, { formula: `SUM(I5:I${ultD})` }, { formula: `SUM(J5:J${ultD})` }];
  rodape(totD);
  wd.getColumn('B').numFmt = 'dd/mm/yyyy';
  wd.getColumn('C').numFmt = '#,##0.0';
  wd.getColumn('D').numFmt = '#,##0.00';
  wd.getColumn('F').numFmt = '0%';
  for (const c of ['H', 'I', 'J']) wd.getColumn(c).numFmt = MOEDA;
  wd.autoFilter = { from: 'A4', to: `K${ultD}` };

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function baixarMaquinasXlsx(faturas: FaturaMaquinas[]) {
  const buf = await gerarMaquinasXlsx(faturas);
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo('xlsx');
  a.click();
  URL.revokeObjectURL(url);
}
