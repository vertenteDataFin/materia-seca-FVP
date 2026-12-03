import { describe, expect, it } from 'vitest';
import { relatorioPagamentoApi } from './apiRelatorio';
import { periodoDosParametros } from './periodo';
import type { Carga, Talhao, Veiculo } from './tipos';

const talhoes = [
  { id: 't2', nome: 'Talhão 2A - CAU', fazenda: 'Faz. Caua', areaHa: 50, colheitaFinalizadaEm: '2026-11-27' },
  { id: 't18', nome: 'Talhão 18A - PD', fazenda: 'Pedra', areaHa: 50, distanciaTrincheiraKm: 3 },
] as Talhao[];
const veiculos: Veiculo[] = [{ id: 'v5', numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' }];
const carga = (id: string, saidaEm: string, talhaoId: string, bruto: number): Carga => ({
  id, talhaoId, saidaEm, placa: 'CXJ7E24', motorista: 'Sebastião David', pesoBrutoKg: bruto, taraKg: 10000, romaneio: id,
});

describe('API do relatório de pagamento', () => {
  it('pesos e valores por caminhão e talhão, diesel do mês e saldo; sem dados bancários', () => {
    const r = relatorioPagamentoApi(
      { cargas: [carga('1', '2026-11-20T08:00', 't2', 20000), carga('2', '2026-11-30T15:35', 't18', 18000), carga('3', '2026-12-01T08:00', 't18', 18000)], talhoes, veiculos },
      { '2026-11': { CXJ7E24: 450.51 } },
      { de: '2026-11-01', ate: '2026-11-30' },
      undefined,
      new Date('2026-12-03T12:00:00Z'),
    );
    expect(r.totais).toEqual({ cargas: 2, toneladas: 18, valor: 274, diesel: 450.51, saldo: -176.51 });
    const c = r.caminhoes[0];
    expect([c.numero, c.placa, c.cargas, c.toneladas, c.valor, c.diesel, c.saldo]).toEqual([5, 'CXJ7E24', 2, 18, 274, 450.51, -176.51]);
    expect(c.porTalhao.map((l) => [l.talhaoId, l.valorPorT, l.toneladas, l.valor, l.trecho.acima10km])).toEqual([
      ['t2', 17, 10, 170, true],
      ['t18', 13, 8, 104, false],
    ]);
    expect(c.porTalhao[0].colheita).toEqual({ finalizada: true, data: '2026-11-27', texto: 'Finalizada em 27/11/2026' });
    expect(JSON.stringify(r)).not.toMatch(/cnpj|banco|agencia|conta/i);
  });

  it('carga com peso fora do normal vem marcada e com aviso', () => {
    const r = relatorioPagamentoApi({ cargas: [carga('12924', '2026-11-30T15:35', 't18', 185220)], talhoes, veiculos }, {}, { de: '2026-11-01', ate: '2026-11-30' });
    expect(r.cargas[0].pesoSuspeito).toBe(true);
    expect(r.avisos[0]).toMatch(/romaneio 12924/);
    expect(r.caminhoes[0].diesel).toBeNull();
  });

  it('período pelos parâmetros da URL', () => {
    expect(periodoDosParametros({ mes: '2026-11' })).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(periodoDosParametros({ mes: '2026-02' })).toEqual({ de: '2026-02-01', ate: '2026-02-28' });
    expect(periodoDosParametros({ de: '2026-11-17', ate: '2026-12-03' })).toEqual({ de: '2026-11-17', ate: '2026-12-03' });
    expect(periodoDosParametros({ mes: '2026-13' })).toHaveProperty('erro');
    expect(periodoDosParametros({ de: '2026-12-03', ate: '2026-11-17' })).toHaveProperty('erro');
    expect(periodoDosParametros({})).toHaveProperty('erro');
  });
});
