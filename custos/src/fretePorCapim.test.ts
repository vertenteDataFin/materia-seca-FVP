import { describe, expect, it } from 'vitest';
import { centroDeCusto, maquinasPorCapim, ratear, totaisPorCapim, SEM_CARGAS } from './fretePorCapim';
import type { FaturaMaquinas } from '../../src/custoMaquinas';
import type { PagamentoFrete } from '../../src/extratoFrete';
import type { Carga, Talhao, Veiculo } from '../../src/tipos';

const talhao = (id: string, capim: string, acima10km: boolean): Talhao => ({ id, nome: `Talhão ${id}`, areaHa: 10, capim, freteAcima10km: acima10km } as Talhao);
const carga = (id: string, talhaoId: string, dia: string, t: number): Carga => ({ id, talhaoId, saidaEm: `${dia}T08:00`, placa: 'CPG0247', pesoBrutoKg: 15000 + t * 1000, taraKg: 15000 });
const veiculos: Veiculo[] = [{ id: 'v1', numero: 1, motorista: 'Vitor Alonso', placa: 'CPG0247' }];
const nota = (id: string, de: string, ate: string, liquidoPago: number, fretePago: number, diesel = 0): PagamentoFrete => ({
  id, motorista: 'Vitor Alonso', placa: 'CPG0247', periodo: { de, ate }, status: 'nota', pagoEm: '', toneladasPagas: 0, valorPorTPago: null,
  fretePago, diesel, acertos: [], liquidoPago, origem: 'app', porCaminhao: true,
});

describe('centro de custo por capim', () => {
  const talhoes = [talhao('a', 'Mombaça', false), talhao('b', 'Miyagi', true)];
  // 10 t a R$ 13 (Mombaça) + 10 t a R$ 17 (Miyagi) = R$ 300 de frete
  const cargas = [carga('c1', 'a', '2026-12-02', 10), carga('c2', 'b', '2026-12-03', 10), carga('c3', 'b', '2026-12-20', 5)];

  it('divide o valor da nota (com diesel descontado) na proporção do frete de cada capim', () => {
    const r = centroDeCusto({ cargas, talhoes, veiculos, pagamentos: [nota('n1', '2026-12-01', '2026-12-15', 240, 300, 60)] });
    expect(r.notas).toHaveLength(1);
    const [mombaca, miyagi] = r.notas[0].partes;
    expect([mombaca.capim, mombaca.toneladas, mombaca.frete, mombaca.valor]).toEqual(['Mombaça', 10, 130, 104]);
    expect([miyagi.capim, miyagi.toneladas, miyagi.frete, miyagi.valor]).toEqual(['Miyagi', 10, 170, 136]);
    // a carga de 20/12 ainda não está em nenhuma nota
    expect(r.aFechar).toEqual([{ capim: 'Miyagi', cargas: 1, toneladas: 5, frete: 85, valor: 85 }]);
    expect(totaisPorCapim(r.notas).map((p) => p.valor)).toEqual([104, 136]);
  });

  it('os centavos do arredondamento ficam na maior parte e a soma bate com a nota', () => {
    const partes = ratear(100, [
      { capim: 'Mombaça', cargas: 1, toneladas: 1, frete: 1, valor: 0 },
      { capim: 'Miyagi', cargas: 1, toneladas: 1, frete: 2, valor: 0 },
    ]);
    expect(partes.map((p) => p.valor)).toEqual([33.33, 66.67]);
  });

  it('nota sem cargas fica em "sem cargas"', () => {
    const r = centroDeCusto({ cargas: [], talhoes, veiculos, pagamentos: [nota('n1', '2026-12-01', '2026-12-15', 50, 0)] });
    expect(r.notas[0].partes).toEqual([{ capim: SEM_CARGAS, cargas: 0, toneladas: 0, frete: 0, valor: 50 }]);
  });
});

describe('máquinas por capim', () => {
  const fatura = (capim: string, total: number, situacao: FaturaMaquinas['situacao'], pago?: number): FaturaMaquinas =>
    ({ talhao: { id: capim + total, nome: 'T', areaHa: 10, capim } as Talhao, dias: [], areaHa: 10, finalizada: true, fim: null, vencimento: null, colheita: total - 100, compactacao: 100, total, semForma: 0, situacao, paga: pago ? { data: '2026-12-10', valor: pago } : null } as FaturaMaquinas);

  it('soma por capim do talhão, a paga pelo valor pago', () => {
    const r = maquinasPorCapim([fatura('Miyagi', 1000, 'a vencer'), fatura('Mombaça', 2000, 'paga', 1990), fatura('mombaça ', 500, 'em colheita')]);
    expect(r.map((x) => [x.capim, x.talhoes, x.valor, x.pago, x.aPagar, x.emColheita])).toEqual([
      ['Mombaça', 2, 2490, 1990, 0, 500],
      ['Miyagi', 1, 1000, 0, 1000, 0],
    ]);
  });
});
