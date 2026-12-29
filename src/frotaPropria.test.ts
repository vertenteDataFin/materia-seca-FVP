import { describe, expect, it } from 'vitest';
import { cargasDoMotorista, motoristasDoPeriodo } from './extratoFrete';
import { ehFrotaPropria, placaCorrigida } from './placas';
import { montarRelatorioPagamento } from './relatorioPagamento';
import { nomeCaminhao, veiculoDaCarga } from './veiculos';
import type { Carga, Talhao, Veiculo } from './tipos';

const veiculos = [{ id: 'v4', numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95' }] as Veiculo[];
const talhoes = [{ id: 't1', nome: 'Pivô 1', fazenda: 'Confinamento' }] as Talhao[];
const carga = (id: string, placa: string, obs?: string) =>
  ({ id, talhaoId: 't1', placa, saidaEm: '2026-12-19T08:40', pesoBrutoKg: 20000, taraKg: 12000, observacoes: obs }) as unknown as Carga;
const cargas = [carga('a', 'CA4'), carga('b', 'CA04'), carga('c', 'CA3', 'MOTORISTA 4'), carga('d', 'CRY4H95')];
const d = { cargas, talhoes, veiculos };
const periodo = { de: '2026-12-01', ate: '2026-12-31' };

describe('frota da fazenda (CA03/CA3, CA04/CA4)', () => {
  it('CA3 e CA4 são as mesmas placas que CA03 e CA04', () => {
    expect(placaCorrigida('CA4')).toBe('CA04');
    expect(placaCorrigida('ca 3')).toBe('CA03');
    expect(['CA3', 'CA03', 'CA4', 'CA04'].every((p) => ehFrotaPropria(p))).toBe(true);
    expect(ehFrotaPropria('CRY4H95')).toBe(false);
    expect(nomeCaminhao(veiculos, 'CA4')).toBe('Frota da fazenda (CA04)');
  });

  it('não têm frete a pagar: fora das contas, dos fechamentos e do relatório de pagamento', () => {
    expect(motoristasDoPeriodo(d, periodo)).toEqual(['Claudinei Marques']);
    expect(cargasDoMotorista(d, '—', periodo)).toEqual([]);
    const rel = montarRelatorioPagamento(d, periodo);
    expect(rel.caminhoes.map((c) => c.placa)).toEqual(['CRY4H95']);
    expect(rel.cargas).toHaveLength(1);
    expect(rel.talhoes[0].n).toBe(1);
  });

  it('o "MOTORISTA 4" da observação não passa a carga da frota para o caminhão 4', () => {
    expect(veiculoDaCarga(veiculos, 'CA3', 'MOTORISTA 4')).toBeUndefined();
  });
});
