export interface Posicao {
  lat: number;
  lng: number;
  precisaoM: number | null;
  capturadoEm: string;
}

export type OrigemPosicao = 'gps' | 'mapa';

export const ROTULO_ORIGEM: Record<OrigemPosicao, string> = { gps: 'GPS do celular', mapa: 'marcado no mapa' };

/**
 * Origem da posição de um ponto. Pontos gravados antes do campo `origemPos` são deduzidos:
 * o GPS sempre informa a precisão (precisaoM); o toque no mapa, não.
 */
export function origemPosicao(a: { lat?: number | null; lng?: number | null; precisaoM?: number | null; origemPos?: OrigemPosicao | null }): OrigemPosicao | null {
  if (a.lat == null || a.lng == null) return null;
  if (a.origemPos) return a.origemPos;
  return a.precisaoM != null ? 'gps' : 'mapa';
}

/** Texto da origem para listas e exportações ('' se o ponto não tem posição). */
export function rotuloOrigem(a: Parameters<typeof origemPosicao>[0]): string {
  const o = origemPosicao(a);
  return o ? ROTULO_ORIGEM[o] : '';
}

// ---------------------------------------------------------------------------------------------------
// GPS: sem internet o celular não tem os dados de apoio (A-GPS) e a primeira leitura costuma vir com
// ±30–100 m. Por isso o GPS fica ligado acompanhando (watchPosition), as telas de coleta já o ligam ao
// abrir (aquecer) e a captura espera a precisão melhorar, fazendo a média das leituras boas.
// ---------------------------------------------------------------------------------------------------

/** Precisão que encerra a espera (m). */
export const PRECISAO_ALVO_M = 10;
/** Espera máxima por uma precisão melhor (ms); depois usa a melhor que tiver. */
const ESPERA_MAXIMA_MS = 30000;
/** Leituras até este limite (m) entram na média mesmo que a melhor seja bem melhor. */
const LIMITE_MEDIA_M = 15;

export interface LeituraGps {
  lat: number;
  lng: number;
  /** Precisão informada pelo aparelho (m); Infinity se não informada. */
  precisaoM: number;
  /** Quando chegou (ms). */
  t: number;
}

const leituras: LeituraGps[] = [];
const ouvintes = new Set<(erro?: GeolocationPositionError) => void>();
let idWatch: number | null = null;
let usuarios = 0;

/** Liga o GPS (compartilhado entre telas) e devolve a função que desliga. */
function ligarGps(): () => void {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return () => {};
  usuarios++;
  if (idWatch == null) {
    idWatch = navigator.geolocation.watchPosition(
      (p) => {
        const agora = Date.now();
        leituras.push({ lat: p.coords.latitude, lng: p.coords.longitude, precisaoM: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : Infinity, t: agora });
        while (leituras.length && leituras[0].t < agora - 2 * ESPERA_MAXIMA_MS) leituras.shift();
        ouvintes.forEach((f) => f());
      },
      (e) => ouvintes.forEach((f) => f(e)),
      { enableHighAccuracy: true, maximumAge: 0 },
    );
  }
  let ligado = true;
  return () => {
    if (!ligado) return;
    ligado = false;
    usuarios--;
    if (usuarios === 0 && idWatch != null) {
      navigator.geolocation.clearWatch(idWatch);
      idWatch = null;
      // com o GPS desligado as leituras envelhecem sem aviso: a próxima captura começa do zero
      leituras.length = 0;
    }
  };
}

/**
 * Liga o GPS ao abrir uma tela de coleta, para ele já estar preciso quando a pessoa marcar o ponto.
 * Só se a localização já estiver liberada (não abre o pedido de permissão sozinho).
 */
export function aquecerGps(): () => void {
  let parar: (() => void) | null = null;
  let cancelado = false;
  navigator.permissions
    ?.query({ name: 'geolocation' })
    .then((s) => {
      if (!cancelado && s.state === 'granted') parar = ligarGps();
    })
    .catch(() => {});
  return () => {
    cancelado = true;
    parar?.();
  };
}

/**
 * Junta as leituras numa posição: média ponderada (1/precisão²) das leituras boas — as de até
 * LIMITE_MEDIA_M ou até 1,5× a melhor. A precisão informada é a da melhor leitura (conservador).
 */
export function combinarLeituras(rs: LeituraGps[]): (Posicao & { n: number }) | null {
  if (!rs.length) return null;
  const melhor = Math.min(...rs.map((l) => l.precisaoM));
  if (!Number.isFinite(melhor)) {
    const u = rs[rs.length - 1];
    return { lat: u.lat, lng: u.lng, precisaoM: null, capturadoEm: new Date(u.t).toISOString(), n: 1 };
  }
  const boas = rs.filter((l) => l.precisaoM <= Math.max(LIMITE_MEDIA_M, melhor * 1.5));
  let sp = 0, sLat = 0, sLng = 0;
  for (const l of boas) {
    const p = 1 / Math.max(1, l.precisaoM) ** 2;
    sp += p;
    sLat += l.lat * p;
    sLng += l.lng * p;
  }
  return { lat: sLat / sp, lng: sLng / sp, precisaoM: Math.round(melhor), capturadoEm: new Date(boas[boas.length - 1].t).toISOString(), n: boas.length };
}

/** Já dá para encerrar: alvo atingido com pelo menos 3 leituras boas (ou 5 s esperando). */
export function precisaoSuficiente(c: { precisaoM: number | null; n: number } | null, esperouMs: number, alvoM = PRECISAO_ALVO_M): boolean {
  return !!c && c.precisaoM != null && c.precisaoM <= alvoM && (c.n >= 3 || esperouMs >= 5000);
}

export interface ControleCaptura {
  /** Encerra a espera e usa a melhor posição até agora. */
  usarAgora?: () => void;
}

/**
 * Lê a posição do GPS esperando a precisão melhorar (até ±10 m, no máximo 30 s), com a média das leituras
 * boas. Mantém a tela acesa enquanto espera. aoProgresso recebe a melhor precisão até agora (m).
 */
export function capturarPosicao(opcoes: { aoProgresso?: (precisaoM: number | null) => void; controle?: ControleCaptura } = {}): Promise<Posicao> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Este aparelho/navegador não tem GPS disponível.'));
    const inicio = Date.now();
    // leituras de pouco antes do toque também valem (GPS já aquecido); mais antigas, a pessoa pode ter andado
    const desde = inicio - 3000;
    let fim = false;
    let tela: { release: () => Promise<void> } | null = null;
    (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
      ?.request('screen')
      .then((w) => (fim ? void w.release().catch(() => {}) : (tela = w)))
      .catch(() => {});
    const desligar = ligarGps();
    const atual = () => combinarLeituras(leituras.filter((l) => l.t >= desde));
    const encerrar = (r: { ok: Posicao } | { erro: string }) => {
      if (fim) return;
      fim = true;
      clearTimeout(limite);
      ouvintes.delete(ouvir);
      desligar();
      void tela?.release().catch(() => {});
      if (opcoes.controle) opcoes.controle.usarAgora = undefined;
      if ('ok' in r) {
        const { n: _n, ...p } = r.ok as Posicao & { n?: number };
        resolve(p);
      } else reject(new Error(r.erro));
    };
    const ouvir = (e?: GeolocationPositionError) => {
      if (e && e.code === e.PERMISSION_DENIED) return encerrar({ erro: 'Permissão de localização negada. Libere nas configurações do navegador.' });
      const c = atual();
      opcoes.aoProgresso?.(c?.precisaoM ?? null);
      if (precisaoSuficiente(c, Date.now() - inicio)) encerrar({ ok: c! });
    };
    const limite = setTimeout(() => {
      const c = atual();
      encerrar(c ? { ok: c } : { erro: 'O GPS não respondeu. Vá para céu aberto, espere um pouco e tente de novo.' });
    }, ESPERA_MAXIMA_MS);
    if (opcoes.controle) {
      opcoes.controle.usarAgora = () => {
        const c = atual();
        if (c) encerrar({ ok: c });
      };
    }
    ouvintes.add(ouvir);
    ouvir();
  });
}

/** Ponto dentro de um anel [lng, lat] (ray casting). */
export function dentroDoAnel(lng: number, lat: number, anel: [number, number][]): boolean {
  let dentro = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [xi, yi] = anel[i];
    const [xj, yj] = anel[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Ponto dentro de algum dos anéis do talhão. */
export function dentroDoTalhao(lng: number, lat: number, geometria: [number, number][][] | undefined): boolean | null {
  if (!geometria?.length) return null;
  return geometria.some((anel) => dentroDoAnel(lng, lat, anel));
}

/** Distância aproximada entre dois pontos, em metros (haversine). */
export function distanciaM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function fmtCoord(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}
