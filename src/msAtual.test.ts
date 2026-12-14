import { describe, expect, it } from 'vitest';
import { msAtualPorTalhao } from './msAtual';
import type { Amostra, AmostraColheita, Coleta } from './tipos';

const coleta = (id: string, talhaoId: string, data: string) => ({ id, talhaoId, data, areaAmostralM2: 1 }) as unknown as Coleta;
// ponto de campo com MS: pesos da bandeja (úmido 100 g, seco 25 g → 25%)
const ponto = (coletaId: string, seco: number) => ({ id: `${coletaId}-${seco}`, coletaId, ponto: 1, pesoVerdeKg: 3, pesoUmidoG: 100, pesoSecoG: seco }) as unknown as Amostra;
const caminhao = (talhaoId: string, coletadaEm: string, seco: number) => ({ id: `${talhaoId}-${coletadaEm}-${seco}`, talhaoId, coletadaEm, pesoUmidoG: 100, pesoSecoG: seco }) as unknown as AmostraColheita;

describe('msAtualPorTalhao', () => {
  it('fica com a amostragem mais recente, de campo ou de caminhão', () => {
    const coletas = [coleta('c1', 't1', '2026-12-01'), coleta('c2', 't2', '2026-12-10')];
    const porColeta = new Map([['c1', [ponto('c1', 22)]], ['c2', [ponto('c2', 30)]]]);
    const cam = [caminhao('t1', '2026-12-05T08:00', 26), caminhao('t1', '2026-12-05T10:00', 28), caminhao('t2', '2026-12-08T09:00', 24)];
    const r = msAtualPorTalhao(coletas, porColeta, cam);
    // t1: caminhão (05/12) é mais novo que o campo (01/12): média do dia = 27%
    expect(r.get('t1')).toMatchObject({ origem: 'caminhão', data: '2026-12-05', n: 2 });
    expect(r.get('t1')!.msPct).toBeCloseTo(27);
    // t2: campo (10/12) é mais novo que o caminhão (08/12)
    expect(r.get('t2')).toMatchObject({ origem: 'campo', data: '2026-12-10' });
    expect(r.get('t2')!.msPct).toBeCloseTo(30);
  });

  it('no mesmo dia vale o caminhão; sem MS nenhuma o talhão fica de fora', () => {
    const coletas = [coleta('c1', 't1', '2026-12-05'), coleta('c3', 't3', '2026-12-05')];
    const porColeta = new Map([['c1', [ponto('c1', 22)]], ['c3', [{ ...ponto('c3', 0), pesoSecoG: null } as unknown as Amostra]]]);
    const r = msAtualPorTalhao(coletas, porColeta, [caminhao('t1', '2026-12-05T15:00', 31)]);
    expect(r.get('t1')).toMatchObject({ origem: 'caminhão' });
    expect(r.has('t3')).toBe(false);
  });
});
