import { describe, expect, it } from 'vitest';
import { faturasMaquinas, somarDias, totaisMaquinas } from './custoMaquinas';
import type { Carga, Talhao } from './tipos';

const carga = (id: string, talhaoId: string, saidaEm: string, liquidoT: number): Carga => ({ id, talhaoId, saidaEm, pesoBrutoKg: liquidoT * 1000 + 15000, taraKg: 15000 });

describe('custo das máquinas (Cottica & Grisuk)', () => {
  const finalizado: Talhao = { id: 't1', nome: 'Talhão 1', areaHa: 100, colheitaFinalizadaEm: '2026-11-16' };
  const emColheita: Talhao = { id: 't2', nome: 'Talhão 2', areaHa: 40, areaColhidaInformada: { ha: 10, data: '2026-11-18' } };
  const cargas = [
    carga('a', 't1', '2026-11-14T07:00', 25),
    carga('b', 't1', '2026-11-14T09:00', 25),
    carga('c', 't1', '2026-11-15T07:00', 50),
    carga('d', 't2', '2026-11-18T07:00', 30),
    { ...carga('e', 't2', '2026-11-18T08:00', 0), pesoBrutoKg: null, taraKg: null }, // aguardando pesagem
  ];
  const config = { formas: { t1: { '2026-11-14': 'colhedora' as const, '2026-11-15': 'conjunto' as const } }, pagas: {} };

  it('área do dia pela massa verde; preço pela forma de colher do dia; compactação em toda a área', () => {
    const [f1, f2] = faturasMaquinas([finalizado, emColheita], cargas, [], new Map(), [], config, '2026-11-20');
    expect(f1.talhao.id).toBe('t1');
    expect(f1.areaHa).toBe(100);
    expect(f1.dias.map((d) => d.ha)).toEqual([50, 50]);
    expect(f1.colheita).toBe(50 * 650 + 50 * 850);
    expect(f1.compactacao).toBe(100 * 150);
    expect(f1.total).toBe(90000);
    expect(f1.fim).toBe('2026-11-15');
    expect(f1.vencimento).toBe('2026-11-25');
    expect(f1.situacao).toBe('a vencer');
    expect(f1.semForma).toBe(0);

    expect(f2.areaHa).toBeCloseTo(10);
    expect(f2.semForma).toBe(1);
    expect(f2.total).toBe(1500); // só a compactação, até informar a forma de colher
    expect(f2.situacao).toBe('em colheita');
    expect(f2.vencimento).toBeNull();
  });

  it('vencida depois do prazo; paga sai do a pagar', () => {
    const [v] = faturasMaquinas([finalizado], cargas, [], new Map(), [], config, '2026-11-26');
    expect(v.situacao).toBe('vencida');
    const todas = faturasMaquinas([finalizado, emColheita], cargas, [], new Map(), [], config, '2026-11-26');
    expect(totaisMaquinas(todas)).toMatchObject({ aPagar: 90000, vencido: 90000, pago: 0, emColheita: 1500 });
    const pagas = faturasMaquinas([finalizado], cargas, [], new Map(), [], { ...config, pagas: { t1: { data: '2026-11-25', valor: 90000 } } }, '2026-11-26');
    expect(pagas[0].situacao).toBe('paga');
    expect(totaisMaquinas(pagas)).toMatchObject({ aPagar: 0, pago: 90000 });
  });

  it('dia sem o trator de compactação não cobra a compactação', () => {
    const [f] = faturasMaquinas([finalizado], cargas, [], new Map(), [], { ...config, semCompactacao: { t1: { '2026-11-15': true } } }, '2026-11-20');
    expect(f.dias.map((d) => d.trator)).toEqual([true, false]);
    expect(f.compactacao).toBe(50 * 150);
    expect(f.total).toBe(75000 + 7500);
  });

  it('dia colhido das duas maneiras: % só com a colhedora, o resto com o conjunto (padrão 50%)', () => {
    const ambas = { formas: { t1: { '2026-11-14': 'ambas' as const, '2026-11-15': 'ambas' as const } }, pctColhedora: { t1: { '2026-11-15': 30 } }, pagas: {} };
    const [f] = faturasMaquinas([finalizado], cargas, [], new Map(), [], ambas, '2026-11-20');
    expect(f.dias.map((d) => d.pctColhedora)).toEqual([50, 30]);
    expect(f.dias[0].colheita).toBeCloseTo(25 * 650 + 25 * 850);
    expect(f.dias[1].colheita).toBeCloseTo(15 * 650 + 35 * 850);
    expect(f.semForma).toBe(0);
  });

  it('soma dias atravessando o mês', () => {
    expect(somarDias('2026-11-25', 10)).toBe('2026-12-05');
  });
});
