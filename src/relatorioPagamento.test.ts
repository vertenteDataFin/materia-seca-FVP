// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { lerInfoPagamento, montarRelatorioPagamento, valorPorTDaPlanilha, valorPorTDoTalhao } from './relatorioPagamento';
import type { Carga, Talhao, Veiculo } from './tipos';

const talhoes = [
  { id: 't2', nome: 'Talhão 2A', fazenda: 'Cauaçu', areaHa: 50, colheitaFinalizadaEm: '2026-11-28', distanciaTrincheiraKm: 12 },
  { id: 't18', nome: 'Talhão 18A', fazenda: 'Pedra', areaHa: 50 },
] as Talhao[];
const veiculos: Veiculo[] = [
  { id: 'v1', numero: 1, motorista: 'Vitor Alonso', placa: 'CPG0247' },
  { id: 'v4', numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95', substituicoes: [{ motorista: 'José Cláudio', de: '2026-11-21', ate: '2026-11-27' }] },
];
const carga = (id: string, saidaEm: string, talhaoId: string, placa: string, motorista: string, liquido: number): Carga => ({
  id, talhaoId, saidaEm, placa, motorista, pesoBrutoKg: 15000 + liquido, taraKg: 15000, romaneio: id,
});
const cargas = [
  carga('1', '2026-11-20T08:00', 't2', 'CPG0247', 'Vitor Alonso', 8000),
  carga('2', '2026-11-21T08:00', 't2', 'CPG0247', 'Vitor Alonso', 9000),
  carga('3', '2026-11-29T08:00', 't18', 'CPG0247', 'Vitor Alonso', 7000),
  carga('4', '2026-11-20T09:00', 't2', 'CRY-4H95', 'Claudinei Marques', 10000),
  carga('5', '2026-11-22T09:00', 't2', 'CRY4H95', 'José Cláudio', 11000),
  carga('6', '2026-12-02T09:00', 't18', 'CRY4H95', 'Claudinei Marques', 12000), // fora do período (e última do 18A)
  { ...carga('7', '2026-11-25T09:00', 't18', 'CPG0247', 'Vitor Alonso', 0), pesoBrutoKg: null, taraKg: null }, // sem peso
];

describe('relatório de pagamento', () => {
  const rel = montarRelatorioPagamento({ cargas, talhoes, veiculos }, { de: '2026-11-01', ate: '2026-11-30' });

  it('peso líquido por caminhão, separado por motorista e talhão, só do período', () => {
    expect(rel.caminhoes.map((c) => [c.numero, c.placa, c.n, c.t])).toEqual([[1, 'CPG0247', 3, 24], [4, 'CRY4H95', 2, 21]]);
    expect(rel.caminhoes[0].linhas.map((l) => [l.talhaoId, l.n, l.t])).toEqual([['t2', 2, 17], ['t18', 1, 7]]);
    // titular primeiro, depois o substituto
    expect(rel.caminhoes[1].linhas.map((l) => [l.motorista, l.t])).toEqual([['Claudinei Marques', 10], ['José Cláudio', 11]]);
    expect(rel.cargas).toHaveLength(5);
  });

  it('situação do talhão: finalizado com a data; em colheita com a última carga (mesmo fora do período)', () => {
    expect(rel.talhoes.map((t) => [t.talhaoId, t.finalizada, t.data, t.n, t.t])).toEqual([
      ['t2', true, '2026-11-28', 4, 38],
      ['t18', false, '2026-12-02', 1, 7],
    ]);
    expect(rel.caminhoes[0].linhas[1].situacao).toBe('Em colheita · última carga 02/12/2026');
    expect(rel.caminhoes[0].linhas[0].situacao).toBe('Finalizada em 28/11/2026');
  });

  it('frete por talhão: até 10 km R$ 13/t, mais de 10 km R$ 17/t', () => {
    expect(rel.talhoes.map((t) => [t.talhaoId, t.frete.acima10km, t.frete.origem])).toEqual([['t2', true, 'distância informada'], ['t18', true, 'sem contorno']]);
    expect(valorPorTDoTalhao(false)).toBe(13);
    expect(valorPorTDoTalhao(true)).toBe(17);
    expect(valorPorTDoTalhao(false, { ate10km: 12, acima10km: 18 })).toBe(12);
  });

  it('planilha de pagamento: por placa, valor por t da fórmula, link da nota mantido', () => {
    const info = lerInfoPagamento([
      ['Peso líquido por caminhão'],
      [],
      ['Nº', 'Placa', 'Motorista', 'valor', 'DIESEL', 'Nome da nota', 'NFSe', 'CNPJ', 'Nome da conta', 'Banco', 'Agencia', 'Conta'],
      [1, 'CPG-0247', 'Vitor', { formula: '17*F5', result: 5519.9 }, 1189.18, 'Vitor', { formula: 'HYPERLINK("C:\\x\\1.pdf","Nota Vitor")', result: 'Nota Vitor' }, '00.000.000/0001-00', 'CNPJ', '0001', '1234', '12345-6'],
      [4, 'CRY4H95', '3 motoristas', { formula: '17*F8', result: 0 }, 693.85, 'Isis', null, null, 'Isis', 'Sicredi', 914, '1234-5'],
      ['Todos'],
    ] as never);
    expect([...info.keys()]).toEqual(['CPG0247', 'CRY4H95']);
    const v = info.get('CPG0247')!;
    expect(v.valorPorT).toBe(17);
    expect(v.diesel).toBeCloseTo(1189.18);
    expect(v.nfse).toEqual({ texto: 'Nota Vitor', formula: 'HYPERLINK("C:\\x\\1.pdf","Nota Vitor")' });
    expect(info.get('CRY4H95')!.agencia).toBe('914');
    expect(valorPorTDaPlanilha(info)).toBe(17);
    expect(() => lerInfoPagamento([['sem cabeçalho']] as never)).toThrow(/Placa/);
  });
});
