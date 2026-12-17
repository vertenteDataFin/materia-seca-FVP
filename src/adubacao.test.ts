import { describe, expect, it } from 'vitest';
import { doseHa, resumoAdubacao, type Adubacao } from './adubacao';

const ad = (id: string, talhaoId: string, data: string, quantidade: number, areaHa: number): Adubacao => ({
  id, talhaoId, data, quantidade, unidade: 't', areaHa, criadoEm: `${data}T10:00:00Z`,
});

describe('adubação', () => {
  it('dose por hectare', () => {
    expect(doseHa({ quantidade: 12, areaHa: 30 })).toBeCloseTo(0.4);
    expect(doseHa({ quantidade: 12, areaHa: 0 })).toBeNull();
  });

  it('situação: sem corte, aguardando, parcial e completa', () => {
    const t = { id: 'a', areaHa: 40, colheitaFinalizadaEm: null };
    expect(resumoAdubacao(t, []).situacao).toBe('semCorte');
    expect(resumoAdubacao({ ...t, colheitaFinalizadaEm: '2026-12-10' }, []).situacao).toBe('aguardando');
    const parcial = resumoAdubacao(t, [ad('1', 'a', '2026-12-12', 8, 20), ad('x', 'b', '2026-12-12', 8, 20)]);
    expect(parcial.situacao).toBe('parcial');
    expect(parcial.fracao).toBeCloseTo(0.5);
    const completa = resumoAdubacao(t, [ad('1', 'a', '2026-12-12', 8, 20), ad('2', 'a', '2026-12-13', 8, 19)]);
    expect(completa.situacao).toBe('completa');
    expect(completa.totais.t).toBe(16);
    expect(completa.ultimaData).toBe('2026-12-13');
  });
});
