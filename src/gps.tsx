import { useCallback, useEffect, useRef, useState } from 'react';
import { aquecerGps, capturarPosicao, PRECISAO_ALVO_M, type ControleCaptura, type Posicao } from './geo';
import { Icone } from './Icone';

/**
 * Captura do GPS nas telas: liga o GPS ao abrir a tela (aquecer, se a localização já estiver liberada),
 * e na captura mostra a precisão melhorando, com "usar assim" para não esperar mais.
 */
export function useCapturaGps({ aquecer = true }: { aquecer?: boolean } = {}) {
  const [lendo, setLendo] = useState(false);
  const [precisao, setPrecisao] = useState<number | null>(null);
  const controle = useRef<ControleCaptura>({});
  useEffect(() => (aquecer ? aquecerGps() : undefined), [aquecer]);
  const capturar = useCallback(async (): Promise<Posicao> => {
    setLendo(true);
    setPrecisao(null);
    try {
      return await capturarPosicao({ aoProgresso: setPrecisao, controle: controle.current });
    } finally {
      setLendo(false);
    }
  }, []);
  const usarAgora = useCallback(() => controle.current.usarAgora?.(), []);
  return { capturar, lendo, precisao, usarAgora };
}

/** "Melhorando a precisão do GPS: ±23 m (meta ±10 m) · usar assim". */
export function ProgressoGps({ precisao, usarAgora }: { precisao: number | null; usarAgora: () => void }) {
  return (
    <p className="gps-progresso" aria-live="polite">
      <Icone nome="gps" />{' '}
      {precisao == null ? 'Procurando o sinal do GPS… fique parado, com o celular fora do bolso.' : <>Melhorando a precisão do GPS: <strong>±{precisao} m</strong> <small className="mudo">(meta ±{PRECISAO_ALVO_M} m)</small></>}
      {precisao != null && <>{' '}<button type="button" className="link" onClick={usarAgora}>usar assim</button></>}
    </p>
  );
}
