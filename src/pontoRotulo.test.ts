import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pontoDoRotulo } from './pontoRotulo';

type P = [number, number];
const dentro = ([lat, lng]: [number, number], anel: P[]) => {
  let d = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [ax, ay] = anel[i];
    const [bx, by] = anel[j];
    if (ay > lat !== by > lat && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) d = !d;
  }
  return d;
};

/** Contorno (1º anel) do placemark do KML da fazenda cujo nome contém `trecho`. */
function anelDoKml(trecho: string): P[] {
  const kml = readFileSync('public/talhoes-fazenda.kml', 'utf8');
  const pm = kml.split('<Placemark').find((p) => (p.match(/<name>([^<]*)<\/name>/)?.[1] ?? '').includes(trecho))!;
  const coords = pm.match(/<coordinates>([\s\S]*?)<\/coordinates>/)![1].trim().split(/\s+/);
  return coords.map((c) => c.split(',').slice(0, 2).map(Number) as P);
}

describe('pontoDoRotulo', () => {
  it('fica dentro de um talhão em L (o centro do retângulo cai fora)', () => {
    const L: P[] = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0]];
    const p = pontoDoRotulo([L]);
    expect(dentro(p, L)).toBe(true);
    expect(dentro([5, 5], L)).toBe(false); // o centro antigo, fora
  });

  it('TL 23: o rótulo fica dentro do TL 23 e fora do Pivô 2', () => {
    const tl23 = anelDoKml('TALHAO 23');
    const pivo2 = anelDoKml('PIVO 02');
    const p = pontoDoRotulo([tl23]);
    expect(dentro(p, tl23)).toBe(true);
    expect(dentro(p, pivo2)).toBe(false);
  });
});
