// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { cargasPorFechamento, contaCorrente, explicacaoDoErro, inteirarNotas, textoInteirar, corrigirValorInformado, fechamentoDaConta, lancamentoDaConta, diferencaDoPagamento, lancamentoDoExtrato, montarExtrato, motoristasDoPeriodo, type PagamentoFrete } from './extratoFrete';
import { lerPagamentosDaPlanilha } from './pagamentosPlanilha';
import type { Carga, Talhao, Veiculo } from './tipos';

const talhoes = [
  { id: 'cau', nome: 'Talhão 2A - CAU', fazenda: 'Faz. Caua', areaHa: 60, distanciaTrincheiraKm: 11 },
  { id: 'pd', nome: 'Talhão 18A - PD', fazenda: 'Pedra', areaHa: 52, distanciaTrincheiraKm: 3 },
] as Talhao[];
const veiculos: Veiculo[] = [
  { id: 'v5', numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' },
  { id: 'v4', numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95' },
];
const carga = (id: string, dia: string, talhaoId: string, t: number, placa = 'CXJ7E24', motorista = 'Sebastião David'): Carga => ({
  id, romaneio: id, talhaoId, saidaEm: `${dia}T10:00`, placa, motorista, pesoBrutoKg: 10000 + t * 1000, taraKg: 10000,
});
const cargas = [
  carga('1', '2026-11-20', 'cau', 10),
  carga('2', '2026-11-29', 'pd', 8),
  carga('3', '2026-12-02', 'pd', 10),
  carga('4', '2026-11-22', 'cau', 9, 'CRY4H95', 'José Cláudio'),
];
const d = { cargas, talhoes, veiculos };
const nov = { de: '2026-11-17', ate: '2026-11-30' };
const dez = { de: '2026-12-01', ate: '2026-12-31' };

// pago em novembro: R$ 17/t em tudo e sobre 18 + 10 t (carga lançada errada: 10 t a mais)
const pagoNov: PagamentoFrete = {
  id: 'p1', motorista: 'Sebastião David', placa: 'CXJ7E24', periodo: nov, pagoEm: '2026-12-02', toneladasPagas: 28, valorPorTPago: 17,
  fretePago: 476, diesel: 100, acertos: [], liquidoPago: 376, origem: 'planilha',
};

describe('extrato de frete por motorista', () => {
  it('diferença do pagamento: tarifa errada no talhão perto e toneladas a mais, explicadas', () => {
    const x = diferencaDoPagamento(d, pagoNov, [pagoNov]);
    expect(x.devido).toBe(274); // 10 t × 17 + 8 t × 13
    expect(x.diferenca).toBe(202);
    expect(x.explicacao.map((e) => e.valor)).toEqual([32, 170]); // 8 t × R$ 4 · 10 t × R$ 17
    expect(x.explicacao[0].texto).toMatch(/TL 18A - PD: pago a R\$\s?17,00\/t, o certo é R\$\s?13,00\/t/);
    expect(x.explicacao[1].texto).toMatch(/pago sobre 28,0 t, mas as cargas somam 18,0 t/);
  });

  it('extrato do mês seguinte desconta o pago a mais, com o motivo; o que não cabe fica para o próximo', () => {
    const e = montarExtrato(d, 'Sebastião David', dez, [pagoNov]);
    expect([e.toneladas, e.freteDevido]).toEqual([10, 130]);
    expect(e.acertos).toHaveLength(1);
    expect([e.acertos[0].pendente, e.acertos[0].aplicado, e.acertos[0].restante]).toEqual([202, 130, 72]);
    expect([e.totalAcertos, e.aPagar, e.saldoParaProximo]).toEqual([130, 0, 72]);
    // não é um desconto solto: a nota de novembro inclui a carga de dezembro para inteirar o valor
    expect(e.acertos[0].motivo).toMatch(/^Cargas já pagas: a nota de 02\/12\/2026 \(cargas de 17\/11\/2026 a 30\/11\/2026\) saiu com R\$\s?202,00 a mais/);
    expect(e.acertos[0].motivo).toMatch(/• 02\/12: 1 carga \(10,0 t\) = R\$\s?130,00/);
    // registrado o pagamento de dezembro, o próximo extrato desconta só o que faltou
    const pagoDez: PagamentoFrete = { ...lancamentoDoExtrato(e, '2027-01-02'), status: 'pago', pagoEm: '2027-01-05', id: 'p2' };
    expect(pagoDez.acertos).toEqual([{ pagamentoId: 'p1', valor: 130, motivo: e.acertos[0].motivo }]);
    const jan = montarExtrato(d, 'Sebastião David', { de: '2027-01-01', ate: '2027-01-31' }, [pagoNov, pagoDez]);
    expect(jan.acertos.map((a) => [a.pagamento.id, a.pendente])).toEqual([['p1', 72]]);
  });

  it('pago a menos vira acréscimo; arredondamento abaixo de R$ 1 não vira acerto', () => {
    const aMenos = { ...pagoNov, toneladasPagas: 17, fretePago: 230, liquidoPago: 130 }; // devido 274 → 44 a menos (com 1 t a menos e tarifa)
    const e = montarExtrato(d, 'Sebastião David', dez, [aMenos]);
    expect(e.acertos[0].pendente).toBe(-44);
    expect(e.aPagar).toBe(174); // 130 + 44
    expect(e.acertos[0].motivo).toMatch(/^Acréscimo de R\$\s?44,00/);
    const quase = { ...pagoNov, toneladasPagas: 18, fretePago: 274.4, liquidoPago: 174.4 };
    expect(montarExtrato(d, 'Sebastião David', dez, [{ ...quase, valorPorTPago: null }]).acertos).toHaveLength(0);
  });

  it('lançamento ainda sem pagamento não gera acerto; transferido diferente do combinado gera', () => {
    const e = montarExtrato(d, 'Sebastião David', dez, []);
    const informado: PagamentoFrete = { ...lancamentoDoExtrato(e, '2027-01-02'), id: 'p3' };
    expect(informado).toMatchObject({ status: 'informado', pagoEm: '', liquidoPago: 130 });
    const jan = { de: '2027-01-01', ate: '2027-01-31' };
    expect(montarExtrato(d, 'Sebastião David', jan, [informado]).acertos).toHaveLength(0);
    // o extrato do mesmo período, já informado com o desconto, continua mostrando o desconto
    const comDesconto = montarExtrato(d, 'Sebastião David', dez, [pagoNov]);
    const informadoDez: PagamentoFrete = { ...lancamentoDoExtrato(comDesconto, '2027-01-02'), id: 'p4' };
    expect(montarExtrato(d, 'Sebastião David', dez, [pagoNov, informadoDez]).totalAcertos).toBe(130);
    // pago só R$ 100 dos R$ 130 combinados: faltam R$ 30, acrescentados no próximo
    const pagoMenos: PagamentoFrete = { ...informado, status: 'pago', pagoEm: '2027-01-10', valorPago: 100 };
    const x = diferencaDoPagamento(d, pagoMenos, [pagoMenos]);
    expect([x.diferenca, x.explicacao.map((i) => i.valor)]).toEqual([-30, [-30]]);
    expect(x.explicacao[0].texto).toMatch(/Transferido R\$\s?100,00, o combinado \(nota fiscal\) era R\$\s?130,00/);
    expect(montarExtrato(d, 'Sebastião David', jan, [pagoMenos]).acertos[0].pendente).toBe(-30);
  });

  it('motoristas do período: os que têm carga e os com acerto pendente', () => {
    // um extrato por caminhão: a carga do substituto (José Cláudio no caminhão 4) vai para o titular
    expect(motoristasDoPeriodo(d, nov)).toEqual(['Claudinei Marques', 'Sebastião David']);
    expect(motoristasDoPeriodo({ ...d, cargas: [] }, dez, [pagoNov])).toEqual(['Sebastião David']);
  });

  it('descontos e acréscimos lançados à mão entram no valor a pagar e não viram acerto depois', () => {
    const e = montarExtrato(d, 'Sebastião David', dez, [], 0, undefined, [
      { tipo: 'desconto', valor: 30, obs: 'diesel' },
      { tipo: 'desconto', valor: 10, obs: 'adiantamento' },
      { tipo: 'acrescimo', valor: 5, obs: 'pedágio' },
    ]);
    expect(e.aPagar).toBe(130 - 30 - 10 + 5);
    const l = lancamentoDoExtrato(e, '2026-12-31');
    expect(l.ajustes).toHaveLength(3);
    const pago: PagamentoFrete = { ...l, id: 'pm', status: 'pago', pagoEm: '2027-01-05' };
    expect(diferencaDoPagamento(d, pago, []).diferenca).toBe(0);
  });

  it('conta corrente: frete como crédito, diesel e pagamento como débito; o saldo mostra o pago a mais', () => {
    const c = contaCorrente(d, 'Sebastião David', [pagoNov]);
    expect(c.map((l) => [l.data, l.tipo, l.credito, l.debito, l.saldo])).toEqual([
      ['2026-11-20', 'frete', 170, 0, 170],
      ['2026-11-29', 'frete', 104, 0, 274],
      ['2026-11-30', 'diesel', 0, 100, 174], // informado no fim do período (30/11)
      // a carga de 02/12 (R$ 130) já está paga na nota de novembro, que saiu R$ 202 a mais: inteira a nota
      ['2026-12-02', 'frete', 0, 0, 174],
      // pagou 376 (476 de frete − 100 de diesel) por 274 devidos: 174 devidos; dos 202 a mais, 130 pagam a carga de 02/12
      ['2026-12-02', 'pagamento', 0, 174, 0],
      ['2026-12-02', 'ajuste', 0, 72, -72], // faltam 72: as próximas cargas
    ]);
    const aj = c[c.length - 1];
    expect(aj.descricao).toMatch(/inclui as cargas seguintes para inteirar o valor/);
    expect(aj.detalhe).toMatch(/faltam R\$\s?72,00, inteirados com as próximas cargas/);
    // programado: aparece, mas não mexe no saldo
    const e = montarExtrato(d, 'Sebastião David', dez, [pagoNov]);
    const prog: PagamentoFrete = { ...lancamentoDoExtrato(e, '2026-12-05'), id: 'p9', aPagarEm: '2026-12-10', valorAPagar: 0 };
    const c2 = contaCorrente(d, 'Sebastião David', [pagoNov, prog]);
    expect(c2[c2.length - 1]).toMatchObject({ tipo: 'programado', informativa: true, saldo: -72 });
  });

  it('fechamento pela conta corrente: valor da nota = saldo − notas em aberto; descontos à mão entram no saldo', () => {
    // sem pagamento: tudo a pagar desde o começo
    const f0 = fechamentoDaConta(d, 'Sebastião David', [], [], '2026-11-30');
    expect([f0.desde, f0.saldoAnterior, f0.saldo, f0.valorNota]).toEqual(['0000-01-01', 0, 274, 274]);
    const l0 = lancamentoDaConta(f0, 'CXJ7E24', '2026-11-30');
    expect([l0.periodo.de, l0.periodo.ate, l0.liquidoPago, l0.contaCorrente]).toEqual(['2026-11-20', '2026-11-30', 274, true]);
    // informado e ainda não pago: o próximo fechamento desconta a nota em aberto
    const aberto: PagamentoFrete = { ...l0, id: 'f0' };
    const diesel = { id: 'm1', motorista: 'Sebastião David', data: '2026-12-02', tipo: 'desconto' as const, valor: 30, obs: 'diesel' };
    const f1 = fechamentoDaConta(d, 'Sebastião David', [aberto], [diesel], '2026-12-31');
    expect([f1.desde, f1.saldoAnterior, f1.saldo, f1.valorNota]).toEqual(['2026-12-01', 274, 274 + 130 - 30, 130 - 30]);
    expect(f1.movimentos.map((l) => [l.tipo, l.credito, l.debito])).toEqual([['frete', 130, 0], ['desconto', 0, 30]]);
    // pago: entra como débito e sai das notas em aberto
    const pago: PagamentoFrete = { ...aberto, status: 'pago', pagoEm: '2026-12-10', valorPago: 274 };
    const f2 = fechamentoDaConta(d, 'Sebastião David', [pago], [diesel], '2026-12-31');
    expect([f2.saldo, f2.valorNota, f2.abertos.length]).toEqual([100, 100, 0]);
    expect(diferencaDoPagamento(d, pago, [pago]).diferenca).toBe(0);
    // fechamento anterior informado DEPOIS da data escolhida (cargas até 30/11, informado em 15/12) e um novo
    // fechamento até 10/12: a nota em aberto continua descontada (antes saía em dobro, porque só contava o informado até a data)
    const informadoDepois: PagamentoFrete = { ...aberto, informadoEm: '2026-12-15' };
    const f3 = fechamentoDaConta(d, 'Sebastião David', [informadoDepois], [diesel], '2026-12-10');
    expect([f3.saldo, f3.abertos.length, f3.valorNota]).toEqual([274 + 130 - 30, 1, 130 - 30]);
  });

  it('explicação do erro de cálculo: como foi pago, como deveria ser, a diferença e de onde vem', () => {
    const ex = explicacaoDoErro(d, pagoNov, [pagoNov]).join('\n');
    expect(ex).toMatch(/COMO FOI PAGO \(cargas de 17\/11\/2026 a 30\/11\/2026\)/);
    expect(ex).toMatch(/Frete: 28,0 t × R\$\s?17,00 \(todos os talhões\) = R\$\s?476,00/);
    expect(ex).toMatch(/\(−\) Diesel: R\$\s?100,00/);
    expect(ex).toMatch(/= Valor da nota: R\$\s?376,00/);
    expect(ex).toMatch(/TL 18A - PD: 8,0 t × R\$\s?13,00 .* = R\$\s?104,00/);
    expect(ex).toMatch(/Frete devido: 18,0 t = R\$\s?274,00/);
    expect(ex).toMatch(/= Valor certo: R\$\s?174,00/);
    expect(ex).toMatch(/DIFERENÇA: R\$\s?376,00 − R\$\s?174,00 = R\$\s?202,00 pagos a mais/);
    expect(ex).toMatch(/• TL 18A - PD: pago a R\$\s?17,00\/t/);
    // valor informado acima da própria conta (erro ao passar o valor), ainda não pago
    const e = montarExtrato(d, 'Sebastião David', dez, []);
    const inf: PagamentoFrete = { ...lancamentoDoExtrato(e, '2026-12-05'), id: 'i1', liquidoPago: 150 };
    const ex2 = explicacaoDoErro(d, inf, [inf]).join('\n');
    expect(ex2).toMatch(/COMO FOI INFORMADO/);
    expect(ex2).toMatch(/Valor da nota informado: R\$\s?150,00 \(R\$\s?20,00 a mais que a própria conta/);
    expect(ex2).toMatch(/DIFERENÇA: R\$\s?150,00 − R\$\s?130,00 = R\$\s?20,00 a mais na nota/);
    expect(explicacaoDoErro(d, { ...inf, liquidoPago: 130 }, [])).toEqual([]);
    // na conta corrente, a linha do ajuste traz a explicação
    const aj = contaCorrente(d, 'Sebastião David', [pagoNov]).find((l) => l.tipo === 'ajuste')!;
    expect(aj.explicacao!.join('\n')).toBe(ex);
  });

  it('erro de cálculo pela precificação: nota com R$ 17/t num talhão de R$ 13/t', () => {
    const e = montarExtrato(d, 'Sebastião David', dez, []); // 10 t no TL 18A (R$ 13) = R$ 130
    const inf: PagamentoFrete = { ...lancamentoDoExtrato(e, '2026-12-05'), id: 'i2', liquidoPago: 170, aPagarEm: '2026-12-10' };
    const ex = explicacaoDoErro(d, inf, [inf]).join('\n');
    expect(ex).toMatch(/Frete: 10,0 t × R\$\s?17,00 \(a mesma tarifa em todos os talhões\) = R\$\s?170,00/);
    expect(ex).toMatch(/= Valor da nota informado: R\$\s?170,00/);
    expect(ex).toMatch(/O erro de cálculo é proveniente da diferença na precificação dos fretes/);
    expect(ex).toMatch(/• Precificação do frete: TL 18A - PD \(até 10 km das trincheiras\) calculado a R\$\s?17,00\/t, o certo é R\$\s?13,00\/t: 10,0 t × R\$\s?4,00 = R\$\s?40,00 a mais/);
    expect(ex).not.toMatch(/erro ao passar o valor/);
    const linha = contaCorrente(d, 'Sebastião David', [inf]).find((l) => l.pagamentoId === 'i2')!;
    expect(linha.detalhe).toMatch(/proveniente da diferença na precificação dos fretes/);
    // agendado: na data do pagamento (10/12), com o dia do registro no detalhe
    expect(linha.data).toBe('2026-12-10');
    expect(linha.detalhe).toMatch(/^registrado em 05\/12\/2026/);
    // desconto lançado no extrato (ex.: diesel): no fim do período, não no dia do registro
    const comDiesel: PagamentoFrete = { ...inf, ajustes: [{ tipo: 'desconto', valor: 50, obs: 'Diesel' }] };
    const desc = contaCorrente(d, 'Sebastião David', [comDiesel]).find((l) => l.tipo === 'desconto')!;
    expect([desc.data, desc.descricao]).toEqual(['2026-12-31', 'Desconto: Diesel']);
  });

  it('cargas por fechamento: cada carga no lançamento que a contempla; as sem fechamento no fim', () => {
    const e = montarExtrato(d, 'Sebastião David', dez, [pagoNov]);
    const prog: PagamentoFrete = { ...lancamentoDoExtrato(e, '2026-12-05'), id: 'p9', aPagarEm: '2026-12-10' };
    const extra = carga('5', '2027-01-03', 'pd', 5);
    const d2 = { ...d, cargas: [...cargas, extra] };
    const g = cargasPorFechamento(d2, 'Sebastião David', [prog, pagoNov]);
    // dezembro já descontou 130 dos 202 a mais de novembro; os 72 que faltam inteiram com a carga de janeiro (R$ 65)
    expect(g.map((x) => [x.pagamento?.id ?? null, x.dias.map((y) => y.data), x.cargas, x.valor])).toEqual([
      ['p1', ['2026-11-20', '2026-11-29', '2027-01-03'], 3, 339],
      ['p9', ['2026-12-02'], 1, 130],
    ]);
    expect(g[0].dias[2].cargas[0].inteirar).toBe(true);
    // no extrato corrido, o frete de cada dia diz qual fechamento o contempla
    const c = contaCorrente(d2, 'Sebastião David', [pagoNov, prog]).filter((l) => l.tipo === 'frete');
    expect(c.map((l) => [l.data, l.cobertura!.pagamentos.map((p) => p.id), l.cobertura!.aFechar])).toEqual([
      ['2026-11-20', ['p1'], 0],
      ['2026-11-29', ['p1'], 0],
      ['2026-12-02', ['p9'], 0],
      ['2027-01-03', ['p1'], 0],
    ]);
    // a carga do substituto (José Cláudio) entra no caminhão 4, do Claudinei
    expect(cargasPorFechamento(d, 'Claudinei Marques', []).map((x) => [x.pagamento, x.cargas])).toEqual([[null, 1]]);
  });

  it('nota com valor a mais inclui as cargas seguintes até inteirar o valor; a última só em parte', () => {
    // nota de novembro a R$ 17 em tudo: 18 t × 17 = 306 − 100 de diesel = 206; o certo era 174 (R$ 32 a mais)
    const nota: PagamentoFrete = { ...pagoNov, toneladasPagas: 18, fretePago: 306, liquidoPago: 206 };
    const [i] = inteirarNotas(d, 'Sebastião David', [nota]);
    expect([i.excesso, i.coberto, i.falta]).toEqual([32, 32, 0]);
    expect(i.pedacos.map((x) => [x.carga.id, x.valor, x.toneladas, x.parcial])).toEqual([['3', 32, 2.462, true]]);
    expect(textoInteirar(i)).toEqual([expect.stringMatching(/^• 02\/12: parte da carga romaneio 3 \(2,5 t de 10,0 t\) = R\$\s?32,00$/)]);
    // na conta: a carga de 02/12 entra só com o que falta pagar dela (98); nenhum débito fica
    const c = contaCorrente(d, 'Sebastião David', [nota]);
    expect(c.map((l) => [l.data, l.tipo, l.credito, l.debito, l.saldo])).toEqual([
      ['2026-11-20', 'frete', 170, 0, 170],
      ['2026-11-29', 'frete', 104, 0, 274],
      ['2026-11-30', 'diesel', 0, 100, 174],
      ['2026-12-02', 'frete', 98, 0, 272],
      ['2026-12-02', 'pagamento', 0, 174, 98],
      ['2026-12-02', 'ajuste', 0, 0, 98],
    ]);
    // a carga fica metade em cada fechamento: 2,5 t na nota de novembro, o resto no próximo
    const g = cargasPorFechamento(d, 'Sebastião David', [nota]);
    expect(g.map((x) => [x.pagamento?.id ?? null, x.cargas, x.toneladas, x.valor])).toEqual([
      ['p1', 3, 20.462, 306],
      [null, 1, 7.538, 98],
    ]);
    // o próximo fechamento cobra só o resto da carga
    expect(fechamentoDaConta(d, 'Sebastião David', [nota], [], '2026-12-31').valorNota).toBe(98);
    // ainda não paga: a nota em aberto sai do saldo sem a parte que paga a carga seguinte
    const aberta: PagamentoFrete = { ...nota, status: 'informado', pagoEm: '' };
    const f = fechamentoDaConta(d, 'Sebastião David', [aberta], [], '2026-12-31');
    expect([f.saldo, f.inteiradas.p1.coberto, f.valorNota]).toEqual([272, 32, 98]);
    expect(explicacaoDoErro(d, aberta, [aberta]).join('\n')).toMatch(/COMO FICA: EM VEZ DE DESCONTO, A NOTA INCLUI AS CARGAS SEGUINTES/);
  });

  it('valor informado corrigido: o desconto não aplicado volta a ficar pendente; o resto vira acerto', () => {
    const l = { liquidoPago: 4045.14, acertos: [{ pagamentoId: 'nov', valor: 285.58, motivo: 'm' }] };
    expect(corrigirValorInformado(l, 4330.72)).toEqual({ liquidoPago: 4330.72, acertos: [] });
    expect(corrigirValorInformado(l, 4100)).toEqual({ liquidoPago: 4100, acertos: [{ pagamentoId: 'nov', valor: 230.72, motivo: 'm' }] });
    expect(corrigirValorInformado(l, 4000)).toEqual({ liquidoPago: 4000, acertos: l.acertos });
    // informado a menos do que o extrato: depois de pago, o que faltou é acrescentado
    const p: PagamentoFrete = {
      id: 'x', motorista: 'Sebastião David', placa: 'CXJ7E24', periodo: nov, pagoEm: '2026-12-02', toneladasPagas: 18, valorPorTPago: null,
      fretePago: 274, diesel: 0, acertos: [], liquidoPago: 264, origem: 'app', porCaminhao: true,
    };
    expect(diferencaDoPagamento(d, p, []).diferenca).toBe(-10);
  });

  it('extrato por caminhão: cargas do substituto no titular; pagamento antigo do substituto acerta no caminhão', () => {
    const e = montarExtrato(d, 'Claudinei Marques', nov, []);
    expect(e.cargas.map((c) => [c.id, c.motorista])).toEqual([['4', 'José Cláudio']]);
    expect(e.motoristas).toEqual([{ nome: 'José Cláudio', cargas: 1, toneladas: 9 }]);
    expect(lancamentoDoExtrato(e, '2026-12-01').porCaminhao).toBe(true);
    // fechamento antigo, um por motorista: José Cláudio recebeu por 10 t (eram 9) a R$ 17 no caminhão 4
    const pagoJose: PagamentoFrete = {
      id: 'pj', motorista: 'José Cláudio', placa: 'CRY4H95', periodo: nov, pagoEm: '2026-12-02', toneladasPagas: 10, valorPorTPago: 17,
      fretePago: 170, diesel: 0, acertos: [], liquidoPago: 170, origem: 'planilha',
    };
    const dez1 = montarExtrato(d, 'Claudinei Marques', dez, [pagoJose]);
    expect(dez1.acertos.map((a) => [a.pagamento.id, a.devido, a.pendente])).toEqual([['pj', 9 * 17, 17]]);
    expect(dez1.acertos[0].motivo).toContain('a José Cláudio');
  });

  it('planilha do que foi pago: uma linha por motorista; caminhão com substitutos e diesel no titular', () => {
    const linhas = [
      ['Peso líquido por caminhão - colheita de silagem'],
      ['Nº', 'Placa', 'Motorista', 'Período', 'Cargas', 'Total (t)', 'Média por carga (t)', 'valor', 'DIESEL', 'SALDO'],
      [4, 'CRY4H95', '2 motoristas', null, { formula: 'SUM(E4:E5)', result: 2 }, { formula: 'SUM(F4:F5)', result: 19 }, null, { formula: '17*F3', result: 323 }, 50, null],
      [null, null, '   ↳ Claudinei Marques', 'titular', 1, 10, null, null, null, null],
      [null, null, '   ↳ José Cláudio', '21/11 a 27/11', 1, 9, null, null, null, null],
      [5, 'CXJ7E24', 'Sebastião David', null, 2, 28, null, { sharedFormula: 'H3', result: 476 }, 100, null],
      ['Todos'],
    ];
    const r = lerPagamentosDaPlanilha(linhas as never, d, nov, '2026-12-02');
    expect(r.pagamentos.map((p) => [p.motorista, p.toneladasPagas, p.valorPorTPago, p.fretePago, p.diesel])).toEqual([
      ['Claudinei Marques', 10, 17, 170, 50],
      ['José Cláudio', 9, 17, 153, 0],
      ['Sebastião David', 28, 17, 476, 100],
    ]);
    expect(r.avisos).toEqual(['CRY4H95: "Claudinei Marques" não tem carga no app neste período (confira o nome).']);
  });
});
