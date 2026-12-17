import { useState, type FormEvent } from 'react';
import { doseHa, excluirAdubacao, salvarAdubacao, UNIDADES_ADUBO, type ResumoAdubacao, type UnidadeAdubo } from './adubacao';
import type { Talhao } from './tipos';
import { fmt, fmtData, hoje, parseNum } from './util';
import { Icone } from './Icone';

const CHAVE_UNIDADE = 'silagem-ms:unidade-adubo';

function unidadeSalva(): UnidadeAdubo {
  try {
    const u = localStorage.getItem(CHAVE_UNIDADE);
    return (UNIDADES_ADUBO as readonly string[]).includes(u ?? '') ? (u as UnidadeAdubo) : 't';
  } catch {
    return 't';
  }
}

/** Texto curto da situação, para o mapa e o cartão. */
export function textoSituacao(r: ResumoAdubacao): string {
  if (r.situacao === 'semCorte') return 'aguardando o corte';
  if (r.situacao === 'aguardando') return 'aguardando adubação';
  if (r.situacao === 'parcial') return `${fmt((r.fracao ?? 0) * 100, 0)}% da área adubada`;
  return 'adubado';
}

/** Dose média por unidade (total ÷ área adubada), ex.: "0,4 t/ha". */
export function textoDose(r: ResumoAdubacao): string {
  if (!r.areaAdubadaHa) return '';
  return (Object.entries(r.totais) as [UnidadeAdubo, number][]).map(([u, q]) => `${fmt(q / r.areaAdubadaHa, 1)} ${u}/ha`).join(' + ');
}

/** Cartão do talhão no mapa de adubação: resumo, registros e o formulário para informar uma aplicação. */
export default function AdubacaoTalhao({ talhao, resumo, aoVoltar }: { talhao: Talhao; resumo: ResumoAdubacao; aoVoltar: () => void }) {
  const restante = Math.max(0, talhao.areaHa - resumo.areaAdubadaHa);
  const [data, setData] = useState(hoje());
  const [quantidade, setQuantidade] = useState('');
  const [unidade, setUnidade] = useState<UnidadeAdubo>(unidadeSalva);
  const [area, setArea] = useState(() => {
    const a = restante > 0.05 ? restante : talhao.areaHa;
    return a > 0 ? fmt(a, 2) : '';
  });
  const [produto, setProduto] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState('');

  const q = parseNum(quantidade);
  const a = parseNum(area);
  const dose = q != null && a != null && a > 0 ? doseHa({ quantidade: q, areaHa: a }) : null;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setAviso('');
    if (!data) return setErro('Informe a data da adubação.');
    if (q == null || q <= 0) return setErro('Informe a quantidade aplicada.');
    if (a == null || a <= 0) return setErro('Informe a área que recebeu o adubo (ha).');
    if (talhao.areaHa > 0 && a > talhao.areaHa * 1.05) return setErro(`A área informada passa da área do talhão (${fmt(talhao.areaHa, 2)} ha).`);
    setSalvando(true);
    try {
      localStorage.setItem(CHAVE_UNIDADE, unidade);
    } catch {
      /* sem armazenamento no aparelho */
    }
    // sem sinal, o Firestore guarda no aparelho e envia depois: não espera a confirmação para limpar o formulário
    salvarAdubacao({ talhaoId: talhao.id, data, quantidade: q, unidade, areaHa: a, produto: produto.trim(), observacoes: observacoes.trim() }).catch((e2) =>
      setErro(`Não deu para gravar: ${(e2 as Error).message}`),
    );
    setQuantidade('');
    setObservacoes('');
    setAviso('Adubação registrada.');
    const novoRestante = Math.max(0, restante - a);
    setArea(novoRestante > 0.05 ? fmt(novoRestante, 2) : '');
    setSalvando(false);
  }

  function excluir(id: string, descricao: string) {
    if (!confirm(`Excluir a adubação de ${descricao}?`)) return;
    excluirAdubacao(id).catch((e) => setErro(`Não deu para excluir: ${(e as Error).message}`));
  }

  return (
    <>
      <h1>Adubação · {talhao.nome}</h1>
      <div className="cartao">
        <p>
          <strong>{textoSituacao(resumo)}</strong>
          {talhao.areaHa > 0 && <span className="mudo"> · talhão de {fmt(talhao.areaHa, 2)} ha</span>}
          {talhao.colheitaFinalizadaEm && <span className="mudo"> · colheita finalizada em {fmtData(talhao.colheitaFinalizadaEm)}</span>}
        </p>
        {resumo.registros.length > 0 && (
          <>
            <p className="dica">
              {fmt(resumo.areaAdubadaHa, 2)} ha adubados · dose média {textoDose(resumo)}
            </p>
            <div className="rolagem">
              <table className="tabela-cartoes lista-compacta">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th className="n">Quantidade</th>
                    <th className="n">Área (ha)</th>
                    <th className="n">Dose</th>
                    <th>Adubo / obs.</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {resumo.registros.map((r) => (
                    <tr key={r.id}>
                      <td data-rotulo="Data">{fmtData(r.data)}</td>
                      <td className="n" data-rotulo="Quantidade">{fmt(r.quantidade, r.quantidade % 1 ? 2 : 0)} {r.unidade}</td>
                      <td className="n" data-rotulo="Área (ha)">{fmt(r.areaHa, 2)}</td>
                      <td className="n" data-rotulo="Dose">{fmt(doseHa(r), 2)} {r.unidade}/ha</td>
                      <td className="largo-cel" data-rotulo="Adubo / obs.">{[r.produto, r.observacoes].filter(Boolean).join(' · ') || <span className="mudo">—</span>}</td>
                      <td className="acoes-linha">
                        <button type="button" className="icone-acao" aria-label="Excluir" title="Excluir" onClick={() => excluir(r.id, fmtData(r.data))}>
                          <Icone nome="excluir" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <form className="cartao grade-form form-adubacao" onSubmit={salvar}>
        <h2 className="largo">Informar adubação</h2>
        <label>
          <span className="rotulo-campo">Data da adubação</span>
          <input type="date" value={data} max={hoje()} onChange={(e) => setData(e.target.value)} required />
        </label>
        <label>
          <span className="rotulo-campo">Quantidade aplicada (estimada)</span>
          <span className="campo-com-unidade">
            <input inputMode="decimal" value={quantidade} onChange={(e) => setQuantidade(e.target.value)} placeholder="Ex.: 12" required />
            <select value={unidade} onChange={(e) => setUnidade(e.target.value as UnidadeAdubo)} aria-label="Unidade">
              {UNIDADES_ADUBO.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </span>
        </label>
        <label>
          <span className="rotulo-campo">Área adubada (ha)</span>
          <input inputMode="decimal" value={area} onChange={(e) => setArea(e.target.value)} required />
          <small className="mudo">
            {dose != null ? `Dose: ${fmt(dose, 2)} ${unidade}/ha` : restante > 0 && resumo.areaAdubadaHa > 0 ? `Faltam ${fmt(restante, 2)} ha sem adubo.` : 'Área que recebeu essa quantidade.'}
          </small>
        </label>
        <label>
          <span className="rotulo-campo">Adubo (opcional)</span>
          <input value={produto} onChange={(e) => setProduto(e.target.value)} placeholder="Ex.: ureia, esterco" />
        </label>
        <label className="largo">
          <span className="rotulo-campo">Observações (opcional)</span>
          <input value={observacoes} onChange={(e) => setObservacoes(e.target.value)} />
        </label>
        {erro && <p className="erro largo">{erro}</p>}
        {aviso && !erro && <p className="ok largo">{aviso}</p>}
        <div className="acoes largo">
          <button type="submit" className="primario" disabled={salvando}>Salvar adubação</button>
          <button type="button" onClick={aoVoltar}>← Voltar ao mapa</button>
        </div>
      </form>
    </>
  );
}
