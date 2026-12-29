import { describe, expect, it } from 'vitest';
import { lerLinhasAgro, planoAgro, type LinhaAgro } from './sincronizarAgro';
import type { Carga } from './tipos';

const utc = (s: string) => new Date(`${s}Z`);

describe('relatório do Agro 1', () => {
  it('lê as colunas pelo nome do cabeçalho', () => {
    const tabela = [
      ['Data Carga', 'Número Romaneio', 'Peso Total', 'Peso Líquido', 'Peso Tara', 'Talhão', 'Depósito', 'Placa Motorista', 'Hora Entrada'],
      [utc('2026-11-17T00:00'), 3299, 15920, 5840, 10080, 'CAU - TALHAO 2', 'PD - DEPOSITO TRINCHEIRA 01', 'CPG0247 - VITOR ALONSO', '18:19:33'],
      ['Total', null, null, null, null, null, null, null, null],
    ];
    const [l, ...resto] = lerLinhasAgro(tabela);
    expect(resto).toHaveLength(0);
    expect(l).toMatchObject({ romaneio: '3299', dia: '2026-11-17', pesadoEm: '2026-11-17T18:19', totalKg: 15920, taraKg: 10080, liquidoKg: 5840, textoTalhao: 'CAU TALHÃO 2', silo: 'Trincheira 1', placa: 'CPG0247', motoristaRelatorio: 'Vitor Alonso' });
  });

  it('reconhece a trincheira com erro de digitação e pelo código do depósito', () => {
    const cab = ['Data Carga', 'Código Depósito', 'Número Romaneio', 'Peso Total', 'Peso Tara', 'Talhão', 'Depósito'];
    const tabela = [
      cab,
      [utc('2026-12-10T00:00'), 669, 1, 18000, 9000, 'PIVO 02', 'PD - DEPOSITO TRINCHEIRA 02'],
      [utc('2026-12-10T00:00'), 669, 2, 18000, 9000, 'PIVO 02', 'PD - DEPOSITO PIVO'],
      [utc('2026-12-10T00:00'), 670, 3, 18000, 9000, 'PIVO 02', 'PD - DEPOSITO RINCHEIRA 03'],
      [utc('2026-12-10T00:00'), 671, 4, 18000, 9000, 'PIVO 02', 'PD - OUTRO'],
    ];
    expect(lerLinhasAgro(tabela).map((l) => l.silo)).toEqual(['Trincheira 2', 'Trincheira 2', 'Trincheira 3', '']);
  });

  it('casa pelo romaneio e dia; corrige, inclui e exclui só no período e só cargas pesadas', () => {
    const l = (romaneio: string, pesadoEm: string, talhaoAgro = 'T2', placa = 'AAA1111', totalKg = 18000): LinhaAgro => ({
      romaneio, dia: pesadoEm.slice(0, 10), pesadoEm, totalKg, taraKg: 9000, liquidoKg: totalKg - 9000, talhaoAgro, textoTalhao: talhaoAgro, silo: 'Trincheira 1', deposito: '', placa, motoristaRelatorio: '',
    });
    const c = (id: string, romaneio: string | undefined, saidaEm: string, talhaoId = 't2', placa = 'AAA1111', pesoBrutoKg: number | null = 18000): Carga => ({
      id, romaneio, saidaEm, talhaoId, placa, pesoBrutoKg, taraKg: pesoBrutoKg == null ? null : 9000, silo: 'Trincheira 1',
    });
    const linhas = [l('1', '2026-11-17T10:00'), l('2', '2026-11-17T11:00'), l('3', '2026-11-20T10:00', 'T21'), l('4', '2026-11-20T11:00', 'T2', 'AAA1111', 18500), l('5', '2026-11-20T12:00')];
    const cargas = [
      c('a', '1', '2026-11-17T10:00'), // igual
      c('b', '2', '2026-11-18T11:00'), // data diferente (mesmo romaneio e caminhão)
      c('c', '3', '2026-11-20T10:00', 't18'), // talhão errado
      c('d', '4', '2026-11-20T11:00'), // peso diferente
      c('e', '9', '2026-11-19T10:00'), // não está no Agro: exclui
      c('f', '1', '2026-11-30T10:00'), // romaneio reutilizado em outro dia, fora do período: fica
      c('g', undefined, '2026-11-19T15:00', 't2', 'AAA1111', null), // aguardando pesagem: fica
    ];
    const p = planoAgro(linhas, cargas, (x) => ({ T2: 't2', T21: 't21' })[x.talhaoAgro]);
    expect([p.de, p.ate, p.iguais]).toEqual(['2026-11-17', '2026-11-20', 1]);
    expect(p.corrigir.map((k) => [k.carga.id, k.mudou])).toEqual([['b', ['data']], ['c', ['talhão']], ['d', ['peso']]]);
    expect(p.corrigir[0].campos.saidaEm).toBe('2026-11-17T11:00');
    expect(p.corrigir[1].campos).toEqual({ talhaoId: 't21' });
    expect(p.incluir.map((x) => x.romaneio)).toEqual(['5']);
    expect(p.excluir.map((x) => x.id)).toEqual(['e']);
  });

  it('arquivo de um talhão só não exclui cargas de outros talhões no período', () => {
    const linha: LinhaAgro = { romaneio: '7', dia: '2026-12-08', pesadoEm: '2026-12-08T10:00', totalKg: 18000, taraKg: 9000, liquidoKg: 9000, talhaoAgro: 'T23', textoTalhao: 'T23', silo: '', deposito: '', placa: 'X', motoristaRelatorio: '' };
    const c = (id: string, talhaoId: string): Carga => ({ id, romaneio: id, saidaEm: '2026-12-08T09:00', talhaoId, placa: 'Y', pesoBrutoKg: 18000, taraKg: 9000 });
    const p = planoAgro([linha], [c('9', 't21'), c('8', 't23')], () => 't23');
    expect(p.excluir.map((x) => x.id)).toEqual(['8']);
  });

  it('linha de talhão que não está no app fica de fora (não inclui)', () => {
    const linha: LinhaAgro = { romaneio: '7', dia: '2026-12-08', pesadoEm: '2026-12-08T10:00', totalKg: 18000, taraKg: 9000, liquidoKg: 9000, talhaoAgro: 'T23', textoTalhao: 'T23', silo: '', deposito: '', placa: 'X', motoristaRelatorio: '' };
    const p = planoAgro([linha], [], () => undefined);
    expect([p.incluir.length, p.semTalhao.length]).toEqual([0, 1]);
  });

  it('o mesmo nº de romaneio em produtores diferentes (Pedra e Confinamento) são cargas diferentes', () => {
    const linha: LinhaAgro = { romaneio: '500', dia: '2026-12-15', pesadoEm: '2026-12-15T10:00', totalKg: 19000, taraKg: 9000, liquidoKg: 10000, talhaoAgro: 'PIVO 01', textoTalhao: 'PIVO 01', silo: '', deposito: '', placa: 'AAA1111', motoristaRelatorio: '' };
    // carga do TL 18B (Pedra) com o mesmo romaneio, no mesmo dia
    const tl18: Carga = { id: 'x', romaneio: '500', saidaEm: '2026-12-15T09:00', talhaoId: 'tl18b', placa: 'BBB2222', pesoBrutoKg: 18000, taraKg: 9000 };
    const produtor = (id: string) => ({ tl18b: 'pedra', pivo1: 'confinamento' })[id];
    const p = planoAgro([linha], [tl18], () => 'pivo1', produtor);
    expect(p.corrigir).toEqual([]);
    expect(p.incluir.map((l) => l.romaneio)).toEqual(['500']);
    // o TL 18B não está no relatório: a carga dele fica
    expect(p.excluir).toEqual([]);
  });

  it('romaneio repetido no mesmo dia em dois caminhões (14111): cada linha casa com a carga do seu caminhão', () => {
    const l = (placa: string, hora: string, totalKg: number): LinhaAgro => ({ romaneio: '14111', dia: '2026-12-21', pesadoEm: `2026-12-21T${hora}`, totalKg, taraKg: 10000, liquidoKg: totalKg - 10000, talhaoAgro: 'TL 17C', textoTalhao: 'TL 17C', silo: '', deposito: '', placa, motoristaRelatorio: '' });
    const c = (id: string, placa: string, hora: string, pesoBrutoKg: number): Carga => ({ id, romaneio: '14111', saidaEm: `2026-12-21T${hora}`, talhaoId: 't17c', placa, pesoBrutoKg, taraKg: 10000 });
    // as linhas na ordem inversa das cargas: antes casava a primeira linha com a primeira carga do dia
    const p = planoAgro([l('BXF7877', '12:56', 17340), l('CKZ3D25', '16:06', 18960)], [c('ckz', 'CKZ3D25', '16:06', 18960), c('bxf', 'BXF7877', '12:56', 17340)], () => 't17c');
    expect(p.corrigir).toEqual([]);
    expect([p.iguais, p.incluir.length, p.excluir.length]).toEqual([2, 0, 0]);
  });
});
