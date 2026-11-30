import { describe, expect, it } from 'vitest';
import { granulometriaMilho, lancarSecoMilho, msMilho, proximoCodigoMilho, situacaoMSMilho } from './milhoReidratado';

describe('meta de MS do milho reidratado (60% a 64%)', () => {
  it('dentro, abaixo e acima, pelo valor mostrado (1 casa)', () => {
    expect([59.9, 59.96, 60, 62, 64, 64.04, 64.1, null].map(situacaoMSMilho)).toEqual(['abaixo', 'ok', 'ok', 'ok', 'ok', 'ok', 'acima', null]);
  });
});

const pesos = (p6: number | null, p325: number, p2: number, p125: number, f: number) => ({
  peneira6G: p6, peneira325G: p325, peneira2G: p2, peneira125G: p125, fundoG: f,
});

describe('milho reidratado', () => {
  it('% por peneira e metas (6 mm = 0% · 3,25+2 ≥ 75% · 1,25+fundo ≤ 25%)', () => {
    const g = granulometriaMilho(pesos(0, 40, 40, 15, 5))!;
    expect(g.totalG).toBe(100);
    expect(g.pct).toEqual([0, 40, 40, 15, 5]);
    expect(g.metas.map((m) => [m.meta.chave, m.pct, m.ok])).toEqual([['p6', 0, true], ['medio', 80, true], ['fino', 20, true]]);
  });

  it('fora da meta: algo retido em 6 mm, médio abaixo de 75%, fino acima de 25%', () => {
    const g = granulometriaMilho(pesos(2, 30, 40, 20, 8))!;
    expect(g.metas.map((m) => m.ok)).toEqual([false, false, false]);
    // limites: exatamente 75% e 25% estão dentro
    expect(granulometriaMilho(pesos(0, 40, 35, 20, 5))!.metas.map((m) => m.ok)).toEqual([true, true, true]);
  });

  it('sem todos os pesos não calcula; MS e código do dia', () => {
    expect(granulometriaMilho(pesos(null, 40, 40, 15, 5))).toBeNull();
    expect(msMilho({ pesoUmidoG: 100, pesoSecoG: 64 })).toBe(64);
    // seco lançado sem úmido: vale o padrão de 200 g
    const campos = lancarSecoMilho({ pesoUmidoG: null }, 128);
    expect(campos).toEqual({ pesoSecoG: 128, pesoUmidoG: 200 });
    expect(msMilho(campos as { pesoUmidoG: number; pesoSecoG: number })).toBe(64);
    expect(proximoCodigoMilho('2026-11-26T08:00', [{ codigo: 'MR-2611-1' }, { codigo: 'MR-2611-3' }, { codigo: 'MR-2511-9' }])).toBe('MR-2611-4');
    expect(proximoCodigoMilho('2026-11-27T08:00', [{ codigo: 'MR-2611-1' }])).toBe('MR-2711-1');
  });
});
