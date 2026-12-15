import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capturarPosicao, combinarLeituras, precisaoSuficiente, type ControleCaptura, type LeituraGps } from './geo';

const L = (lat: number, lng: number, precisaoM: number, t = 0): LeituraGps => ({ lat, lng, precisaoM, t });

describe('média das leituras do GPS', () => {
  it('pondera pela precisão e descarta as leituras ruins quando há boas', () => {
    const c = combinarLeituras([L(-19.5, -52.5, 80), L(-19.40002, -52.6, 8), L(-19.39998, -52.6, 8)])!;
    expect(c.lat).toBeCloseTo(-19.4, 6);
    expect(c.lng).toBeCloseTo(-52.6, 6);
    expect(c.precisaoM).toBe(8);
    expect(c.n).toBe(2);
  });

  it('só leituras ruins: usa as de até 1,5× a melhor', () => {
    const c = combinarLeituras([L(-19.4, -52.6, 40), L(-19.41, -52.6, 55), L(-19.5, -52.6, 200)])!;
    expect(c.n).toBe(2);
    expect(c.precisaoM).toBe(40);
  });

  it('encerra com a meta atingida e 3 leituras boas, ou depois de 5 s', () => {
    expect(precisaoSuficiente({ precisaoM: 8, n: 3 }, 1000)).toBe(true);
    expect(precisaoSuficiente({ precisaoM: 8, n: 1 }, 1000)).toBe(false);
    expect(precisaoSuficiente({ precisaoM: 8, n: 1 }, 6000)).toBe(true);
    expect(precisaoSuficiente({ precisaoM: 25, n: 9 }, 20000)).toBe(false);
  });
});

describe('captura esperando a precisão melhorar', () => {
  let enviar: (lat: number, lng: number, acc: number) => void;
  let parado = false;
  beforeEach(() => {
    vi.useFakeTimers();
    parado = false;
    vi.stubGlobal('navigator', {
      geolocation: {
        watchPosition: (ok: (p: unknown) => void) => {
          enviar = (lat, lng, accuracy) => ok({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() });
          return 1;
        },
        clearWatch: () => (parado = true),
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('espera chegar a ±10 m e devolve a média; desliga o GPS no fim', async () => {
    const progresso: (number | null)[] = [];
    const p = capturarPosicao({ aoProgresso: (m) => progresso.push(m) });
    enviar(-19.4, -52.6, 60);
    vi.advanceTimersByTime(1000);
    enviar(-19.4, -52.6, 20);
    vi.advanceTimersByTime(1000);
    enviar(-19.40001, -52.6, 9);
    vi.advanceTimersByTime(1000);
    enviar(-19.39999, -52.6, 9);
    vi.advanceTimersByTime(1000);
    enviar(-19.4, -52.6, 8);
    const r = await p;
    expect(r.precisaoM).toBe(8);
    expect(r.lat).toBeCloseTo(-19.4, 5);
    expect(progresso).toContain(60);
    expect(progresso).toContain(20);
    expect(parado).toBe(true);
  });

  it('"usar assim" encerra com a melhor até agora', async () => {
    const controle: ControleCaptura = {};
    const p = capturarPosicao({ controle });
    enviar(-19.4, -52.6, 35);
    controle.usarAgora!();
    expect((await p).precisaoM).toBe(35);
  });

  it('depois de 30 s usa a melhor que tiver', async () => {
    const p = capturarPosicao();
    enviar(-19.4, -52.6, 45);
    vi.advanceTimersByTime(30000);
    expect((await p).precisaoM).toBe(45);
  });

  it('sem nenhuma leitura em 30 s, avisa', async () => {
    const p = capturarPosicao();
    vi.advanceTimersByTime(30000);
    await expect(p).rejects.toThrow('O GPS não respondeu');
  });
});
