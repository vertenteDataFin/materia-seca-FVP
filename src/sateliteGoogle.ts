/**
 * Fundo de satélite do Google (Map Tiles API) para os mapas do app.
 *
 * A chave vem de VITE_GOOGLE_MAPS_KEY no build (arquivo .env.local, fora do git, e segredo GOOGLE_MAPS_KEY
 * no GitHub). É uma chave de navegador: fica visível no site, por isso no Google Cloud ela é restrita aos
 * endereços do app (silagem-ms.web.app, vertentedatafin.github.io, localhost) e só à Map Tiles API.
 * Sem chave, ou se o Google não responder, os mapas ficam com o satélite da Esri.
 *
 * Cada sessão do Google vale cerca de 2 semanas; guardamos no navegador para não criar uma a cada mapa.
 */
const CHAVE = (import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined) ?? '';
const ARMAZENADA = 'silagem-ms:sessao-satelite-google';

interface Sessao { token: string; expiraEm: number }

let pedido: Promise<string | null> | null = null;

function lerGuardada(): Sessao | null {
  try {
    const s = JSON.parse(localStorage.getItem(ARMAZENADA) ?? 'null') as Sessao | null;
    // folga de 1 dia antes de expirar
    return s && s.token && s.expiraEm - Date.now() > 24 * 3600 * 1000 ? s : null;
  } catch {
    return null;
  }
}

/** Token de sessão do satélite do Google, ou null sem chave / com erro. */
export function sessaoSateliteGoogle(): Promise<string | null> {
  if (!CHAVE) return Promise.resolve(null);
  const g = lerGuardada();
  if (g) return Promise.resolve(g.token);
  pedido ??= fetch(`https://tile.googleapis.com/v1/createSession?key=${CHAVE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapType: 'satellite', language: 'pt-BR', region: 'BR' }),
  })
    .then(async (r) => {
      if (!r.ok) throw new Error(`Google ${r.status}`);
      const j = (await r.json()) as { session: string; expiry: string };
      const s: Sessao = { token: j.session, expiraEm: Number(j.expiry) * 1000 };
      try { localStorage.setItem(ARMAZENADA, JSON.stringify(s)); } catch { /* sem armazenamento: só não reaproveita */ }
      return s.token;
    })
    .catch(() => {
      pedido = null; // tenta de novo no próximo mapa
      return null;
    });
  return pedido;
}

/** Endereço dos ladrilhos de satélite do Google para o Leaflet ({z}/{x}/{y}). */
export function urlSateliteGoogle(token: string): string {
  return `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${token}&key=${CHAVE}`;
}

/** Se um ladrilho falhar por sessão vencida, esquece a guardada para criar outra. */
export function esquecerSessaoGoogle() {
  try { localStorage.removeItem(ARMAZENADA); } catch { /* nada */ }
  pedido = null;
}
