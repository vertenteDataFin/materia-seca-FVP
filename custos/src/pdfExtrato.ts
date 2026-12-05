import { carregarModulo } from '../../src/carregarModulo';
import type { Extrato } from '../../src/extratoFrete';
import { fmtData, hoje } from '../../src/util';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ton = (v: number, casas = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const dataHora = (iso: string) => `${fmtData(iso.slice(0, 10)).slice(0, 5)} ${iso.slice(11, 16)}`;
const VERDE: [number, number, number] = [47, 107, 58];

type Doc = InstanceType<(typeof import('jspdf'))['jsPDF']>;
type AutoTable = (typeof import('jspdf-autotable'))['default'];

/** Escreve o extrato de um motorista a partir da página atual. */
function escreverExtrato(doc: Doc, autoTable: AutoTable, e: Extrato) {
  const largura = doc.internal.pageSize.getWidth();
  let y = 16;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(`Extrato de frete — ${e.motorista}`, 14, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(90);
  doc.text(
    `Colheita de silagem · cargas de ${fmtData(e.periodo.de)} a ${fmtData(e.periodo.ate)} · caminhão ${e.placas.join(', ') || '—'} · emitido em ${fmtData(hoje())}`,
    14,
    y,
  );
  doc.setTextColor(0);
  y += 4;

  // resumo por talhão
  autoTable(doc, {
    startY: y + 2,
    head: [['Talhão', 'Trecho até as trincheiras', 'R$/t', 'Cargas', 'Toneladas', 'Frete']],
    body: e.porTalhao.map((l) => [l.talhao, l.trecho, real(l.valorPorT), String(l.cargas), ton(l.toneladas), real(l.valor)]),
    foot: [['Total', '', '', String(e.cargas.length), ton(e.toneladas), real(e.freteDevido)]],
    styles: { fontSize: 9, cellPadding: 1.6 },
    headStyles: { fillColor: VERDE },
    footStyles: { fillColor: [232, 243, 214], textColor: 20, fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  // conta do pagamento
  const linhas: [string, string][] = [['Frete das cargas do período', real(e.freteDevido)]];
  if (e.diesel) linhas.push(['(-) Diesel', `- ${real(e.diesel)}`]);
  for (const a of e.acertos) {
    linhas.push([
      a.aplicado >= 0 ? `(-) Desconto: pago a mais no pagamento de ${fmtData(a.pagamento.pagoEm)}` : `(+) Acréscimo: pago a menos no pagamento de ${fmtData(a.pagamento.pagoEm)}`,
      a.aplicado >= 0 ? `- ${real(a.aplicado)}` : `+ ${real(-a.aplicado)}`,
    ]);
  }
  linhas.push(['Valor a pagar', real(e.aPagar)]);
  autoTable(doc, {
    startY: y,
    body: linhas,
    theme: 'plain',
    styles: { fontSize: 10, cellPadding: 1.4 },
    columnStyles: { 0: { cellWidth: largura - 28 - 40 }, 1: { halign: 'right', cellWidth: 40 } },
    didParseCell: (h) => {
      if (h.row.index === linhas.length - 1) {
        h.cell.styles.fontStyle = 'bold';
        h.cell.styles.fontSize = 11.5;
        h.cell.styles.lineWidth = { top: 0.3 };
        h.cell.styles.lineColor = 60;
      }
    },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

  // motivo de cada acerto, por extenso
  if (e.acertos.length || e.saldoParaProximo) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Por que há desconto ou acréscimo', 14, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const texto = (t: string) => {
      const partes = doc.splitTextToSize(t, largura - 28) as string[];
      if (y + partes.length * 4.2 > doc.internal.pageSize.getHeight() - 12) {
        doc.addPage();
        y = 16;
      }
      doc.text(partes, 14, y);
      y += partes.length * 4.2 + 2;
    };
    for (const a of e.acertos) {
      texto(a.motivo);
      if (a.restante) texto(`   Neste pagamento entram ${real(a.aplicado)}; os ${real(a.restante)} restantes serão descontados no próximo pagamento.`);
    }
  }

  // cargas
  autoTable(doc, {
    startY: y + 2,
    head: [['Saída', 'Romaneio', 'Caminhão', 'Talhão', 'Toneladas', 'R$/t', 'Frete']],
    body: e.cargas.map((c) => [dataHora(c.saidaEm), c.romaneio || '—', c.placa, c.talhao, ton(c.toneladas), real(c.valorPorT), real(c.valor)]),
    styles: { fontSize: 8.5, cellPadding: 1.2 },
    headStyles: { fillColor: VERDE },
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    margin: { left: 14, right: 14 },
  });
}

/** Gera o PDF com o extrato de um ou mais motoristas (um por página) e baixa. */
export async function baixarExtratosPdf(extratos: Extrato[], nomeArquivo: string) {
  const [{ jsPDF }, { default: autoTable }] = await carregarModulo(() => Promise.all([import('jspdf'), import('jspdf-autotable')]));
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  extratos.forEach((e, i) => {
    if (i > 0) doc.addPage();
    escreverExtrato(doc, autoTable, e);
  });
  const paginas = doc.getNumberOfPages();
  for (let p = 1; p <= paginas; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Custos da colheita · Fazenda Vertente · página ${p} de ${paginas}`, 14, doc.internal.pageSize.getHeight() - 7);
  }
  doc.save(nomeArquivo);
}
