// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PARAMETROS_PADRAO } from './calc';
import { CONFIG_FDN_PADRAO } from './fdn';
import { relatorioSilos } from './relatorioSilos';
import type { AmostraColheita, AmostraMilho, Carga, Talhao } from './tipos';

const talhoes: Talhao[] = [
  { id: 'a', nome: 'Talhão 1 - PD', areaHa: 10, capim: 'Mombaça' },
  { id: 'b', nome: 'Talhão 2 - PD', areaHa: 10, capim: 'Mombaça' },
];
const carga = (id: string, talhaoId: string, saidaEm: string, t: number, silo = 'TRINCHEIRA 01', msPct: number | null = null): Carga => ({
  id, talhaoId, saidaEm, silo, pesoBrutoKg: t * 1000 + 15000, taraKg: 15000, msPct,
});
const amostra = (id: string, talhaoId: string, coletadaEm: string, penn: [number, number, number, number], seco: number | null, silo = 'Trincheira 1'): AmostraColheita => ({
  id, talhaoId, coletadaEm, placa: 'ABC1D23', silo, peneira19G: penn[0], peneira8G: penn[1], peneira4G: penn[2], fundoG: penn[3], pesoUmidoG: seco == null ? null : 100, pesoSecoG: seco,
});

describe('relatório de formação dos silos', () => {
  const cargas = [
    carga('1', 'a', '2026-11-17T07:00', 20, 'TRINCHEIRA 01', 30),
    carga('2', 'a', '2026-11-17T09:00', 20, 'Trincheira 1', 26), // MS baixa
    carga('3', 'b', '2026-11-20T07:00', 60, 'Trincheira 1', 32), // depois de 2 dias parado
    carga('4', 'b', '2026-11-20T08:00', 10, ''), // sem silo
  ];
  const amostrasColheita = [
    amostra('x', 'a', '2026-11-17T08:00', [10, 50, 30, 10], 30), // 19 mm 10% ok · 4 mm 30% ok · fundo 10% fora (< 10%)
    amostra('y', 'a', '2026-11-17T10:00', [5, 60, 30, 5], null),
  ];
  const amostrasMilho: AmostraMilho[] = [
    { id: 'm', coletadaEm: '2026-11-26T08:00', silo: 'Trincheira 7', peneira6G: 0, peneira325G: 40, peneira2G: 40, peneira125G: 15, fundoG: 5, pesoUmidoG: 200, pesoSecoG: 124 },
  ];
  const r = relatorioSilos({ talhoes, cargas, coletas: [], amostras: [], amostrasColheita, amostrasMilho }, PARAMETROS_PADRAO, CONFIG_FDN_PADRAO);

  it('enchimento, origem, MS ponderada e volume', () => {
    expect(r.silos.map((s) => s.silo)).toEqual(['Trincheira 1', 'Trincheira 7']);
    const s = r.silos[0];
    expect(s.cargas).toBe(3);
    expect(s.tMV).toBeCloseTo(100);
    expect(s.msPct).toBeCloseTo((20 * 30 + 20 * 26 + 60 * 32) / 100);
    expect(s.inicio).toBe('2026-11-17');
    expect(s.fim).toBe('2026-11-20');
    expect(s.diasCorridos).toBe(4);
    expect(s.diasComCarga).toBe(2);
    expect(s.pausas).toEqual([{ de: '2026-11-18', ate: '2026-11-19', dias: 2 }]);
    expect(s.volumeM3).toBeCloseTo((100 * 1000) / 600);
    expect(s.origem.map((o) => [o.talhaoId, Math.round(o.pct)])).toEqual([['b', 60], ['a', 40]]);
    expect(s.tMSbaixa).toBeCloseTo(20);
    expect(r.semSilo).toEqual({ cargas: 1, tMV: 10 });
  });

  it('camadas por dia, Penn State e cobertura da amostragem', () => {
    const s = r.silos[0];
    expect(s.camadas.map((c) => [c.dia, c.tMV, c.tMVacumulado])).toEqual([['2026-11-17', 40, 40], ['2026-11-20', 60, 100]]);
    expect(s.camadas[0].msPct).toBeCloseTo(28);
    expect(s.penn!.n).toBe(2);
    expect(s.penn!.pct[3]).toBeCloseTo(7.5);
    expect(s.penn!.pctDentro[3]).toBe(50);
    expect(s.penn!.pctTodasMetas).toBe(50);
    expect(s.peFdn).toBeCloseTo(71 * ((0.9 + 0.95) / 2));
    expect(s.diasSemAmostra).toEqual([{ dia: '2026-11-20', tMV: 60 }]);
    expect(s.amostrasSemMS).toBe(1);
    expect(s.camadas[1].alertas).toContain('sem amostra de caminhão');
    expect(s.alertas.some((a) => a.includes('parado 2 dia(s)'))).toBe(true);
    expect(s.camadas[0].lista.map((l) => l.saidaEm)).toEqual(['2026-11-17T07:00', '2026-11-17T09:00']);
  });

  it('mistura de talhões no mesmo dia: toneladas de cada um e alerta', () => {
    const r2 = relatorioSilos(
      { talhoes, cargas: [carga('1', 'a', '2026-12-01T07:00', 30), carga('2', 'b', '2026-12-01T08:00', 10)], coletas: [], amostras: [], amostrasColheita: [], amostrasMilho: [] },
      PARAMETROS_PADRAO,
      CONFIG_FDN_PADRAO,
    );
    const c = r2.silos[0].camadas[0];
    expect(c.porTalhao).toEqual([{ talhaoId: 'a', nome: 'Talhão 1 - PD', cargas: 1, tMV: 30 }, { talhaoId: 'b', nome: 'Talhão 2 - PD', cargas: 1, tMV: 10 }]);
    expect(c.alertas[0]).toBe('mistura de 2 talhões no dia');
    expect(r2.silos[0].alertas.some((a) => a.startsWith('Mistura de talhões na mesma camada em 1 dia(s): 01/12 (Talhão 1 - PD 30 t, Talhão 2 - PD 10 t)'))).toBe(true);
  });

  it('milho reidratado: granulometria e MS frente às metas', () => {
    const m = r.silos[1].milho!;
    expect(m.n).toBe(1);
    expect(m.metas.map((x) => Math.round(x.pct))).toEqual([0, 80, 20]);
    expect(m.metas.every((x) => x.pctDentro === 100)).toBe(true);
    expect(m.msPct).toBeCloseTo(62);
    expect(m.pctMSok).toBe(100);
    expect(r.silos[1].alertas).toEqual([]);
  });
});
