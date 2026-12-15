import { carregarModulo } from './carregarModulo';
import type { Parametros } from './calc';
import { FAIXAS_IDEAIS_PENN, PENEIRAS } from './amostragemColheita';
import { MS_MILHO } from './milhoReidratado';
import type { RelatorioSilo, RelatorioSilos } from './relatorioSilos';
import { CAPACIDADE_TRINCHEIRA_M3, desenhoSilo, type Ponto } from './desenhoSilo';
import { fmt, fmtData, hoje } from './util';

const VERDE: [number, number, number] = [47, 107, 58];
const TEXTO: [number, number, number] = [31, 42, 31];
const MUDO: [number, number, number] = [107, 118, 107];
const BORDA: [number, number, number] = [221, 227, 216];
const VERMELHO: [number, number, number] = [192, 57, 43];

const t0 = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('pt-BR'));
const pct = (v: number | null | undefined, casas = 1) => (v == null ? '—' : `${fmt(v, casas)}%`);
const curta = (d: string) => fmtData(d).slice(0, 5);
/** A fonte do PDF (Helvetica) não tem ≥ e ≤. */
const latin = (t: string) => t.replace(/≥/g, '>=').replace(/≤/g, '<=');
export const textoPenn = (p: number[]) => p.map((v) => fmt(v, 0)).join(' · ');

/** Linhas de resumo do silo (também usadas na tela). */
export function resumoSilo(s: RelatorioSilo, p: Parametros, rotuloPeFdn: string): string[] {
  const r: string[] = [];
  if (s.cargas) {
    r.push(
      `Enchimento: ${s.inicio === s.fim ? fmtData(s.inicio!) : `${fmtData(s.inicio!)} a ${fmtData(s.fim!)}`} · ${s.diasComCarga} dia(s) com carga em ${s.diasCorridos} dia(s) corridos` +
        (s.pausas.length ? ` · ${s.pausas.reduce((x, pz) => x + pz.dias, 0)} dia(s) parado` : ''),
    );
    r.push(
      `${s.cargas} cargas · ${t0(s.tMV)} t de matéria verde · ${s.tMS == null ? 'MS a aferir' : `${t0(s.tMS)} t de MS`} · ritmo de ${t0(s.ritmoTdia)} t por dia de carga · ` +
        `volume estimado ${t0(s.volumeM3)} m³ (${fmt(p.densidadeKgM3, 0)} kg/m³)`,
    );
    r.push(
      `MS média ${pct(s.msPct)} (ponderada pelo peso; faixa ideal ${fmt(p.msMin, 0)}–${fmt(p.msMax, 0)}%)` +
        (s.penn ? ` · Penn State médio ${textoPenn(s.penn.pct)}% (19 · 8 · 4 · fundo), ${fmt(s.penn.pctTodasMetas, 0)}% das amostras em todas as metas` : '') +
        (s.peFdn != null ? ` · ${rotuloPeFdn} ${pct(s.peFdn)}` : ''),
    );
    r.push(
      `Amostragem: ${s.amostras} amostra(s) de caminhão` +
        (s.amostrasPor100t != null ? ` (${fmt(s.amostrasPor100t, 1)} a cada 100 t)` : '') +
        ` · ${s.diasComCarga - s.diasSemAmostra.length} de ${s.diasComCarga} dia(s) de enchimento amostrados`,
    );
  }
  if (s.milho) {
    const m = s.milho;
    r.push(
      `Milho reidratado: ${m.n} amostra(s) de ${m.inicio === m.fim ? fmtData(m.inicio) : `${fmtData(m.inicio)} a ${fmtData(m.fim)}`} · ` +
        m.metas.map((x) => `${x.rotulo} ${pct(x.pct)} (meta ${x.texto})`).join(' · ') +
        ` · MS ${pct(m.msPct)} (${MS_MILHO.texto})`,
    );
  }
  return r;
}

export async function gerarPdfSilos(rel: RelatorioSilos, p: Parametros, rotuloPeFdn: string, apenas?: string) {
  const [{ jsPDF }, { default: autoTable }] = await carregarModulo(() => Promise.all([import('jspdf'), import('jspdf-autotable')]));
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const largura = doc.internal.pageSize.getWidth();
  const altura = doc.internal.pageSize.getHeight();
  const M = 14;
  let y = M;
  const quebra = (precisa: number) => {
    if (y + precisa > altura - M) {
      doc.addPage();
      y = M;
    }
  };
  const titulo = (txt: string, tam = 12, reservar = 16) => {
    quebra(reservar);
    doc.setFont('helvetica', 'bold').setFontSize(tam).setTextColor(...VERDE);
    doc.text(txt, M, y + 5);
    y += tam > 12 ? 10 : 8;
  };
  const marcadores = (itens: string[], cor: [number, number, number] = TEXTO) => {
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...cor);
    for (const item of itens) {
      const linhas = doc.splitTextToSize(latin(item), largura - 2 * M - 6) as string[];
      quebra(linhas.length * 4.2 + 1.5);
      doc.text('–', M, y + 3.4);
      doc.text(linhas, M + 4, y + 3.4);
      y += linhas.length * 4.2 + 1.5;
    }
    y += 2;
  };
  const tabela = (cabecalho: string[], linhas: string[][], numericasDesde: number, larguras: Record<number, number> = {}, total?: string[]) => {
    quebra(20);
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M },
      head: [cabecalho.map(latin)],
      body: linhas.map((l) => l.map(latin)),
      foot: total ? [total.map(latin)] : undefined,
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 8, textColor: TEXTO, cellPadding: { top: 1.5, bottom: 1.5, left: 1.8, right: 1.8 }, lineColor: BORDA, lineWidth: { bottom: 0.2 } },
      headStyles: { fontStyle: 'bold', fillColor: [232, 243, 214], textColor: TEXTO, lineWidth: { bottom: 0.4 }, lineColor: VERDE },
      footStyles: { fontStyle: 'bold', fillColor: [244, 247, 242], textColor: TEXTO, lineWidth: { top: 0.4 }, lineColor: VERDE },
      columnStyles: Object.fromEntries(cabecalho.map((_, i) => [i, { halign: i >= numericasDesde && !(i in larguras) ? 'right' : 'left', cellWidth: larguras[i] ?? 'auto' }])),
      didParseCell: (c) => {
        if (c.section !== 'body' && c.column.index >= numericasDesde && !(c.column.index in larguras)) c.cell.styles.halign = 'right';
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  };

  /** Trincheira vista de lado (a mesma geometria da tela) e, à direita, capins e talhões com toneladas e %. */
  const diagrama = (s: RelatorioSilo) => {
    const d = desenhoSilo(s, { w: 600, h: 130, r: 130, fonte: 12 });
    if (!d) return;
    const larguraDesenho = 165;
    const k = larguraDesenho / d.W;
    const linhasLegenda = d.grupos.reduce((n, g) => n + 1 + g.talhoes.length, 0);
    const alturaLegenda = linhasLegenda * 5 + 2;
    titulo('Enchimento por capim e talhão', 11, 14 + Math.max(d.Hv * k, alturaLegenda) + 10);
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TEXTO);
    doc.text(
      latin(s.volumeM3 != null
        ? `Ocupação ${fmt(d.ocupacao * 100, 0)}% · ${t0(s.volumeM3)} de ${t0(CAPACIDADE_TRINCHEIRA_M3)} m³${d.falta ? ` (faltam ${t0(d.falta)} m³)` : ''}`
        : `Capacidade ${t0(CAPACIDADE_TRINCHEIRA_M3)} m³`),
      M, y + 3,
    );
    y += 6;
    const X = (x: number) => M + x * k;
    const Y = (v: number) => y + v * k;
    const poligono = (pts: Ponto[], estilo: 'F' | 'S' | 'FD', fechado: boolean) => {
      const deltas = pts.slice(1).map((p, i) => [(p[0] - pts[i][0]) * k, (p[1] - pts[i][1]) * k]);
      doc.lines(deltas, X(pts[0][0]), Y(pts[0][1]), [1, 1], estilo, fechado);
    };
    doc.setFillColor('#f3f1ea');
    doc.rect(X(d.x0), Y(d.topo), d.w * k, (d.yb - d.topo) * k, 'F');
    doc.setLineWidth(0.15);
    for (const f of d.faixas) {
      doc.setFillColor(f.cor).setDrawColor(f.cor);
      poligono(f.pts, 'FD', true);
    }
    doc.setDrawColor(255, 255, 255).setLineWidth(0.3).setLineDashPattern([1.2, 0.9], 0);
    for (const ps of d.rampas) poligono(ps, 'S', false);
    doc.setDrawColor(138, 138, 138).setLineWidth(0.2).setLineDashPattern([0.6, 0.9], 0);
    doc.line(X(d.x0), Y(d.topo), X(d.x0 + d.w), Y(d.topo));
    doc.setLineDashPattern([], 0).setDrawColor(91, 91, 91).setLineWidth(0.6);
    doc.lines([[d.w * k, 0]], X(d.x0), Y(d.yb), [1, 1], 'S', false);
    doc.line(X(d.x0), Y(d.yb), X(d.x0), Y(d.topo - 4));
    const pt = (d.fonte * k) / 0.3528;
    doc.setFont('helvetica', 'normal').setFontSize(pt).setTextColor(102, 102, 102);
    for (const m of d.rotulos) doc.text(m.texto, X(m.x), Y(d.topo - 5), { align: m.alinhamento });
    doc.setTextColor(136, 136, 136);
    doc.text('cabeceira', X(d.x0), Y(d.Hv - 3));
    doc.text('frente', X(d.x0 + d.w), Y(d.Hv - 3), { align: 'right' });

    // legenda: capins e talhões
    const lx = M + larguraDesenho + 10, lw = largura - M - lx;
    let ly = y + 1;
    for (const g of d.grupos) {
      doc.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(...TEXTO);
      doc.text(latin(g.capim.toUpperCase()), lx, ly + 3.5);
      doc.text(`${t0(g.tMV)} t`, lx + lw - 12, ly + 3.5, { align: 'right' });
      doc.text(`${fmt(g.pct, 0)}%`, lx + lw, ly + 3.5, { align: 'right' });
      ly += 5;
      doc.setDrawColor(...BORDA).setLineWidth(0.2).line(lx, ly, lx + lw, ly);
      for (const t of g.talhoes) {
        doc.setFillColor(t.cor).rect(lx + 2, ly + 1.2, 3, 3, 'F');
        doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...TEXTO);
        doc.text(latin(t.nome), lx + 7, ly + 3.8, { maxWidth: lw - 32 });
        doc.text(`${t0(t.tMV)} t`, lx + lw - 12, ly + 3.8, { align: 'right' });
        doc.setTextColor(...MUDO).text(`${fmt(t.pct, 0)}%`, lx + lw, ly + 3.8, { align: 'right' });
        ly += 5;
        doc.setDrawColor(...BORDA).line(lx, ly, lx + lw, ly);
      }
    }
    y = Math.max(y + d.Hv * k, ly) + 3;
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...MUDO);
    doc.text(
      latin(`Trincheira vista de lado: a massa entra da cabeceira para a frente, em rampa. Cada faixa é proporcional à massa verde que entrou; a parte vazia é o que falta até ${t0(CAPACIDADE_TRINCHEIRA_M3)} m³. As datas marcam onde mudou o talhão.`),
      M, y + 3, { maxWidth: largura - 2 * M },
    );
    y += 10;
  };

  const silos = rel.silos.filter((s) => !apenas || s.silo === apenas);
  doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(...VERDE);
  doc.text(apenas ? `Formação do silo · ${apenas}` : 'Formação dos silos (trincheiras)', M, y + 6);
  y += 11;
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...MUDO);
  doc.text(
    latin(`Gerado em ${fmtData(hoje())} · cargas da balança, amostragem de colheita (Penn State, MS, FDN) e amostras de milho reidratado · ` +
      `MS ideal ${fmt(p.msMin, 0)}–${fmt(p.msMax, 0)}% · Penn State: ${PENEIRAS.map((pe, i) => (FAIXAS_IDEAIS_PENN[i] ? `${pe.rotulo} ${FAIXAS_IDEAIS_PENN[i]!.rotulo}` : '')).filter(Boolean).join(', ')}`),
    M,
    y + 3,
    { maxWidth: largura - 2 * M },
  );
  y += 9;
  if (!apenas && rel.semSilo.cargas) {
    marcadores([`${rel.semSilo.cargas} carga(s) pesada(s) sem silo informado (${t0(rel.semSilo.tMV)} t) ficam fora do relatório: corrija o silo na lista de cargas da Colheita.`], VERMELHO);
  }
  if (!apenas && silos.length > 1) {
    titulo('Visão geral');
    tabela(
      ['Silo', 'Enchimento', 'Cargas', 'MV (t)', 'MS (%)', 'Volume (m³)', 'Penn State (19 · 8 · 4 · F %)', rotuloPeFdn, 'Amostras', 'Alertas'],
      silos.map((s) => [
        s.silo,
        s.inicio ? (s.inicio === s.fim ? curta(s.inicio) : `${curta(s.inicio)} a ${curta(s.fim!)}`) : 'só milho',
        String(s.cargas),
        t0(s.tMV),
        pct(s.msPct),
        t0(s.volumeM3),
        s.penn ? textoPenn(s.penn.pct) : '—',
        pct(s.peFdn),
        String(s.amostras + (s.milho?.n ?? 0)),
        String(s.alertas.length),
      ]),
      2,
      { 1: 32 },
      ['Total', '', String(silos.reduce((x, s) => x + s.cargas, 0)), t0(silos.reduce((x, s) => x + s.tMV, 0)), '', t0(silos.reduce((x, s) => x + (s.volumeM3 ?? 0), 0)), '', '', '', ''],
    );
  }

  silos.forEach((s, i) => {
    if (i > 0 || (!apenas && silos.length > 1)) {
      doc.addPage();
      y = M;
    }
    titulo(s.silo, 14);
    marcadores(resumoSilo(s, p, rotuloPeFdn));
    titulo('Alertas', 11);
    marcadores(s.alertas.length ? s.alertas : ['Nenhum alerta.'], s.alertas.length ? VERMELHO : TEXTO);
    diagrama(s);
    if (s.origem.length) {
      titulo('Origem (talhões)', 11, 22 + s.origem.length * 7);
      tabela(
        ['Talhão', 'Capim', 'Cargas', 'MV (t)', '% do silo'],
        s.origem.map((o) => [o.nome, o.capim || '—', String(o.cargas), t0(o.tMV), pct(o.pct, 0)]),
        2,
      );
    }
    if (s.camadas.length) {
      titulo('Camadas por dia (da base ao topo)', 11);
      tabela(
        ['Dia', 'Cargas', 'MV (t)', 'Acumulado (t)', 'Talhões', 'MS (%)', 'Amostras', 'Penn State (19 · 8 · 4 · F %)', rotuloPeFdn, 'Alertas'],
        s.camadas.map((c) => [
          curta(c.dia),
          String(c.cargas),
          t0(c.tMV),
          t0(c.tMVacumulado),
          c.porTalhao.length > 1 ? c.porTalhao.map((x) => `${x.nome} (${t0(x.tMV)} t)`).join(', ') : c.talhoes.join(', '),
          pct(c.msPct),
          String(c.amostras),
          c.penn ? textoPenn(c.penn.pct) : '—',
          pct(c.peFdn),
          c.alertas.join('; ') || 'ok',
        ]),
        1,
        { 4: 48, 9: 62 },
      );
    }
    if (s.penn) {
      titulo('Penn State: amostras dentro das metas', 11, 22 + 4 * 7);
      tabela(
        ['Peneira', 'Meta', 'Média (%)', 'Amostras na meta'],
        PENEIRAS.map((pe, k) => [pe.rotulo, FAIXAS_IDEAIS_PENN[k]?.rotulo ?? 'sem meta', fmt(s.penn!.pct[k], 1), s.penn!.pctDentro[k] == null ? '—' : pct(s.penn!.pctDentro[k], 0)]),
        2,
      );
    }
    if (s.milho) {
      titulo('Milho reidratado', 11, 22 + 4 * 7);
      tabela(
        ['Faixa', 'Meta', 'Média (%)', 'Amostras na meta'],
        [
          ...s.milho.metas.map((m) => [m.rotulo, m.texto, fmt(m.pct, 1), pct(m.pctDentro, 0)]),
          ['MS', MS_MILHO.texto, pct(s.milho.msPct), pct(s.milho.pctMSok, 0)],
        ],
        2,
      );
    }
  });

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setDrawColor(...BORDA).setLineWidth(0.2).line(M, altura - M + 2, largura - M, altura - M + 2);
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(...MUDO);
    doc.text('Silagem MS · formação dos silos', M, altura - M + 6);
    doc.text(`${i}/${paginas}`, largura - M, altura - M + 6, { align: 'right' });
  }
  doc.save(`Formacao_silos_${apenas ? apenas.replace(/\s+/g, '_') + '_' : ''}${hoje()}.pdf`);
}
