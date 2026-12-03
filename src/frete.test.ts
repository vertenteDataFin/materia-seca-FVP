// @vitest-environment jsdom
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { distanciaLinhaRetaKm, faixaFrete } from './frete';
import { lerKml } from './kml';

const polys = lerKml(readFileSync('public/talhoes-fazenda.kml', 'utf8'));
const geo = (trecho: RegExp) => {
  const p = polys.find((x) => trecho.test(x.nome));
  if (!p) throw new Error(`sem ${trecho}`);
  return p.aneis;
};

describe('frete por talhão (trecho até as trincheiras)', () => {
  it('linha reta do centro do talhão até as trincheiras', () => {
    expect(distanciaLinhaRetaKm({ geometria: geo(/TALHAO 18 A\b/) })).toBeCloseTo(2.5, 0);
    expect(distanciaLinhaRetaKm({ geometria: geo(/TALHAO 2 A\b/) })).toBeCloseTo(5.5, 0);
    expect(distanciaLinhaRetaKm({ geometria: undefined })).toBeNull();
  });

  it('Cauaçu é mais de 10 km pela estrada; Pedra e Confinamento até 10 km pela linha reta', () => {
    expect(faixaFrete({ nome: 'Talhão 2A - CAU', fazenda: 'Faz. Caua', geometria: geo(/TALHAO 2 A\b/) })).toMatchObject({ acima10km: true, origem: 'fazenda' });
    expect(faixaFrete({ nome: 'Talhão 18A - PD', fazenda: 'Pedra', geometria: geo(/TALHAO 18 A\b/) })).toMatchObject({ acima10km: false, origem: 'linha reta' });
    expect(faixaFrete({ nome: 'Talhão 21 - Conf', fazenda: 'Confinamento', geometria: geo(/TALHAO 21\b/) })).toMatchObject({ acima10km: false, origem: 'linha reta' });
    expect(faixaFrete({ nome: 'Talhão 2 - MA', fazenda: 'Faz. Maraju', geometria: geo(/MA - TALHAO 2\b/) })).toMatchObject({ acima10km: true, origem: 'linha reta' });
  });

  it('escolha à mão e distância informada valem antes da regra automática', () => {
    const cau = { nome: 'Talhão 2A - CAU', fazenda: 'Faz. Caua', geometria: geo(/TALHAO 2 A\b/) };
    expect(faixaFrete({ ...cau, freteAcima10km: false })).toMatchObject({ acima10km: false, origem: 'escolhida' });
    expect(faixaFrete({ ...cau, distanciaTrincheiraKm: 9 })).toMatchObject({ acima10km: false, origem: 'distância informada' });
    expect(faixaFrete({ nome: 'Talhão X', geometria: undefined })).toMatchObject({ acima10km: true, origem: 'sem contorno' });
  });
});
