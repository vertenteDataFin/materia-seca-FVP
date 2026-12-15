import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDados } from '../dados';
import { criarColeta } from '../coletas';
import { usePermissoes } from '../permissoes';
import type { Posicao } from '../geo';
import { ProgressoGps, useCapturaGps } from '../gps';
import { talhoesPorPosicao } from '../talhaoPorGps';
import { motivoSemAmostragem, talhoesParaAmostragem } from '../colheita';
import type { Talhao } from '../tipos';
import { fmt, hoje } from '../util';

/**
 * Coleta de campo (padrão), passo 1: o GPS já diz em que talhão a pessoa está.
 * Um toque começa a coleta (data de hoje, responsável = quem está logado) e vai direto para o campo.
 */
export default function ColetaRapida() {
  const dados = useDados();
  const navigate = useNavigate();
  const { nomeUsuario } = usePermissoes();
  const [pos, setPos] = useState<Posicao | null>(null);
  const [lendo, setLendo] = useState(true);
  const [erro, setErro] = useState('');
  const [outroId, setOutroId] = useState('');
  const gps = useCapturaGps();

  async function lerGps() {
    setLendo(true);
    setErro('');
    try {
      setPos(await gps.capturar());
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setLendo(false);
    }
  }

  useEffect(() => {
    lerGps();
  }, []);

  if (!dados) return null;
  const dia = hoje();
  const deHoje = (t: Talhao) => dados.coletas.find((c) => c.talhaoId === t.id && c.data === dia);

  function comecar(t: Talhao) {
    const existente = deHoje(t);
    const id = existente?.id ?? criarColeta(t.id, {}, nomeUsuario);
    navigate(`/coletas/${id}/campo`);
  }

  // talhões em colheita (com carga) ou com colheita finalizada não recebem mais amostragem de campo
  const disponiveis = talhoesParaAmostragem(dados.talhoes, dados.cargas);
  const todosPerto = pos ? talhoesPorPosicao(dados.talhoes, pos) : [];
  const dentroDe = todosPerto[0]?.dentro ? todosPerto[0] : null;
  const motivoAqui = dentroDe ? motivoSemAmostragem(dentroDe.talhao, dados.cargas) : null;
  const aqui = dentroDe && !motivoAqui ? dentroDe : null;
  const outros = (pos ? talhoesPorPosicao(disponiveis, pos) : []).filter((p) => p.talhao.id !== aqui?.talhao.id).slice(0, aqui ? 3 : 4);

  return (
    <div className="coleta-rapida">
      <div className="titulo-linha">
        <h1>Coleta de campo</h1>
      </div>

      <div className="cartao">
        {lendo ? (
          <ProgressoGps precisao={gps.precisao} usarAgora={gps.usarAgora} />
        ) : aqui ? (
          <>
            <p className="mudo">Você está no</p>
            <h2 className="talhao-aqui">{aqui.talhao.nome}</h2>
            <p className="mudo">
              {aqui.talhao.capim || 'capim não informado'}
              {aqui.talhao.areaHa > 0 ? ` · ${fmt(aqui.talhao.areaHa, 1)} ha` : ''}
              {pos?.precisaoM != null ? ` · GPS ±${pos.precisaoM} m` : ''}
            </p>
            <button type="button" className="primario botao-grande" onClick={() => comecar(aqui.talhao)}>
              {deHoje(aqui.talhao) ? 'Continuar a coleta de hoje' : 'Começar coleta aqui'}
            </button>
          </>
        ) : (
          <p className="aviso">
            {erro || (dentroDe && motivoAqui ? `Você está no ${dentroDe.talhao.nome}, que está ${motivoAqui === 'em colheita' ? 'em colheita' : 'com a colheita finalizada'}: não recebe mais amostragem de campo.` : 'Você não está dentro de nenhum talhão do mapa.')}{' '}
            <button type="button" className="link" onClick={lerGps}>Tentar de novo</button>
          </p>
        )}
      </div>

      {!lendo && outros.length > 0 && (
        <div className="cartao">
          <h2>{aqui ? 'Não é esse? Talhões perto' : 'Talhões mais perto'}</h2>
          <p className="dica">Talhões em colheita ou com a colheita finalizada não aparecem.</p>
          <div className="lista-escolha">
            {outros.map((p) => (
              <button key={p.talhao.id} type="button" onClick={() => comecar(p.talhao)}>
                <strong>{p.talhao.nome}</strong>
                <small className="mudo">{p.distanciaM < 1000 ? `${fmt(p.distanciaM, 0)} m` : `${fmt(p.distanciaM / 1000, 1)} km`}{deHoje(p.talhao) ? ' · coleta de hoje aberta' : ''}</small>
              </button>
            ))}
          </div>
        </div>
      )}

      {!lendo && (
        <div className="cartao">
          <label>
            Outro talhão
            <select value={outroId} onChange={(e) => setOutroId(e.target.value)}>
              <option value="">Escolha…</option>
              {disponiveis.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </label>
          {outroId && (
            <div className="acoes" style={{ marginTop: '0.75rem' }}>
              <button type="button" className="primario" onClick={() => comecar(dados.talhoes.find((t) => t.id === outroId)!)}>Começar coleta</button>
            </div>
          )}
        </div>
      )}

      <p className="dica">Prefere marcar os pontos tocando no mapa? <Link to="/mapa?nova=coleta">Coleta pelo mapa</Link>.</p>
    </div>
  );
}
