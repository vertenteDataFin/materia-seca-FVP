import { carregarModulo } from '../../src/carregarModulo';
import { type CargaExtrato, type DiferencaPagamento, type Extrato, type FechamentoConta } from '../../src/extratoFrete';
import { linhaParaImagem } from './imagemExtrato';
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

/** Um caminhão no PDF do fechamento: a conta até a data e o valor da nota (o mesmo da imagem do motorista). */
export interface ItemFechamentoPdf {
  f: FechamentoConta;
  /** "4 · CRY4H95" */
  caminhao: string;
  valorNota: number;
}

/** Texto com os caracteres que a fonte padrão do PDF tem (sem o sinal de menos tipográfico, setas e marcadores). */
const paraPdf = (s: string) => s.replace(/[−–]/g, '-').replace(/→/g, '->').replace(/•/g, '-').replace(/[^\n\x20-\xFF]/g, '');

const sinal = (v: number) => (v < 0 ? `- ${real(-v)}` : real(v));
const vespera = (data: string) => {
  const dt = new Date(`${data}T12:00:00`);
  dt.setDate(dt.getDate() - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};

/** Página do fechamento de um caminhão, com as mesmas informações da imagem que vai ao motorista. */
function escreverFechamentoConta(doc: Doc, autoTable: AutoTable, { f, caminhao, valorNota }: ItemFechamentoPdf) {
  const largura = doc.internal.pageSize.getWidth();
  const M = 14;
  doc.setFillColor(...VERDE);
  doc.rect(0, 0, largura, 30, 'F');
  doc.setTextColor(207, 230, 204);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('Extrato da conta · frete da colheita de silagem', M, 11);
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(f.titular, M, 23);
  const desde = f.desde === '0000-01-01' ? f.movimentos[0]?.data ?? f.ate : f.desde;
  doc.setTextColor(107, 118, 107);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Caminhão ${caminhao || '—'} · movimentação de ${fmtData(desde)} a ${fmtData(f.ate)} · emitido em ${fmtData(hoje())}`, M, 38);

  // valor da nota em destaque
  doc.setFillColor(232, 243, 214);
  doc.setDrawColor(...VERDE);
  doc.roundedRect(M, 42, largura - 2 * M, 20, 3, 3, 'FD');
  doc.setTextColor(...VERDE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(valorNota > 0 ? 'Valor da nota fiscal (a pagar)' : 'Valor a pagar', M + 5, 54);
  doc.setTextColor(31, 42, 31);
  doc.setFontSize(18);
  doc.text(real(valorNota), largura - M - 5, 55, { align: 'right' });

  const corpo: { c: string; d: string; v: string; estilo?: 'negrito' | 'mudo' | 'total'; cor?: 'verde' | 'vermelho' }[] = [];
  // As notas já emitidas e ainda não pagas não aparecem no PDF. Com elas, o saldo mostrado é o que falta faturar
  // (saldo − notas em aberto), para a conta fechar no valor da nota: anterior + movimentação = valor da nota.
  const comAbertos = f.abertos.length > 0;
  const movimentado = f.movimentos.reduce((s, l) => s + (l.informativa ? 0 : l.credito - l.debito), 0);
  const anteriorAFaturar = Math.round((f.valorNota - movimentado) * 100) / 100;
  if (comAbertos) corpo.push({ c: '', d: `Saldo anterior a faturar (até ${fmtData(vespera(desde))})`, v: sinal(anteriorAFaturar), estilo: 'negrito' });
  else if (f.desde !== '0000-01-01') corpo.push({ c: '', d: `Saldo anterior (até ${fmtData(vespera(f.desde))})`, v: sinal(f.saldoAnterior), estilo: 'negrito' });
  if (!f.movimentos.length) corpo.push({ c: '', d: 'Sem movimentação no período.', v: '', estilo: 'mudo' });
  for (const l0 of f.movimentos) {
    const l = { ...l0, ...linhaParaImagem(l0, f) };
    corpo.push({
      c: fmtData(l.data).slice(0, 5),
      d: l.detalhe ? `${l.descricao}\n${l.detalhe}` : l.descricao,
      v: l.credito ? `+ ${real(l.credito)}` : l.debito ? `- ${real(l.debito)}` : '',
      cor: l.credito ? 'verde' : 'vermelho',
      estilo: l.tipo === 'pagamento' ? 'negrito' : undefined,
    });
  }
  corpo.push({ c: '', d: comAbertos ? `A faturar em ${fmtData(f.ate)}` : `Saldo em ${fmtData(f.ate)}`, v: sinal(comAbertos ? f.valorNota : f.saldo), estilo: 'negrito' });
  // as notas já emitidas e ainda não pagas não aparecem no PDF (a pedido); o valor da nota já as desconta
  const ajuste = Math.round((valorNota - f.valorNota) * 100) / 100;
  if (Math.abs(ajuste) >= 0.01) corpo.push({ c: '', d: ajuste > 0 ? '(+) Ajuste no valor da nota' : '(-) Ajuste no valor da nota', v: ajuste > 0 ? `+ ${real(ajuste)}` : `- ${real(-ajuste)}` });
  corpo.push({ c: '', d: 'Valor da nota', v: real(valorNota), estilo: 'total' });

  autoTable(doc, {
    startY: 68,
    margin: { left: M, right: M, bottom: 14 },
    head: [['Data', 'Movimentação', 'Valor']],
    body: corpo.map((x) => [x.c, paraPdf(x.d), paraPdf(x.v)]),
    theme: 'plain',
    styles: { fontSize: 8.5, cellPadding: 1.4, textColor: [31, 42, 31], valign: 'top' },
    headStyles: { fontStyle: 'bold', textColor: [31, 42, 31], lineWidth: { bottom: 0.3 }, lineColor: [221, 227, 216] },
    columnStyles: { 0: { cellWidth: 14, textColor: [107, 118, 107] }, 2: { cellWidth: 32, halign: 'right', fontStyle: 'bold' } },
    didParseCell: (h) => {
      if (h.section === 'head' && h.column.index === 2) h.cell.styles.halign = 'right';
      if (h.section !== 'body') return;
      const x = corpo[h.row.index];
      if (x.estilo === 'negrito') h.cell.styles.fontStyle = 'bold';
      if (x.estilo === 'mudo') h.cell.styles.textColor = [107, 118, 107];
      if (x.estilo === 'total') {
        h.cell.styles.fontStyle = 'bold';
        h.cell.styles.fontSize = 11;
        h.cell.styles.lineWidth = { top: 0.6 };
        h.cell.styles.lineColor = [31, 42, 31];
      }
      if (h.column.index === 2 && !x.estilo && x.cor) h.cell.styles.textColor = x.cor === 'verde' ? [47, 107, 58] : [192, 57, 43];
    },
  });
  const y = (doc as Doc & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  if (valorNota > 0) doc.setTextColor(...VERDE);
  else doc.setTextColor(192, 57, 43);
  doc.text(
    valorNota > 0 ? `Emitir a nota fiscal no valor de ${real(valorNota)}.` : 'Sem valor a pagar agora: não é preciso emitir nota fiscal (o saldo passa para o próximo fechamento).',
    M,
    y,
    { maxWidth: largura - 2 * M },
  );
}

/** PDF do fechamento: uma página por caminhão, na ordem dada, com as informações da imagem do motorista. */
export async function baixarFechamentoPdf(itens: ItemFechamentoPdf[], nomeArquivo: string) {
  (await montarFechamentoPdf(itens)).save(nomeArquivo);
}

/** O documento do PDF do fechamento (separado do download para poder conferir nos testes). */
export async function montarFechamentoPdf(itens: ItemFechamentoPdf[]): Promise<Doc> {
  const [{ jsPDF }, { default: autoTable }] = await carregarModulo(() => Promise.all([import('jspdf'), import('jspdf-autotable')]));
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  itens.forEach((it, i) => {
    if (i > 0) doc.addPage();
    escreverFechamentoConta(doc, autoTable, it);
  });
  const paginas = doc.getNumberOfPages();
  for (let p = 1; p <= paginas; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Fechamento da colheita · Fazenda Vertente · página ${p} de ${paginas}`, 14, doc.internal.pageSize.getHeight() - 7);
  }
  return doc;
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
