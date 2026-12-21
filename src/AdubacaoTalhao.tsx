import { useState, type FormEvent } from 'react';
import {
  doseHa, excluirAdubacao, nomeProduto, OUTRO_ADUBO, PRODUTOS_ADUBO, produtoAdubo, salvarAdubacao, UNIDADES_ADUBO,
  type AplicacaoProduto, type ResumoAdubacao, type UnidadeAdubo,
} from './adubacao';
import type { Talhao } from './tipos';
import { fmt, fmtData, hoje, parseNum } from './util';
import { Icone } from './Icone';

const CHAVE_PRODUTO = 'silagem-ms:adubo';

function produtoSalvo(): string {
  try {
    const p = localStorage.getItem(CHAVE_PRODUTO) ?? '';
    return produtoAdubo(p)?.nome ?? (p === OUTRO_ADUBO ? OUTRO_ADUBO : PRODUTOS_ADUBO[0].nome);
  } catch {
    return PRODUTOS_ADUBO[0].nome;
  }
}

/** Texto curto da situação, para o mapa e o cartão. */
export function textoSituacao(r: ResumoAdubacao): string {
  if (r.situacao === 'semCorte') return 'aguardando o corte';
  if (r.situacao === 'aguardando') return 'aguardando adubação';
  if (r.situacao === 'parcial') return `${fmt((r.fracao ?? 0) * 100, 0)}% da área adubada`;
  return 'adubado';
}

/** Dose média de um adubo (total ÷ área), ex.: "Ureia 150 kg/ha". */
export function textoDoseProduto(p: AplicacaoProduto): string {
  if (!p.areaHa) return p.produto;
  const doses = (Object.entries(p.totais) as [UnidadeAdubo, number][]).map(([u, q]) => {
    const d = q / p.areaHa;
    return `${fmt(d, d >= 10 ? 0 : 1)} ${u}/ha`;
  });
  return `${p.produto} ${doses.join(' + ')}`;
}

/** Doses médias de cada adubo aplicado no talhão. */
export function textoDose(r: ResumoAdubacao, separador = ' · '): string {
  return r.porProduto.map(textoDoseProduto).join(separador);
}

const fmtQtd = (q: number) => fmt(q, q % 1 ? 2 : 0);

/** Cartão do talhão no mapa de adubação: resumo, registros e o formulário para informar uma aplicação. */
export default function AdubacaoTalhao({ talhao, resumo, aoVoltar }: { talhao: Talhao; resumo: ResumoAdubacao; aoVoltar: () => void }) {
  /** Área do talhão que ainda não recebeu este adubo. */
  const restanteDe = (nome: string) => Math.max(0, talhao.areaHa - (resumo.porProduto.find((p) => p.produto === nome)?.areaHa ?? 0));
  const areaSugerida = (nome: string) => {
    const r = restanteDe(nome);
    const a = r > 0.05 ? r : talhao.areaHa;
    return a > 0 ? fmt(a, 2) : '';
  };

  const [produto, setProduto] = useState(produtoSalvo);
  const [outroNome, setOutroNome] = useState('');
  const padrao = produtoAdubo(produto);
  const [unidade, setUnidade] = useState<UnidadeAdubo>(padrao?.unidade ?? 't');
  const [data, setData] = useState(hoje());
  const [area, setArea] = useState(() => areaSugerida(produto));
  /** Dose digitada (unidade/ha); vazia = a dose padrão do adubo (ureia e KCl: 150 kg/ha). */
  const [doseDigitada, setDoseDigitada] = useState<string | null>(null);
  const [observacoes, setObservacoes] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  const a = parseNum(area);
  // a dose vem preenchida com a padrão (ureia e KCl: 150 kg/ha); grava-se a quantidade total = dose × área
  const dosePadrao = padrao?.dosePadraoHa != null && unidade === padrao.unidade ? padrao.dosePadraoHa : null;
  const doseTexto = doseDigitada ?? (dosePadrao != null ? String(dosePadrao) : '');
  const dose = parseNum(doseTexto);
  const q = dose != null && a != null && a > 0 ? dose * a : null;

  function trocarProduto(nome: string) {
    setProduto(nome);
    const p = produtoAdubo(nome);
    if (p) setUnidade(p.unidade);
    setDoseDigitada(null);
    setArea(areaSugerida(nome));
  }

  function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setAviso('');
    const nome = produto === OUTRO_ADUBO ? outroNome.trim() : produto;
    if (produto === OUTRO_ADUBO && !nome) return setErro('Informe qual adubo foi aplicado.');
    if (!data) return setErro('Informe a data da adubação.');
    if (a == null || a <= 0) return setErro('Informe a área que recebeu o adubo (ha).');
    if (talhao.areaHa > 0 && a > talhao.areaHa * 1.05) return setErro(`A área informada passa da área do talhão (${fmt(talhao.areaHa, 2)} ha).`);
    if (dose == null || dose <= 0 || q == null) return setErro('Informe a dose aplicada por hectare.');
    try {
      localStorage.setItem(CHAVE_PRODUTO, produto);
    } catch {
      /* sem armazenamento no aparelho */
    }
    // sem sinal, o Firestore guarda no aparelho e envia depois: não espera a confirmação para limpar o formulário
    salvarAdubacao({ talhaoId: talhao.id, data, quantidade: q, unidade, areaHa: a, produto: nome, observacoes: observacoes.trim() }).catch((e2) =>
      setErro(`Não deu para gravar: ${(e2 as Error).message}`),
    );
    setDoseDigitada(null);
    setObservacoes('');
    setAviso(`${nome}: adubação registrada.`);
    const novoRestante = Math.max(0, restanteDe(produto) - a);
    setArea(novoRestante > 0.05 ? fmt(novoRestante, 2) : '');
  }

  function excluir(id: string, descricao: string) {
    if (!confirm(`Excluir a adubação de ${descricao}?`)) return;
    excluirAdubacao(id).catch((e) => setErro(`Não deu para excluir: ${(e as Error).message}`));
  }

  const restante = restanteDe(produto);
  const ajudaDose =
    q != null
      ? `Total: ${fmt(q, q >= 100 ? 0 : 2)} ${unidade}${dosePadrao != null && dose !== dosePadrao ? ` · padrão ${dosePadrao} ${unidade}/ha` : ''}`
      : padrao && padrao.dosePadraoHa == null
        ? `${produto}: sem dose padrão definida.`
        : 'Quanto foi aplicado por hectare.';

  return (
    <>
      <h1>Adubação · {talhao.nome}</h1>
      <div className="cartao">
        <p>
          <strong>{textoSituacao(resumo)}</strong>
          {talhao.areaHa > 0 && <span className="mudo"> · talhão de {fmt(talhao.areaHa, 2)} ha</span>}
          {talhao.colheitaFinalizadaEm && <span className="mudo"> · colheita finalizada em {fmtData(talhao.colheitaFinalizadaEm)}</span>}
        </p>
        <ul className="doses-adubo">
          {PRODUTOS_ADUBO.map((p) => {
            const ap = resumo.porProduto.find((x) => x.produto === p.nome);
            return (
              <li key={p.nome}>
                <strong>{p.nome}</strong>{' '}
                {ap ? (
                  <>
                    {textoDoseProduto(ap).slice(p.nome.length + 1)} em {fmt(ap.areaHa, 2)} ha
                  </>
                ) : (
                  <span className="mudo">não aplicado</span>
                )}
                <span className="mudo"> · padrão {p.dosePadraoHa != null ? `${p.dosePadraoHa} kg/ha` : 'não definido'}</span>
              </li>
            );
          })}
          {resumo.porProduto
            .filter((ap) => !produtoAdubo(ap.produto))
            .map((ap) => (
              <li key={ap.produto}>
                <strong>{ap.produto}</strong> {textoDoseProduto(ap).slice(ap.produto.length + 1)} em {fmt(ap.areaHa, 2)} ha
              </li>
            ))}
        </ul>
        {resumo.registros.length > 0 && (
          <div className="rolagem">
            <table className="tabela-cartoes lista-compacta">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Adubo</th>
                  <th className="n">Quantidade</th>
                  <th className="n">Área (ha)</th>
                  <th className="n">Dose</th>
                  <th>Obs.</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {resumo.registros.map((r) => (
                  <tr key={r.id}>
                    <td data-rotulo="Data">{fmtData(r.data)}</td>
                    <td data-rotulo="Adubo">{nomeProduto(r)}</td>
                    <td className="n" data-rotulo="Quantidade">{fmtQtd(r.quantidade)} {r.unidade}</td>
                    <td className="n" data-rotulo="Área (ha)">{fmt(r.areaHa, 2)}</td>
                    <td className="n" data-rotulo="Dose">{fmt(doseHa(r), (doseHa(r) ?? 0) >= 10 ? 0 : 2)} {r.unidade}/ha</td>
                    <td className="largo-cel" data-rotulo="Obs.">{r.observacoes || <span className="mudo">—</span>}</td>
                    <td className="acoes-linha">
                      <button type="button" className="icone-acao" aria-label="Excluir" title="Excluir" onClick={() => excluir(r.id, `${nomeProduto(r)} de ${fmtData(r.data)}`)}>
                        <Icone nome="excluir" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <form className="cartao grade-form form-adubacao" onSubmit={salvar}>
        <h2 className="largo">Informar adubação</h2>
        <label>
          <span className="rotulo-campo">Adubo</span>
          <select value={produto} onChange={(e) => trocarProduto(e.target.value)}>
            {PRODUTOS_ADUBO.map((p) => (
              <option key={p.nome} value={p.nome}>
                {p.nome}
                {p.dosePadraoHa != null ? ` (${p.dosePadraoHa} kg/ha)` : ''}
              </option>
            ))}
            <option value={OUTRO_ADUBO}>Outro…</option>
          </select>
          <small className="mudo">{restante > 0.05 && restante < talhao.areaHa - 0.05 ? `Faltam ${fmt(restante, 2)} ha com ${produto === OUTRO_ADUBO ? 'esse adubo' : produto}.` : ' '}</small>
        </label>
        {produto === OUTRO_ADUBO && (
          <label>
            <span className="rotulo-campo">Qual adubo</span>
            <input value={outroNome} onChange={(e) => setOutroNome(e.target.value)} placeholder="Ex.: MAP, calcário" required />
          </label>
        )}
        <label>
          <span className="rotulo-campo">Data da adubação</span>
          <input type="date" value={data} max={hoje()} onChange={(e) => setData(e.target.value)} required />
        </label>
        <label>
          <span className="rotulo-campo">Área adubada (ha)</span>
          <input inputMode="decimal" value={area} onChange={(e) => setArea(e.target.value)} required />
          <small className="mudo">Área que recebeu o adubo.</small>
        </label>
        <label>
          <span className="rotulo-campo">Dose aplicada (por ha)</span>
          <span className="campo-com-unidade">
            <input inputMode="decimal" value={doseTexto} onChange={(e) => setDoseDigitada(e.target.value)} placeholder="Ex.: 150" required />
            <select value={unidade} onChange={(e) => { setUnidade(e.target.value as UnidadeAdubo); setDoseDigitada(null); }} aria-label="Unidade">
              {UNIDADES_ADUBO.map((u) => <option key={u} value={u}>{u}/ha</option>)}
            </select>
          </span>
          <small className="mudo">
            {ajudaDose}{' '}
            {doseDigitada != null && padrao?.dosePadraoHa != null && dose !== padrao.dosePadraoHa && (
              <button type="button" className="link" onClick={() => { setUnidade(padrao.unidade); setDoseDigitada(null); }}>usar o padrão</button>
            )}
          </small>
        </label>
        <label className="largo">
          <span className="rotulo-campo">Observações (opcional)</span>
          <input value={observacoes} onChange={(e) => setObservacoes(e.target.value)} />
        </label>
        {erro && <p className="erro largo">{erro}</p>}
        {aviso && !erro && <p className="ok largo">{aviso}</p>}
        <div className="acoes largo">
          <button type="submit" className="primario">Salvar adubação</button>
          <button type="button" onClick={aoVoltar}>← Voltar ao mapa</button>
        </div>
      </form>
    </>
  );
}
