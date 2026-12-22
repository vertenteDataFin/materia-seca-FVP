// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { definirRepositorio } from './dados';
import { RepositorioMemoria } from './repositorio';
import { acertarMotoristas, corrigirPlacasRegistradas, editarSubstituicao, importarVeiculosIniciais, incluirMotorista, motoristaNaData, textoPeriodo, veiculoDaCarga, veiculoDaPlaca, VEICULOS_INICIAIS } from './veiculos';
import type { Veiculo } from './tipos';

let repo: RepositorioMemoria;

beforeEach(() => {
  repo = new RepositorioMemoria();
  repo.iniciar();
  definirRepositorio(repo);
});

describe('importarVeiculosIniciais', () => {
  it('banco vazio: entra a planilha toda, sem CPF', () => {
    expect(importarVeiculosIniciais()).toBe(VEICULOS_INICIAIS.length);
    const vs = repo.obter()!.veiculos;
    expect(vs.map((v) => v.placa).sort()).toEqual(['BWN3F86', 'BWQ8D01', 'BXF7877', 'CKZ3D25', 'CPG0247', 'CRY4H95', 'CXJ7E24', 'GMS0C59', 'IBY9G34', 'IIX6E53', 'MUN2182', 'AGB3J41', 'MWC8G01', 'OOM8D25'].sort());
    expect(vs.every((v) => Object.keys(v).every((k) => !/cpf/i.test(k)))).toBe(true);
  });

  it('só entram os que faltam (pela placa); nº de cadastro já usado vai para o próximo livre', () => {
    repo.adicionar('veiculos', { numero: 1, motorista: 'Vitor Alonso', placa: 'CPG0247' });
    repo.adicionar('veiculos', { numero: 2, motorista: 'Fernando Alonso', placa: 'BXF-7877' });
    repo.adicionar('veiculos', { numero: 3, motorista: 'Joziclei Ancelmo', placa: 'IBY9G34' });
    repo.adicionar('veiculos', { numero: 4, motorista: 'Carlos Pereira', placa: 'RST4E56' }); // cadastrado à mão
    expect(importarVeiculosIniciais()).toBe(11);
    const porPlaca = new Map(repo.obter()!.veiculos.map((v) => [v.placa, v.numero]));
    expect(porPlaca.get('RST4E56')).toBe(4);
    // o 4 da planilha já era do caminhão cadastrado à mão: a partir dali cada um vai para o próximo livre
    expect(porPlaca.get('CRY4H95')).toBe(5);
    expect(porPlaca.get('CXJ7E24')).toBe(6);
    expect(porPlaca.get('MUN2182')).toBe(7);
    expect(porPlaca.get('IIX6E53')).toBe(8);
    expect(porPlaca.get('CKZ3D25')).toBe(9);
    expect(porPlaca.get('BWQ8D01')).toBe(10);
    expect(porPlaca.get('BWN3F86')).toBe(11);
    expect(porPlaca.get('OOM8D25')).toBe(12);
    expect(porPlaca.get('AGB3J41')).toBe(13);
    expect(porPlaca.get('MWC8G01')).toBe(14);
    expect(porPlaca.get('GMS0C59')).toBe(21);
    // rodar de novo não duplica
    expect(importarVeiculosIniciais()).toBe(0);
    expect(repo.obter()!.veiculos).toHaveLength(15);
  });

  it('cadastro de ontem (6 caminhões): corrige a placa do Sebastião e acrescenta os 3 novos, sem duplicar', () => {
    const ontem = [
      [1, 'Vitor Alonso', 'CPG0247'], [2, 'Fernando Alonso', 'BXF7877'], [3, 'Joziclei Ancelmo', 'IBY9G34'],
      [4, 'Claudinei Marques', 'CRY4H95'], [5, 'Sebastião David', 'CHJ7E24'], [6, 'Jonas Nogueira', 'MUN2182'],
    ] as const;
    for (const [numero, motorista, placa] of ontem) repo.adicionar('veiculos', { numero, motorista, placa });
    expect(importarVeiculosIniciais()).toBe(9); // 1 correção + 8 novos
    const vs = repo.obter()!.veiculos;
    expect(vs).toHaveLength(14);
    expect(vs.find((v) => v.placa === 'BWN3F86')?.numero).toBe(10);
    expect(vs.find((v) => v.placa === 'BWQ8D01')?.numero).toBe(9);
    const sebastiao = vs.filter((v) => v.motorista === 'Sebastião David');
    expect(sebastiao.map((v) => [v.numero, v.placa])).toEqual([[5, 'CXJ7E24']]);
    expect(vs.find((v) => v.placa === 'IIX6E53')?.numero).toBe(7);
    expect(vs.find((v) => v.placa === 'GMS0C59')?.numero).toBe(21);
    expect(vs.find((v) => v.placa === 'CKZ3D25')?.numero).toBe(8);
    expect(importarVeiculosIniciais()).toBe(0);
  });

  it('lista de hoje cedo (8 caminhões): só entra o Paulo Cesar Meneses, com o nº 8', () => {
    for (const v of VEICULOS_INICIAIS.filter((x) => x.placa !== 'CKZ3D25')) repo.adicionar('veiculos', v);
    expect(importarVeiculosIniciais()).toBe(1);
    const paulo = repo.obter()!.veiculos.filter((v) => v.placa === 'CKZ3D25');
    expect(paulo.map((v) => [v.numero, v.motorista])).toEqual([[8, 'Paulo Cesar Meneses']]);
  });

  it('relação de 22/12: entram os caminhões 11, 12 e 13; os já cadastrados ficam como estão', () => {
    for (const v of VEICULOS_INICIAIS.filter((x) => (x.numero ?? 0) <= 10 || x.numero === 21)) repo.adicionar('veiculos', v.numero === 8 ? { ...v, motorista: 'Leonel Manoel' } : v);
    expect(importarVeiculosIniciais()).toBe(3);
    const vs = repo.obter()!.veiculos;
    expect(vs.filter((v) => ['OOM8D25', 'AGB3J41', 'MWC8G01'].includes(v.placa)).map((v) => [v.numero, v.placa])).toEqual([[11, 'OOM8D25'], [12, 'AGB3J41'], [13, 'MWC8G01']]);
    expect(vs.find((v) => v.placa === 'CKZ3D25')?.motorista).toBe('Leonel Manoel');
    expect(importarVeiculosIniciais()).toBe(0);
  });
});
describe('substituição de motorista', () => {
  const v: Veiculo = { id: 'v4', numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95', substituicoes: [{ motorista: 'José Cláudio', de: '2026-11-21', ate: '2026-11-27' }] };

  it('vale nas datas do período, inclusive as pontas', () => {
    expect(motoristaNaData(v, '2026-11-20T23:59')).toBe('Claudinei Marques');
    expect(motoristaNaData(v, '2026-11-21T06:00')).toBe('José Cláudio');
    expect(motoristaNaData(v, '2026-11-27T18:30')).toBe('José Cláudio');
    expect(motoristaNaData(v, '2026-11-28')).toBe('Claudinei Marques');
    expect(motoristaNaData({ motorista: 'X' }, '2026-11-22')).toBe('X');
  });

  it('em aberto (sem último dia) vale dali em diante; texto "desde"', () => {
    const aberto = { ...v, substituicoes: [{ motorista: 'Pedro', de: '2026-12-05', ate: null }] };
    expect(motoristaNaData(aberto, '2026-12-04')).toBe('Claudinei Marques');
    expect(motoristaNaData(aberto, '2026-12-05')).toBe('Pedro');
    expect(motoristaNaData(aberto, '2027-03-01')).toBe('Pedro');
    expect(textoPeriodo({ de: '2026-12-05', ate: null })).toBe('desde 05/12');
    expect(textoPeriodo({ de: '2026-11-21', ate: '2026-11-27' })).toBe('21/11 a 27/11');
  });

  it('novo motorista: só nome e início; quem estava em aberto termina na véspera; não sobrepõe', () => {
    const r = incluirMotorista([{ motorista: 'José Cláudio', de: '2026-11-21', ate: '2026-11-27' }, { motorista: 'Pedro', de: '2026-12-05', ate: null }], 'Ana', '2026-12-10');
    expect(r).toEqual({
      substituicoes: [
        { motorista: 'José Cláudio', de: '2026-11-21', ate: '2026-11-27' },
        { motorista: 'Pedro', de: '2026-12-05', ate: '2026-12-09' },
        { motorista: 'Ana', de: '2026-12-10', ate: null },
      ],
      encerrada: { motorista: 'Pedro', de: '2026-12-05', ate: null },
    });
    expect(incluirMotorista([{ motorista: 'José Cláudio', de: '2026-11-21', ate: '2026-11-27' }], 'Ana', '2026-11-25')).toHaveProperty('erro');
    expect(incluirMotorista([{ motorista: 'Pedro', de: '2026-12-05', ate: null }], 'Ana', '2026-12-01')).toHaveProperty('erro');
    expect(incluirMotorista([{ motorista: 'Pedro', de: '2026-12-05', ate: null }], 'Ana', '2026-12-05')).toHaveProperty('erro');
  });

  it('editar o período inteiro: nome, primeiro e último dia; sem cruzar com outro', () => {
    const lista = [{ motorista: 'José Cláudio', de: '2026-11-21', ate: '2026-11-27' }, { motorista: 'Luiz Carlos', de: '2026-11-28', ate: '2026-12-01' }];
    const r = editarSubstituicao(lista, 1, { motorista: ' Luiz  Carlos ', de: '2026-11-29', ate: '' });
    expect(r).toEqual({ substituicoes: [lista[0], { motorista: 'Luiz Carlos', de: '2026-11-29', ate: null }] });
    expect(editarSubstituicao(lista, 0, { motorista: 'José Cláudio', de: '2026-11-20', ate: '2026-11-28' })).toHaveProperty('erro'); // cruza com Luiz Carlos
    expect(editarSubstituicao(lista, 0, { motorista: 'José Cláudio', de: '2026-11-27', ate: '2026-11-21' })).toHaveProperty('erro');
    expect(editarSubstituicao(lista, 0, { motorista: '', de: '2026-11-21', ate: null })).toHaveProperty('erro');
  });

  it('acerta as cargas e amostras já registradas do caminhão no período, e só elas', () => {
    const dentro = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-22T10:00', placa: 'CRY-4H95', motorista: 'Claudinei Marques', pesoBrutoKg: 1, taraKg: 0 });
    const fora = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-20T10:00', placa: 'CRY4H95', motorista: 'Claudinei Marques', pesoBrutoKg: 1, taraKg: 0 });
    const outro = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-22T10:00', placa: 'CPG0247', motorista: 'Vitor Alonso', pesoBrutoKg: 1, taraKg: 0 });
    const am = repo.adicionar('amostrasColheita', { talhaoId: 't', coletadaEm: '2026-11-23T09:00', placa: 'CRY4H95', motorista: 'Claudinei Marques', silo: 'S', peneira19G: null, peneira8G: null, peneira4G: null, fundoG: null, pesoUmidoG: null, pesoSecoG: null });
    expect(acertarMotoristas(v, v.substituicoes!)).toBe(2);
    const mot = (id: string) => {
      const d = repo.obter()!;
      return [...d.cargas, ...d.amostrasColheita].find((x) => x.id === id)!.motorista;
    };
    expect([mot(dentro), mot(fora), mot(outro), mot(am)]).toEqual(['José Cláudio', 'Claudinei Marques', 'Vitor Alonso', 'José Cláudio']);
    // sem a substituição, voltam para o titular
    expect(acertarMotoristas({ ...v, substituicoes: [] }, v.substituicoes!)).toBe(2);
    expect(mot(dentro)).toBe('Claudinei Marques');
  });
});

describe('placa digitada errada', () => {
  it('CHJ7E24 vira CXJ7E24 com o motorista do cadastro; o resto não muda; rodar de novo não muda nada', () => {
    repo.adicionar('veiculos', { numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' });
    const errada = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-21T10:00', placa: 'CHJ-7E24', motorista: 'Sebastiao David Fernandes de Oliveira', pesoBrutoKg: 1, taraKg: 0 });
    const certa = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-21T11:00', placa: 'CXJ7E24', motorista: 'Sebastião David', pesoBrutoKg: 1, taraKg: 0 });
    expect(veiculoDaPlaca(repo.obter()!.veiculos, 'chj7e24')?.numero).toBe(5);
    expect(corrigirPlacasRegistradas()).toBe(1);
    const cs = repo.obter()!.cargas;
    expect([errada, certa].map((id) => cs.find((c) => c.id === id)).map((c) => [c!.placa, c!.motorista])).toEqual([
      ['CXJ7E24', 'Sebastião David'],
      ['CXJ7E24', 'Sebastião David'],
    ]);
    expect(corrigirPlacasRegistradas()).toBe(0);
  });

  it('carga "SEM PLACA": caminhão pelo "MOTORISTA N" da observação; placa real não cadastrada não muda', () => {
    repo.adicionar('veiculos', { numero: 2, motorista: 'Fernando Alonso', placa: 'BXF7877' });
    repo.adicionar('veiculos', { numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95', substituicoes: [{ motorista: 'José Cláudio', de: '2026-11-25', ate: '2026-11-25' }] });
    const obs = (n: number) => `Balança: TRINCHEIRA 01-CAU TALHÃO 02-MOTORISTA ${n}`;
    const sem2 = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-25T15:02', placa: 'SEMPLACA', pesoBrutoKg: 1, taraKg: 0, observacoes: obs(2) });
    const sem4 = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-25T15:10', placa: 'SEMPLACA', pesoBrutoKg: 1, taraKg: 0, observacoes: obs(4) });
    const semObs = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-25T16:00', placa: 'SEMPLACA', pesoBrutoKg: 1, taraKg: 0 });
    const nova = repo.adicionar('cargas', { talhaoId: 't', saidaEm: '2026-11-25T16:00', placa: 'ABC1D23', pesoBrutoKg: 1, taraKg: 0, observacoes: obs(2) });
    const vs = repo.obter()!.veiculos;
    expect(veiculoDaCarga(vs, 'SEM PLACA', 'TRINCHEIRA 01-MOTORISTA 4')?.placa).toBe('CRY4H95');
    expect(veiculoDaCarga(vs, '', 'MOTORISTA 02')?.placa).toBe('BXF7877');
    expect(veiculoDaCarga(vs, 'ABC1D23', 'MOTORISTA 2')).toBeUndefined();
    expect(corrigirPlacasRegistradas()).toBe(2);
    const c = (id: string) => repo.obter()!.cargas.find((x) => x.id === id)!;
    expect([sem2, sem4, semObs, nova].map((id) => [c(id).placa, c(id).motorista ?? null])).toEqual([
      ['BXF7877', 'Fernando Alonso'],
      ['CRY4H95', 'José Cláudio'], // substituto no dia
      ['SEMPLACA', null],
      ['ABC1D23', null],
    ]);
    expect(corrigirPlacasRegistradas()).toBe(0);
  });
});
