import { carregarModulo } from '../../src/carregarModulo';
import type { CargaExtrato, DiferencaPagamento, Extrato } from '../../src/extratoFrete';
import type { DadosBancariosMotorista } from './dados';

/** Um motorista no PDF: o extrato, os dados bancários e, se o período já foi pago, o fechamento registrado. */
export interface ItemPdf {
  e: Extrato;
  banco: Partial<DadosBancariosMotorista>;
  /** Pagamentos já feitos do período (um por motorista nos antigos). */
  fechamentos: DiferencaPagamento[];
  /**
   * Lista de cargas desde o início da colheita: as de antes do período (já contempladas em fechamentos anteriores,
   * só para conferência) e as do período, cada uma com o fechamento que a contempla (ex.: "F1 · já paga").
   */
  cargasDesdeInicio?: { c: CargaExtrato; marca: string; anterior: boolean }[];
}
import { fmtData, hoje } from '../../src/util';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ton = (v: number, casas = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const dataHora = (iso: string) => `${fmtData(iso.slice(0, 10)).slice(0, 5)} ${iso.slice(11, 16)}`;
const VERDE: [number, number, number] = [47, 107, 58];

type Doc = InstanceType<(typeof import('jspdf'))['jsPDF']>;
type AutoTable = (typeof import('jspdf-autotable'))['default'];

/** Escreve o extrato de um motorista a partir da página atual. */
function escreverExtrato(doc: Doc, autoTable: AutoTable, { e, banco, fechamentos, cargasDesdeInicio }: ItemPdf) {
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
  if (e.motoristas.length > 1) {
    y += 4.5;
    doc.text(`Motoristas do caminhão: ${e.motoristas.map((m) => `${m.nome} (${ton(m.toneladas, 1)} t)`).join(" · ")}`, 14, y);
  }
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

  const fim = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  for (const x of fechamentos) y = escreverFechamento(doc, autoTable, x, y, fechamentos.length > 1);
  const fechamento = fechamentos.length > 0;
  // conta do pagamento (período já pago: só o fechamento acima)
  const linhas: [string, string][] = fechamento ? [] : [['Frete das cargas do período', real(e.freteDevido)]];
  if (e.diesel) linhas.push(['(-) Diesel', `- ${real(e.diesel)}`]);
  for (const a of e.ajustes) linhas.push([`(${a.tipo === 'desconto' ? '-' : '+'}) ${a.tipo === 'desconto' ? 'Desconto' : 'Acréscimo'}${a.obs ? `: ${a.obs}` : ''}`, `${a.tipo === 'desconto' ? '-' : '+'} ${real(a.valor)}`]);
  for (const a of e.acertos) {
    linhas.push([
      a.aplicado >= 0 ? `(-) Desconto: pago a mais no pagamento de ${fmtData(a.pagamento.pagoEm)}` : `(+) Acréscimo: pago a menos no pagamento de ${fmtData(a.pagamento.pagoEm)}`,
      a.aplicado >= 0 ? `- ${real(a.aplicado)}` : `+ ${real(-a.aplicado)}`,
    ]);
  }
  if (!fechamento && e.ajusteNota) {
    linhas.push(['Valor a pagar (calculado)', real(e.aPagar)]);
    linhas.push([
      e.ajusteNota > 0 ? '(+) Acréscimo: diferença no valor da nota (erro de cálculo)' : '(-) Desconto: diferença no valor da nota (erro de cálculo)',
      e.ajusteNota > 0 ? `+ ${real(e.ajusteNota)}` : `- ${real(-e.ajusteNota)}`,
    ]);
    linhas.push(['Valor da nota', real(Math.round((e.aPagar + e.ajusteNota) * 100) / 100)]);
  } else if (!fechamento) linhas.push(['Valor a pagar', real(e.aPagar)]);
  if (linhas.length) autoTable(doc, {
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
  if (linhas.length) y = fim() + 5;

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

  // dados bancários
  const campos: [string, string | undefined][] = [
    ['Titular da conta', banco.nomeConta],
    ['Banco', banco.banco], ['Agência', banco.agencia], ['Conta', banco.conta], ['PIX', banco.pix],
  ];
  const preenchidos = campos.filter(([, v]) => v);
  autoTable(doc, {
    startY: y + 2,
    head: [['Dados para o pagamento', '']],
    body: preenchidos.length ? preenchidos.map(([r, v]) => [r, v ?? '']) : [['Dados bancários não cadastrados', '']],
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 1.3 },
    headStyles: { fillColor: [247, 249, 245], textColor: 20, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 45, textColor: 90 }, 1: { fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });
  y = fim() + 4;

  // cargas
  const anteriores = (cargasDesdeInicio ?? []).filter((x) => x.anterior);
  if (cargasDesdeInicio && anteriores.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(90);
    const nota = doc.splitTextToSize(
      `Cargas desde o início da colheita: as ${anteriores.length} de antes de ${fmtData(e.periodo.de)} (${ton(anteriores.reduce((s, x) => s + x.c.toneladas, 0), 1)} t) já foram contempladas em fechamentos anteriores (marca na última coluna) e não entram no valor deste extrato.`,
      largura - 28,
    ) as string[];
    doc.text(nota, 14, y + 4);
    doc.setTextColor(0);
    y += nota.length * 4;
  }
  const lista = cargasDesdeInicio ?? e.cargas.map((c) => ({ c, marca: '', anterior: false }));
  autoTable(doc, {
    startY: y + 2,
    head: [['Saída', 'Romaneio', 'Caminhão', 'Motorista', 'Talhão', 'Toneladas', 'R$/t', 'Frete', ...(cargasDesdeInicio ? ['Fechamento'] : [])]],
    body: lista.map(({ c, marca }) => [dataHora(c.saidaEm), c.romaneio || '—', c.placa, c.motorista, c.talhao, ton(c.toneladas), real(c.valorPorT), real(c.valor), ...(cargasDesdeInicio ? [marca] : [])]),
    styles: { fontSize: cargasDesdeInicio ? 8 : 8.5, cellPadding: 1.2 },
    headStyles: { fillColor: VERDE },
    columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
    didParseCell: (h) => {
      if (h.section === 'body' && lista[h.row.index]?.anterior) h.cell.styles.textColor = 120;
    },
    margin: { left: 14, right: 14 },
  });
}

/**
 * Fechamento já pago (ex.: o primeiro, de 17/11 a 30/11, feito pela planilha): o que foi pago e a diferença
 * para o cálculo certo (faixa de cada talhão), que é descontada ou acrescentada no próximo pagamento.
 */
function escreverFechamento(doc: Doc, autoTable: AutoTable, x: DiferencaPagamento, y: number, comMotorista = false): number {
  const p = x.pagamento;
  const pago = p.valorPago ?? p.liquidoPago;
  const linhas: [string, string][] = [
    [p.valorPorTPago != null ? `Frete pago: ${ton(p.toneladasPagas, 1)} t a ${real(p.valorPorTPago)}/t` : 'Frete pago', real(p.fretePago)],
    ...(p.diesel ? [['(-) Diesel', `- ${real(p.diesel)}`] as [string, string]] : []),
    ...(p.ajustes ?? []).map((a) => [`(${a.tipo === 'desconto' ? '-' : '+'}) ${a.tipo === 'desconto' ? 'Desconto' : 'Acréscimo'}${a.obs ? `: ${a.obs}` : ''}`, `${a.tipo === 'desconto' ? '-' : '+'} ${real(a.valor)}`] as [string, string]),
    ...p.acertos.map((a) => [a.valor >= 0 ? '(-) Desconto de pagamento anterior' : '(+) Acréscimo de pagamento anterior', a.valor >= 0 ? `- ${real(a.valor)}` : `+ ${real(-a.valor)}`] as [string, string]),
    [`Líquido pago${p.pagoEm ? ` em ${fmtData(p.pagoEm)}` : ''}`, real(pago)],
    ['Frete correto do período (faixa de cada talhão)', real(x.devido)],
    [x.diferenca >= 0.995 ? 'Recebeu a mais (descontado no próximo pagamento)' : x.diferenca <= -0.995 ? 'Recebeu a menos (acrescentado no próximo pagamento)' : 'Diferença', real(Math.abs(x.diferenca))],
  ];
  autoTable(doc, {
    startY: y,
    head: [[`Fechamento registrado${comMotorista ? ` - ${p.motorista}` : ""}${p.origem === 'planilha' ? ' (planilha do pagamento)' : ''}`, '']],
    body: linhas,
    theme: 'plain',
    styles: { fontSize: 10, cellPadding: 1.3 },
    headStyles: { fontStyle: 'bold', textColor: 20 },
    columnStyles: { 1: { halign: 'right', cellWidth: 40 } },
    didParseCell: (h) => {
      if (h.section === 'body' && h.row.index === linhas.length - 1) {
        h.cell.styles.fontStyle = 'bold';
        h.cell.styles.textColor = x.diferenca >= 0.995 ? [192, 57, 43] : x.diferenca <= -0.995 ? [26, 95, 168] : 20;
      }
    },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3;
  if (Math.abs(x.diferenca) >= 0.995) {
    doc.setFontSize(9);
    const largura = doc.internal.pageSize.getWidth();
    for (const i of x.explicacao) {
      const partes = doc.splitTextToSize(`• ${i.texto} = ${real(Math.abs(i.valor))}${i.valor < 0 ? ' a menos' : ' a mais'}`, largura - 28) as string[];
      doc.text(partes, 14, y + 3);
      y += partes.length * 4.2 + 1;
    }
    y += 3;
  }
  return y + 2;
}

/** Gera o PDF com o extrato de um ou mais motoristas (um por página) e baixa. */
export async function baixarExtratosPdf(itens: ItemPdf[], nomeArquivo: string) {
  const [{ jsPDF }, { default: autoTable }] = await carregarModulo(() => Promise.all([import('jspdf'), import('jspdf-autotable')]));
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  itens.forEach((it, i) => {
    if (i > 0) doc.addPage();
    escreverExtrato(doc, autoTable, it);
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
