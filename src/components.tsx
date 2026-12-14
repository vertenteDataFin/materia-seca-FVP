import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QUADRO_M2, ROTULO_STATUS, type StatusMS } from './calc';
import { atualizarColeta } from './dados';
import type { Coleta } from './tipos';
import { fmt } from './util';
import { ROTULO_SEMAFORO, semaforoDe, type Semaforo } from './semaforo';
import { criarColeta } from './coletas';
import { usePermissoes } from './permissoes';
import { numParaTexto, parseNum } from './util';
import { Icone } from './Icone';

/** Barra de etapas da coleta: Talhão → Pontos → Pesos → Resultado. */
export function PassosColeta({ coletaId, atual }: { coletaId: string; atual: 1 | 2 | 3 | 4 }) {
  const passos: [number, string, string][] = [
    [1, 'Talhão', '/mapa?nova=coleta'],
    [2, 'Pontos', `/coletas/${coletaId}/pontos`],
    [3, 'Pesos', `/coletas/${coletaId}/pesos`],
    [4, 'Resultado', `/coletas/${coletaId}`],
  ];
  return (
    <nav className="passos" aria-label="Etapas da coleta">
      {passos.map(([n, rotulo, to]) => (
        <Link key={n} to={to} className={n === atual ? 'ativo' : n < atual ? 'feito' : ''} aria-current={n === atual ? 'step' : undefined}>
          <span className="passo-n">{n}</span>
          {rotulo}
        </Link>
      ))}
    </nav>
  );
}

/** true quando a tela é estreita (celular). Acompanha rotação/redimensionamento. */
export function useCelular(maxPx = 700) {
  const consulta = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(`(max-width: ${maxPx}px)`) : null);
  const [cel, setCel] = useState(() => consulta()?.matches ?? false);
  useEffect(() => {
    const mq = consulta();
    if (!mq) return;
    const f = (e: MediaQueryListEvent) => setCel(e.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxPx]);
  return cel;
}

/** Campo numérico que aceita vírgula e só grava ao sair do campo. */
export function CampoNumero({
  valor,
  aoSalvar,
  placeholder,
  ariaLabel,
  autoFocus,
}: {
  valor: number | null;
  aoSalvar: (v: number | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
}) {
  const [texto, setTexto] = useState(numParaTexto(valor));
  useEffect(() => setTexto(numParaTexto(valor)), [valor]);
  // quem só consulta (membro) vê o valor, sem editar
  const { podeRegistrar } = usePermissoes();
  if (!podeRegistrar) return <span className="num valor-consulta" aria-label={ariaLabel}>{numParaTexto(valor) || placeholder || '—'}</span>;
  return (
    <input
      className="num"
      inputMode="decimal"
      value={texto}
      placeholder={placeholder}
      aria-label={ariaLabel}
      autoFocus={autoFocus}
      onChange={(e) => setTexto(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => {
        const v = parseNum(texto);
        if (v !== valor) aoSalvar(v);
        else setTexto(numParaTexto(valor));
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** Menu que aparece ao tocar num talhão do mapa: Registros ou Nova coleta. */
export function MenuTalhao({
  talhao,
  aoRegistros,
  aoFechar,
  semAmostragem,
}: {
  talhao: { id: string; nome: string; capim: string; areaHa: number; fazenda?: string };
  aoRegistros: () => void;
  aoFechar?: () => void;
  /** Motivo de o talhão não receber mais amostragem de campo (em colheita / colheita finalizada). */
  semAmostragem?: string | null;
}) {
  const navigate = useNavigate();
  const { nomeUsuario, podeRegistrar } = usePermissoes();
  const [criando, setCriando] = useState(false);
  async function novaColeta() {
    setCriando(true);
    try {
      const id = criarColeta(talhao.id, {}, nomeUsuario);
      navigate(`/coletas/${id}/pontos`);
    } finally {
      setCriando(false);
    }
  }
  return (
    <div className="menu-talhao" role="dialog" aria-label={`Talhão ${talhao.nome}`}>
      <div>
        <strong>{talhao.nome}</strong>
        <div className="mudo">
          <small>
            {talhao.capim || 'capim não informado'} · {talhao.areaHa > 0 ? `${talhao.areaHa.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ha` : 'área não informada'}
            {talhao.fazenda ? ` · Faz. ${talhao.fazenda}` : ''}
          </small>
        </div>
      </div>
      {semAmostragem && <p className="aviso">Talhão {semAmostragem}: não recebe mais amostragem de campo.</p>}
      <div className="acoes">
        <button onClick={aoRegistros}>Registros</button>
        {podeRegistrar && !semAmostragem && <button className="primario" onClick={novaColeta} disabled={criando}>{criando ? 'Criando…' : 'Nova coleta'}</button>}
        {aoFechar && <button className="icone-acao" onClick={aoFechar} aria-label="Fechar" title="Fechar"><Icone nome="fechar" /></button>}
      </div>
    </div>
  );
}

/** Selo de situação da MS nas cores do semáforo (verde pronto, vermelho fora do ponto, amarelo sem MS). */
/** Coleta antiga gravada com quadro diferente de 1 m²: avisa e oferece corrigir (o quadro agora é sempre 1 m²). */
export function AvisoQuadro({ coleta }: { coleta: Pick<Coleta, 'id' | 'areaAmostralM2'> }) {
  const { podeRegistrar } = usePermissoes();
  if (coleta.areaAmostralM2 === QUADRO_M2 || !podeRegistrar) return null;
  return (
    <p className="aviso largo">
      Esta coleta foi registrada com quadro de {fmt(coleta.areaAmostralM2, 2)} m², mas o quadro usado é sempre de {QUADRO_M2} m².{' '}
      <button type="button" onClick={() => atualizarColeta(coleta.id, { areaAmostralM2: QUADRO_M2 })}>Corrigir para {QUADRO_M2} m²</button>
    </p>
  );
}

const ROTULO_CURTO: Record<StatusMS, string> = { baixo: 'MS baixa', ideal: 'Ponto ideal', alto: 'MS alta' };

/** Selo do teor de MS. `curto` usa rótulos de uma ou duas palavras (listas estreitas), com o texto completo na dica. */
export function SeloMS({ status, semColeta = false, curto = false }: { status: StatusMS | null; semColeta?: boolean; curto?: boolean }) {
  const cor = semaforoDe(status);
  const texto = status ? ROTULO_STATUS[status] : semColeta ? 'sem coleta' : 'MS não aferida';
  return <span className={`selo selo-${cor}`} title={curto ? texto : undefined}>{curto && status ? ROTULO_CURTO[status] : texto}</span>;
}

/** Bolinha do semáforo (para listas e mapa). */
export function Bolinha({ cor, titulo }: { cor: Semaforo; titulo?: string }) {
  return <span className={`bolinha bolinha-${cor}`} title={titulo ?? ROTULO_SEMAFORO[cor]} aria-label={titulo ?? ROTULO_SEMAFORO[cor]} />;
}

/** Um valor da lista de indicadores: número já formatado e unidade (some quando o valor é "—"). */
export interface ValorIndicador { valor: string; unidade?: string }

/**
 * Indicadores em lista (uma linha por indicador: nome à esquerda, valor à direita), no estilo do resumo do talhão.
 * Com `colunas`, cada linha leva um valor por coluna (ex.: "por ha" e "total").
 */
export function ListaIndicadores({ linhas, colunas }: { linhas: { rotulo: string; valores: ValorIndicador[]; destaque?: boolean }[]; colunas?: string[] }) {
  const celula = (v: ValorIndicador) => (
    <>
      {v.valor}
      {v.unidade && v.valor && v.valor !== '—' && <small> {v.unidade}</small>}
    </>
  );
  // computador, uma linha de valores: blocos (nome em cima, valor embaixo) distribuídos como texto justificado
  if (!colunas)
    return (
      <>
        <div className="indicadores-pc">
          {linhas.map((l) => (
            <div key={l.rotulo} className={l.destaque ? 'destaque' : undefined}>
              <span>{l.rotulo}</span>
              <strong>{l.valores[0] ? celula(l.valores[0]) : null}</strong>
            </div>
          ))}
        </div>
        <ListaIndicadoresLinhas linhas={linhas} />
      </>
    );
  return (
    <>
      {/* computador: transposta, cada indicador é uma coluna (nome em cima, valor embaixo) */}
      <table className="lista-indicadores-pc">
        <thead>
          <tr>
            {colunas && <th />}
            {linhas.map((l) => <th key={l.rotulo} className="n">{l.rotulo}</th>)}
          </tr>
        </thead>
        <tbody>
          {(colunas ?? ['']).map((c, i) => (
            <tr key={c || i}>
              {colunas && <th>{c}</th>}
              {linhas.map((l) => (
                <td key={l.rotulo} className={`n${l.destaque ? ' destaque' : ''}`}>{l.valores[i] ? celula(l.valores[i]) : null}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ListaIndicadoresLinhas linhas={linhas} colunas={colunas} />
    </>
  );
}

/** Celular: uma linha por indicador. */
function ListaIndicadoresLinhas({ linhas, colunas }: { linhas: { rotulo: string; valores: ValorIndicador[]; destaque?: boolean }[]; colunas?: string[] }) {
  return (
    <table className="lista-indicadores">
      {colunas && (
        <thead>
          <tr>
            <th />
            {colunas.map((c) => <th key={c} className="n">{c}</th>)}
          </tr>
        </thead>
      )}
      <tbody>
        {linhas.map((l) => (
          <tr key={l.rotulo} className={l.destaque ? 'destaque' : undefined}>
            <th>{l.rotulo}</th>
            {l.valores.map((v, i) => (
              <td key={i} className="n">
                {v.valor}
                {v.unidade && v.valor !== '—' && <small> {v.unidade}</small>}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Indicador({ rotulo, valor, unidade }: { rotulo: string; valor: string; unidade?: string }) {
  return (
    <div className="indicador">
      <div className="indicador-rotulo">{rotulo}</div>
      <div className="indicador-valor">
        {valor}
        {unidade && valor !== '—' && <small> {unidade}</small>}
      </div>
    </div>
  );
}
