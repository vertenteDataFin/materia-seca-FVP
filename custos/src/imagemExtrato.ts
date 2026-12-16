import { porTalhao, textoInteirar, valorEmAberto, type CargaExtrato, type Extrato, type FechamentoConta, type Inteirar, type LinhaConta } from '../../src/extratoFrete';
import { fmtData, hoje } from '../../src/util';
import type { DadosBancariosMotorista } from './dados';

/**
 * Imagem (PNG) do extrato de frete de um motorista, para mandar a ele (WhatsApp) emitir a nota fiscal no
 * valor a pagar: resumo por talhão, a conta (frete − diesel − descontos), o motivo de cada desconto e os
 * dados bancários para o pagamento.
 */
const LARGURA = 1080;
const M = 56;
const COR = { verde: '#2f6b3a', verdeClaro: '#e8f3d6', texto: '#1f2a1f', mudo: '#6b766b', borda: '#dde3d8', vermelho: '#c0392b', azul: '#1a5fa8', fundo: '#ffffff' };
const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ton = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`;

type Ctx = CanvasRenderingContext2D;

function fonte(ctx: Ctx, tam: number, peso = 400) {
  ctx.font = `${peso} ${tam}px "Segoe UI", system-ui, -apple-system, Arial, sans-serif`;
}

/** Escreve e devolve a altura usada (quebra em várias linhas se passar da largura). */
function texto(ctx: Ctx, t: string, x: number, y: number, tam: number, cor: string, peso = 400, alinhar: CanvasTextAlign = 'left', largura = LARGURA - 2 * M): number {
  fonte(ctx, tam, peso);
  ctx.fillStyle = cor;
  ctx.textAlign = alinhar;
  ctx.textBaseline = 'alphabetic';
  const linhas = quebrar(ctx, t, largura);
  const alt = tam * 1.35;
  linhas.forEach((l, i) => ctx.fillText(l, x, y + i * alt));
  return linhas.length * alt;
}

function quebrar(ctx: Ctx, t: string, largura: number): string[] {
  const linhas: string[] = [];
  for (const paragrafo of t.split('\n')) {
    let atual = '';
    for (const palavra of paragrafo.split(' ')) {
      const teste = atual ? `${atual} ${palavra}` : palavra;
      if (ctx.measureText(teste).width > largura && atual) {
        linhas.push(atual);
        atual = palavra;
      } else atual = teste;
    }
    linhas.push(atual);
  }
  return linhas;
}

function retangulo(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fundo: string, borda?: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fundo;
  ctx.fill();
  if (borda) {
    ctx.strokeStyle = borda;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function desenhar(ctx: Ctx, e: Extrato, banco: Partial<DadosBancariosMotorista>): number {
  const interno = LARGURA - 2 * M;
  ctx.fillStyle = COR.fundo;
  ctx.fillRect(0, 0, LARGURA, ctx.canvas.height);
  // faixa do topo
  ctx.fillStyle = COR.verde;
  ctx.fillRect(0, 0, LARGURA, 150);
  texto(ctx, 'Extrato de frete · colheita de silagem', M, 58, 30, '#cfe6cc', 600);
  texto(ctx, e.motorista, M, 112, 50, '#ffffff', 800);
  let y = 200;
  y += texto(ctx, `Cargas de ${fmtData(e.periodo.de)} a ${fmtData(e.periodo.ate)} · caminhão ${e.placas.join(', ') || '—'} · emitido em ${fmtData(hoje())}`, M, y, 26, COR.mudo);
  if (e.motoristas.length > 1) {
    y += 8;
    y += texto(ctx, `Motoristas do caminhão: ${e.motoristas.map((m) => `${m.nome} (${m.toneladas.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t)`).join(' · ')}`, M, y, 26, COR.mudo);
  }
  y += 24;

  // valor a pagar em destaque
  retangulo(ctx, M, y, interno, 150, 22, COR.verdeClaro, COR.verde);
  const nota = Math.round((e.aPagar + (e.ajusteNota ?? 0)) * 100) / 100;
  texto(ctx, nota > 0 ? 'Valor da nota fiscal (a pagar)' : 'Valor a pagar', M + 32, y + 52, 28, COR.verde, 700);
  texto(ctx, real(nota), LARGURA - M - 32, y + 112, 64, COR.texto, 800, 'right', interno);
  y += 150 + 40;

  // por talhão
  texto(ctx, 'Cargas por talhão', M, y, 30, COR.texto, 700);
  y += 50;
  // colunas alinhadas à direita: R$/t, cargas, toneladas, frete
  const [cPorT, cCargas, cTon, cFrete] = [M + 470, M + 590, M + 790, LARGURA - M];
  ctx.fillStyle = COR.borda;
  ctx.fillRect(M, y + 14, interno, 2);
  texto(ctx, 'Talhão', M, y + 2, 22, COR.mudo, 600);
  texto(ctx, 'R$/t', cPorT, y + 2, 22, COR.mudo, 600, 'right');
  texto(ctx, 'Cargas', cCargas, y + 2, 22, COR.mudo, 600, 'right');
  texto(ctx, 'Toneladas', cTon, y + 2, 22, COR.mudo, 600, 'right');
  texto(ctx, 'Frete', cFrete, y + 2, 22, COR.mudo, 600, 'right');
  y += 52;
  for (const l of e.porTalhao) {
    texto(ctx, l.talhao, M, y, 28, COR.texto, 600);
    texto(ctx, `${l.trecho} das trincheiras`, M, y + 32, 21, COR.mudo);
    texto(ctx, real(l.valorPorT), cPorT, y, 28, COR.texto, 400, 'right');
    texto(ctx, String(l.cargas), cCargas, y, 28, COR.texto, 400, 'right');
    texto(ctx, ton(l.toneladas), cTon, y, 28, COR.texto, 400, 'right');
    texto(ctx, real(l.valor), cFrete, y, 28, COR.texto, 600, 'right');
    y += 70;
  }
  y += 10;

  // a conta
  const linha = (rotulo: string, valor: string, cor = COR.texto, peso = 400, tam = 28) => {
    const h = texto(ctx, rotulo, M, y, tam, cor, peso, 'left', interno - 260);
    texto(ctx, valor, LARGURA - M, y, tam, cor, peso === 400 ? 600 : peso, 'right');
    y += Math.max(h, tam * 1.35) + 12;
  };
  ctx.fillStyle = COR.borda;
  ctx.fillRect(M, y - 6, interno, 2);
  y += 34;
  linha('Frete das cargas do período', real(e.freteDevido));
  if (e.diesel) linha('(−) Diesel', `− ${real(e.diesel)}`);
  for (const a of e.ajustes) {
    if (a.tipo === 'desconto') linha(`(−) Desconto${a.obs ? `: ${a.obs}` : ''}`, `− ${real(a.valor)}`, COR.vermelho);
    else linha(`(+) Acréscimo${a.obs ? `: ${a.obs}` : ''}`, `+ ${real(a.valor)}`, COR.azul);
  }
  for (const a of e.acertos) {
    if (a.aplicado >= 0) linha(`(−) Desconto: pago a mais no pagamento de ${fmtData(a.pagamento.pagoEm)}`, `− ${real(a.aplicado)}`, COR.vermelho);
    else linha(`(+) Acréscimo: pago a menos no pagamento de ${fmtData(a.pagamento.pagoEm)}`, `+ ${real(-a.aplicado)}`, COR.azul);
  }
  ctx.fillStyle = COR.texto;
  ctx.fillRect(M, y - 10, interno, 3);
  y += 30;
  if (e.ajusteNota) {
    linha('Valor a pagar (calculado)', real(e.aPagar));
    if (e.ajusteNota > 0) linha('(+) Acréscimo: ajuste no valor da nota', `+ ${real(e.ajusteNota)}`, COR.azul);
    else linha('(−) Desconto: ajuste no valor da nota', `− ${real(-e.ajusteNota)}`, COR.vermelho);
    ctx.fillStyle = COR.texto;
    ctx.fillRect(M, y - 10, interno, 3);
    y += 30;
    linha('Valor da nota', real(nota), COR.texto, 800, 36);
  } else linha('Valor a pagar', real(e.aPagar), COR.texto, 800, 36);
  if (e.saldoParaProximo > 0) linha(`Ainda a descontar nos próximos pagamentos: ${real(e.saldoParaProximo)}`, '', COR.vermelho, 400, 24);

  // motivos
  if (e.acertos.length) {
    y += 20;
    texto(ctx, 'Por que há desconto ou acréscimo', M, y, 30, COR.texto, 700);
    y += 46;
    for (const a of e.acertos) {
      const inicio = y - 30;
      let h = texto(ctx, a.motivo, M + 24, y, 24, COR.texto, 400, 'left', interno - 40);
      if (a.restante) h += texto(ctx, `Neste pagamento entram ${real(a.aplicado)}; os ${real(a.restante)} restantes serão descontados no próximo.`, M + 24, y + h + 4, 24, COR.mudo, 400, 'left', interno - 40) + 4;
      ctx.fillStyle = a.aplicado >= 0 ? COR.vermelho : COR.azul;
      ctx.fillRect(M, inicio, 6, h + 10);
      y += h + 26;
    }
  }

  y = desenharBanco(ctx, banco, y);
  y += texto(
    ctx,
    e.aPagar > 0 ? `Emitir a nota fiscal no valor de ${real(e.aPagar)}.` : 'Sem valor a pagar neste período (o frete foi todo descontado): não é preciso emitir nota fiscal.',
    M,
    y,
    26,
    e.aPagar > 0 ? COR.verde : COR.vermelho,
    700,
  );
  return y + 30;
}

/** Quadro dos dados bancários; devolve o y depois dele. */
function desenharBanco(ctx: Ctx, banco: Partial<DadosBancariosMotorista>, y: number): number {
  const interno = LARGURA - 2 * M;
  y += 16;
  const campos: [string, string | undefined][] = [
    ['Titular da conta', banco.nomeConta],
    ['Banco', banco.banco],
    ['Agência', banco.agencia],
    ['Conta', banco.conta],
    ['PIX', banco.pix],
  ];
  const preenchidos = campos.filter(([, v]) => v);
  const altBanco = 70 + Math.max(1, Math.ceil(preenchidos.length / 2)) * 74;
  retangulo(ctx, M, y, interno, altBanco, 18, '#f7f9f5', COR.borda);
  texto(ctx, 'Dados bancários para o pagamento', M + 28, y + 46, 28, COR.texto, 700);
  if (!preenchidos.length) {
    texto(ctx, 'Dados bancários não cadastrados.', M + 28, y + 100, 26, COR.vermelho);
  } else {
    preenchidos.forEach(([rotulo, valor], i) => {
      const x = M + 28 + (i % 2) * (interno / 2);
      const yy = y + 96 + Math.floor(i / 2) * 74;
      texto(ctx, rotulo, x, yy, 21, COR.mudo, 600);
      texto(ctx, valor ?? '', x, yy + 32, 27, COR.texto, 600, 'left', interno / 2 - 40);
    });
  }
  return y + altBanco + 34;
}


/** Gera o PNG do extrato (desenha uma vez para medir a altura e de novo no tamanho certo). */
export async function gerarImagemExtrato(e: Extrato, banco: Partial<DadosBancariosMotorista>): Promise<Blob> {
  const rascunho = document.createElement('canvas');
  rascunho.width = LARGURA;
  rascunho.height = 6000;
  const altura = Math.ceil(desenhar(rascunho.getContext('2d')!, e, banco));
  const canvas = document.createElement('canvas');
  canvas.width = LARGURA;
  canvas.height = altura;
  desenhar(canvas.getContext('2d')!, e, banco);
  return new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('Não foi possível gerar a imagem.'))), 'image/png'));
}

/** No celular abre o compartilhar (WhatsApp etc.) com uma ou várias imagens; no computador baixa os PNG. */
export async function compartilharOuBaixar(arquivos: { blob: Blob; nome: string }[], titulo: string, texto?: string): Promise<void> {
  const files = arquivos.map((a) => new File([a.blob], a.nome, { type: 'image/png' }));
  const toque = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (toque && navigator.canShare?.({ files })) {
    try {
      // no WhatsApp o texto vai como legenda da imagem (*negrito* funciona)
      await navigator.share(texto ? { files, title: titulo, text: texto } : { files, title: titulo });
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  // computador: baixa a imagem e copia a mensagem, para colar no WhatsApp Web junto com a imagem
  if (texto) {
    try {
      await navigator.clipboard.writeText(texto);
      alert('A imagem foi baixada e a mensagem foi copiada: no WhatsApp, anexe a imagem e cole a mensagem.');
    } catch {
      /* sem área de transferência: só a imagem */
    }
  }
  for (const a of arquivos) {
    const url = URL.createObjectURL(a.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = a.nome;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/**
 * Mensagem de WhatsApp do fechamento (legenda da imagem do extrato): o serviço de transporte detalhado (cargas por
 * talhão, toneladas, trecho e R$/t), descontos e acréscimos, notas anteriores em aberto e o valor da nota em destaque.
 * No WhatsApp, *texto* sai em negrito.
 */
export function mensagemFechamento(a: { caminhao: string; titular: string; f: FechamentoConta; valorNota: number; cargas: CargaExtrato[] }): string {
  const { caminhao, titular, f, valorNota, cargas } = a;
  const dia = (x: string) => x.split('-').reverse().join('/');
  const dm = (x: string) => dia(x).slice(0, 5);
  const ton = (t: number) => `${t.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t`;
  const de = f.desde === '0000-01-01' ? (f.movimentos[0]?.data ?? f.ate) : f.desde;
  const linhas: string[] = [
    '*Fechamento do frete da silagem*',
    `${caminhao || titular}${caminhao && titular ? ` · ${titular}` : ''}`,
    `Serviço de transporte de ${dia(de)} a ${dia(f.ate)}`,
  ];

  // cargas por talhão
  const talhoes = porTalhao(cargas);
  const fretes = f.movimentos.filter((l) => l.tipo === 'frete');
  const totalFretes = Math.round(fretes.reduce((s, l) => s + l.credito, 0) * 100) / 100;
  const somaTalhoes = Math.round(talhoes.reduce((s, l) => s + l.valor, 0) * 100) / 100;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  if (talhoes.length) {
    linhas.push('', '*Cargas transportadas*');
    for (const l of talhoes) {
      linhas.push(`• ${l.talhao} (${l.trecho}, ${real(l.valorPorT)}/t): ${l.cargas} ${l.cargas === 1 ? 'carga' : 'cargas'} · ${ton(l.toneladas)} = ${real(l.valor)}`);
    }
    const n = talhoes.reduce((s, l) => s + l.cargas, 0);
    const t = talhoes.reduce((s, l) => s + l.toneladas, 0);
    linhas.push(`Total: ${n} ${n === 1 ? 'carga' : 'cargas'} · ${ton(t)} = *${real(somaTalhoes)}*`);
  } else if (totalFretes) {
    linhas.push('', `Fretes do período: *${real(totalFretes)}*`);
  }

  // o resto da conta. Saldo anterior e notas anteriores ainda não pagas se anulam quase sempre: vão juntos, só a diferença.
  const jaPagas = talhoes.length ? r2(somaTalhoes - totalFretes) : 0; // cargas já pagas numa nota anterior (paga a mais)
  const outros = f.movimentos.filter((l) => l.tipo !== 'frete' && (l.credito || l.debito));
  const emAberto = f.abertos.reduce((s, p) => s + valorEmAberto(p, f.inteiradas?.[p.id]), 0);
  const anteriores = r2((f.desde !== '0000-01-01' ? f.saldoAnterior : 0) - emAberto);
  const ajuste = r2(valorNota - f.valorNota);
  const itens: string[] = [];
  if (Math.abs(jaPagas) >= 0.01) itens.push(`• Cargas já pagas na nota anterior: ${jaPagas > 0 ? `− ${real(jaPagas)}` : `+ ${real(-jaPagas)}`}`);
  for (const l of outros) itens.push(`• ${dm(l.data)} ${l.descricao}: ${l.credito ? `+ ${real(l.credito)}` : `− ${real(l.debito)}`}`);
  if (Math.abs(anteriores) >= 0.01) itens.push(`• Saldo de fechamentos anteriores: ${anteriores < 0 ? `− ${real(-anteriores)}` : `+ ${real(anteriores)}`}`);
  if (Math.abs(ajuste) >= 0.01) itens.push(`• Ajuste no valor da nota: ${ajuste > 0 ? `+ ${real(ajuste)}` : `− ${real(-ajuste)}`}`);
  if (itens.length) linhas.push('', '*Descontos e acertos*', ...itens);

  linhas.push('', `💰 *VALOR DA NOTA: ${real(valorNota)}*`, '', 'Emita a nota fiscal com esse valor e envie para nós. O extrato completo está na imagem.');
  return linhas.join('\n');
}

/**
 * Imagem do extrato da conta corrente (o que vai ao motorista no fechamento): saldo anterior, a movimentação
 * desde o último fechamento, as notas já emitidas e ainda não pagas, e o valor desta nota.
 */
function desenharConta(ctx: Ctx, f: FechamentoConta, caminhao: string, valorNota: number, banco: Partial<DadosBancariosMotorista>): number {
  const interno = LARGURA - 2 * M;
  ctx.fillStyle = COR.fundo;
  ctx.fillRect(0, 0, LARGURA, ctx.canvas.height);
  ctx.fillStyle = COR.verde;
  ctx.fillRect(0, 0, LARGURA, 150);
  texto(ctx, 'Extrato da conta · frete da colheita de silagem', M, 58, 30, '#cfe6cc', 600);
  texto(ctx, f.titular, M, 112, 50, '#ffffff', 800);
  let y = 200;
  const desde = f.desde === '0000-01-01' ? f.movimentos[0]?.data ?? f.ate : f.desde;
  y += texto(ctx, `Caminhão ${caminhao || '—'} · movimentação de ${fmtData(desde)} a ${fmtData(f.ate)} · emitido em ${fmtData(hoje())}`, M, y, 26, COR.mudo);
  y += 24;

  retangulo(ctx, M, y, interno, 150, 22, COR.verdeClaro, COR.verde);
  texto(ctx, valorNota > 0 ? 'Valor da nota fiscal (a pagar)' : 'Valor a pagar', M + 32, y + 52, 28, COR.verde, 700);
  texto(ctx, real(valorNota), LARGURA - M - 32, y + 112, 64, COR.texto, 800, 'right', interno);
  y += 150 + 44;

  const cValor = LARGURA - M;
  const linha = (rotulo: string, valor: string, cor = COR.texto, peso = 400, tam = 28, detalhe?: string) => {
    const h = texto(ctx, rotulo, M, y, tam, cor, peso, 'left', interno - 250);
    texto(ctx, valor, cValor, y, tam, cor, peso === 400 ? 600 : peso, 'right');
    let alt = Math.max(h, tam * 1.35);
    if (detalhe) alt += texto(ctx, detalhe, M + 96, y + alt - 4, 20, COR.mudo, 400, 'left', interno - 350);
    y += alt + 14;
  };
  if (f.desde !== '0000-01-01') {
    linha(`Saldo anterior (até ${fmtData(anterior(f.desde))})`, sinal(f.saldoAnterior), COR.texto, 600);
  }
  texto(ctx, 'Movimentação', M, y + 10, 30, COR.texto, 700);
  y += 56;
  ctx.fillStyle = COR.borda;
  ctx.fillRect(M, y - 34, interno, 2);
  if (!f.movimentos.length) linha('Sem movimentação no período.', '', COR.mudo);
  for (const l0 of f.movimentos) {
    const l = { ...l0, ...linhaParaImagem(l0, f) };
    const valor = l.credito ? `+ ${real(l.credito)}` : l.debito ? `− ${real(l.debito)}` : '';
    const cor = l.credito ? COR.texto : l.tipo === 'pagamento' || !l.debito ? COR.texto : COR.vermelho;
    texto(ctx, fmtData(l.data).slice(0, 5), M, y, 24, COR.mudo, 600);
    const h = texto(ctx, l.descricao, M + 96, y, 26, cor, l.tipo === 'pagamento' ? 700 : 400, 'left', interno - 350);
    texto(ctx, valor, cValor, y, 26, l.credito ? COR.verde : COR.vermelho, 600, 'right');
    y += h;
    if (l.detalhe) y += texto(ctx, l.detalhe, M + 96, y - 2, 20, COR.mudo, 400, 'left', interno - 350);
    y += 14;
  }
  ctx.fillStyle = COR.borda;
  ctx.fillRect(M, y - 8, interno, 2);
  y += 30;
  linha(`Saldo em ${fmtData(f.ate)}`, sinal(f.saldo), COR.texto, 700);
  for (const p of f.abertos) {
    const int = f.inteiradas?.[p.id];
    linha(
      `(−) Nota já emitida, ainda não paga: cargas de ${fmtData(p.periodo.de).slice(0, 5)} a ${fmtData(p.periodo.ate).slice(0, 5)}${p.notaFiscal?.numero ? ` · nota ${p.notaFiscal.numero}` : ''}`,
      `− ${real(valorEmAberto(p, int))}`,
      COR.mudo,
      400,
      28,
      int ? `também contempla as cargas: ${cargasContempladas(int)} (já descontadas do frete delas acima)` : undefined,
    );
  }
  const ajuste = Math.round((valorNota - f.valorNota) * 100) / 100;
  if (Math.abs(ajuste) >= 0.01) linha(ajuste > 0 ? '(+) Ajuste no valor da nota' : '(−) Ajuste no valor da nota', ajuste > 0 ? `+ ${real(ajuste)}` : `− ${real(-ajuste)}`, ajuste > 0 ? COR.azul : COR.vermelho);
  ctx.fillStyle = COR.texto;
  ctx.fillRect(M, y - 10, interno, 3);
  y += 30;
  linha('Valor da nota', real(valorNota), COR.texto, 800, 36);

  y = desenharBanco(ctx, banco, y);
  y += texto(
    ctx,
    valorNota > 0 ? `Emitir a nota fiscal no valor de ${real(valorNota)}.` : 'Sem valor a pagar agora: não é preciso emitir nota fiscal (o saldo passa para o próximo fechamento).',
    M,
    y,
    26,
    valorNota > 0 ? COR.verde : COR.vermelho,
    700,
  );
  return y + 30;
}

const sinal = (v: number) => (v < 0 ? `− ${real(-v)}` : real(v));

/** Cargas que entraram numa nota anterior, por dia: "01/12: 2 cargas (20,60 t) = R$ 280,00; ...". */
function cargasContempladas(i: Inteirar): string {
  return textoInteirar(i).map((s) => s.replace(/^• /, '')).join('; ');
}

/**
 * Na imagem que vai ao motorista não se fala do erro de cálculo da nota anterior: só quais cargas foram
 * contempladas nela (e saíram do frete do dia).
 */
export function linhaParaImagem(l: LinhaConta, f: FechamentoConta): Partial<LinhaConta> {
  if (l.tipo === 'frete' && l.detalhe)
    return { detalhe: l.detalhe.replace(/ já pagos na nota (.*?) para inteirar o valor dela/, ' já contemplados na nota $1 do fechamento anterior') };
  if (l.tipo === 'ajuste') {
    const int = l.pagamentoId ? f.inteiradas?.[l.pagamentoId] : undefined;
    const ref = l.detalhe?.match(/cargas de \d\d\/\d\d a \d\d\/\d\d/)?.[0];
    const nota = int?.pagamento.notaFiscal?.numero;
    if (int)
      return {
        descricao: `Cargas contempladas na nota do fechamento anterior${ref ? ` (${ref})` : ''}${nota ? ` · nota ${nota}` : ''}`,
        detalhe: `${cargasContempladas(int)}${int.falta >= 0.01 ? `; a nota também contempla ${real(int.falta)} das próximas cargas` : ''}`,
      };
    return { descricao: `Ajuste no valor da nota anterior${ref ? ` (${ref})` : ''}`, detalhe: undefined };
  }
  return {};
}
function anterior(data: string): string {
  const dt = new Date(`${data}T12:00:00`);
  dt.setDate(dt.getDate() - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export async function gerarImagemConta(f: FechamentoConta, caminhao: string, valorNota: number, banco: Partial<DadosBancariosMotorista>): Promise<Blob> {
  const rascunho = document.createElement('canvas');
  rascunho.width = LARGURA;
  rascunho.height = 9000;
  const altura = Math.ceil(desenharConta(rascunho.getContext('2d')!, f, caminhao, valorNota, banco));
  const canvas = document.createElement('canvas');
  canvas.width = LARGURA;
  canvas.height = altura;
  desenharConta(canvas.getContext('2d')!, f, caminhao, valorNota, banco);
  return new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('Não foi possível gerar a imagem.'))), 'image/png'));
}