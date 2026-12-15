import { METAS_MILHO, MS_MILHO,situacaoMSMilho, TEXTO_SITUACAO_MS_MILHO, type GranulometriaMilho } from './milhoReidratado';
import { fmt } from './util';
import { useCelular } from './components';

/** Meta que cobre só esta peneira (6 mm); nas outras a meta é da soma, mostrada em MetasMilho. */
function metaSo(i: number) {
  return METAS_MILHO.find((m) => m.peneiras.length === 1 && m.peneiras[0] === i);
}

/** % da peneira, com a cor da meta quando a peneira tem meta própria. */
export function PctPeneiraMilho({ i, pct }: { i: number; pct: number | null }) {
  if (pct == null) return <small className="mudo pct-peneira">—</small>;
  const m = metaSo(i);
  const classe = !m ? '' : m.max === 0 ? (pct < 0.05 ? 'penn-ok' : 'penn-fora') : '';
  return (
    <small className={`pct-peneira ${classe}`}>
      {fmt(pct, 1)}%{m && <span className="mudo"> (meta {m.texto})</span>}
    </small>
  );
}

/** As 3 metas (6 mm · 3,25 + 2 mm · 1,25 mm + fundo), verdes dentro e vermelhas fora. */
export function MetasMilho({ g }: { g: GranulometriaMilho }) {
  return (
    <span className="metas-milho">
      {g.metas.map(({ meta, pct, ok }, k) => (
        <span key={meta.chave}>
          {k > 0 && <span className="mudo"> · </span>}
          <span className="mudo">{meta.rotulo} </span>
          <span className={ok ? 'penn-ok' : 'penn-fora'} title={`meta ${meta.texto}`}>{fmt(pct, 1)}%</span>
        </span>
      ))}
    </span>
  );
}

/** MS (%) com a cor da meta: verde entre 60 e 64%, vermelho fora. */
export function MSMilho({ ms, comMeta = false }: { ms: number | null; comMeta?: boolean }) {
  const s = situacaoMSMilho(ms);
  if (ms == null || !s) return <span className="mudo">aguardando</span>;
  return (
    <span title={`${TEXTO_SITUACAO_MS_MILHO[s]} (${MS_MILHO.texto})`}>
      <span className={s === 'ok' ? 'penn-ok' : 'penn-fora'}>{fmt(ms, 1)}%</span>
      {comMeta && <small className="mudo"> {TEXTO_SITUACAO_MS_MILHO[s]} ({MS_MILHO.texto})</small>}
    </span>
  );
}

/**
 * Metas do milho reidratado em lista (uma linha por medida: nome · meta · resultado), como o resumo do talhão.
 * Sem amostra, é a legenda das metas; com amostra (g e/ou ms), mostra o resultado de cada uma, verde ou vermelho.
 */
export function ListaMetasMilho({ g, ms, comResultado = false }: { g?: GranulometriaMilho | null; ms?: number | null; comResultado?: boolean }) {
  const sMS = situacaoMSMilho(ms ?? null);
  return (
    <table className="lista-metas-milho">
      <tbody>
        <tr>
          <th>MS</th>
          <td className="meta">{MS_MILHO.meta} a {MS_MILHO.max}%</td>
          {comResultado && (
            <td className="n">{ms != null && sMS ? <span className={sMS === 'ok' ? 'penn-ok' : 'penn-fora'}>{fmt(ms, 1)}%</span> : <span className="mudo">aguardando</span>}</td>
          )}
        </tr>
        {METAS_MILHO.map((m) => {
          const r = g?.metas.find((x) => x.meta.chave === m.chave);
          return (
            <tr key={m.chave}>
              <th>{m.rotulo}</th>
              <td className="meta">{m.texto}</td>
              {comResultado && <td className="n">{r ? <span className={r.ok ? 'penn-ok' : 'penn-fora'}>{fmt(r.pct, 1)}%</span> : <span className="mudo">—</span>}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Legenda das metas do milho reidratado: no celular em lista; no PC transposta (uma coluna por medida). */
export function LegendaMilho() {
  const celular = useCelular();
  return (
    <div className={celular ? 'legenda-milho-lista' : 'legenda-milho-tabela'}>
      <div className="legenda-milho-cab">
        <strong>Metas</strong>
        <small className="mudo"><span className="penn-ok">verde</span> dentro · <span className="penn-fora">vermelho</span> fora</small>
      </div>
      {celular ? (
        <ListaMetasMilho />
      ) : (
        <table>
          <thead>
            <tr>
              <th>MS</th>
              {METAS_MILHO.map((m) => <th key={m.chave}>{m.rotulo}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{MS_MILHO.meta} a {MS_MILHO.max}%</td>
              {METAS_MILHO.map((m) => <td key={m.chave}>{m.texto}</td>)}
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
