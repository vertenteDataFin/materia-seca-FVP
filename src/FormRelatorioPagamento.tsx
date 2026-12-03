import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useDados } from './dados';
import { cargaPesada } from './colheita';
import {
  baixarRelatorioPagamento,
  lerArquivoPagamento,
  montarRelatorioPagamento,
  valorPorTDaPlanilha,
  type InfoPagamento,
} from './relatorioPagamento';
import { fmt, hoje, parseNum } from './util';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Último dia do mês "AAAA-MM". */
function fimDoMes(am: string): string {
  const [a, m] = am.split('-').map(Number);
  return `${am}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
}

/**
 * Relatório de pagamento dos caminhões (Excel): período, valor por tonelada e, opcionalmente, a planilha
 * com diesel, nota e dados bancários, lida só neste aparelho (não é gravada no app).
 */
export default function FormRelatorioPagamento({ aoFechar }: { aoFechar: () => void }) {
  const dados = useDados();
  const arquivo = useRef<HTMLInputElement>(null);
  const meses = useMemo(
    () => [...new Set((dados?.cargas ?? []).filter(cargaPesada).map((c) => c.saidaEm.slice(0, 7)))].sort().reverse(),
    [dados],
  );
  const primeiro = useMemo(() => (dados?.cargas ?? []).filter(cargaPesada).map((c) => c.saidaEm.slice(0, 10)).sort()[0] ?? hoje(), [dados]);
  const [de, setDe] = useState(primeiro);
  const [ate, setAte] = useState(hoje());
  const [valorT, setValorT] = useState('17');
  const [info, setInfo] = useState<Map<string, InfoPagamento> | null>(null);
  const [nomeArquivo, setNomeArquivo] = useState('');
  const [erro, setErro] = useState('');
  const [gerando, setGerando] = useState(false);

  if (!dados) return null;
  const rel = montarRelatorioPagamento(dados, { de, ate });
  const t = rel.caminhoes.reduce((s, c) => s + c.t, 0);
  const semInfo = info ? rel.caminhoes.filter((c) => !info.has(c.placa)).length : 0;

  const escolherMes = (am: string) => {
    if (!am) { setDe(primeiro); setAte(hoje()); return; }
    setDe(`${am}-01`);
    setAte(fimDoMes(am));
  };

  async function lerPlanilha(f: File) {
    setErro('');
    try {
      const m = await lerArquivoPagamento(f);
      setInfo(m);
      setNomeArquivo(f.name);
      const v = valorPorTDaPlanilha(m);
      if (v != null) setValorT(String(v).replace('.', ','));
    } catch (e) {
      setInfo(null);
      setNomeArquivo('');
      setErro(`Não foi possível ler a planilha: ${(e as Error).message}`);
    } finally {
      if (arquivo.current) arquivo.current.value = '';
    }
  }

  async function gerar(e: FormEvent) {
    e.preventDefault();
    const v = parseNum(valorT);
    if (v == null || v < 0) { setErro('Informe o valor por tonelada.'); return; }
    setErro('');
    setGerando(true);
    try {
      await baixarRelatorioPagamento(rel, v, info);
    } catch (err) {
      setErro(`Não foi possível gerar o Excel: ${(err as Error).message}`);
    } finally {
      setGerando(false);
    }
  }

  return (
    <form className="form-pagamento" onSubmit={gerar}>
      <h3>Relatório de pagamento (Excel)</h3>
      <p className="dica">
        Peso líquido de cada caminhão separado por talhão, com a data de finalização da colheita do talhão (ou a da última carga, se ainda
        estiver em colheita). Com a planilha de pagamento, entram também diesel, nota e dados bancários.
      </p>
      <div className="form-pagamento-campos">
        <label>
          Mês
          <select value={de.slice(0, 7) === ate.slice(0, 7) && de.endsWith('-01') && ate === fimDoMes(ate.slice(0, 7)) ? de.slice(0, 7) : ''} onChange={(e) => escolherMes(e.target.value)}>
            <option value="">Todo o período / outro</option>
            {meses.map((m) => (
              <option key={m} value={m}>{MESES[Number(m.slice(5, 7)) - 1]} de {m.slice(0, 4)}</option>
            ))}
          </select>
        </label>
        <label>
          De
          <input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} />
        </label>
        <label>
          Até
          <input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} />
        </label>
        <label>
          Valor por t (R$)
          <input className="num" inputMode="decimal" value={valorT} onChange={(e) => setValorT(e.target.value)} />
        </label>
      </div>
      <div className="acoes">
        <button type="button" onClick={() => arquivo.current?.click()}>
          {info ? 'Trocar planilha de pagamento' : 'Planilha de pagamento (opcional)'}
        </button>
        <input ref={arquivo} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => e.target.files?.[0] && lerPlanilha(e.target.files[0])} />
        {info && <button type="button" className="link" onClick={() => { setInfo(null); setNomeArquivo(''); }}>tirar</button>}
      </div>
      {info && (
        <p className="dica">
          <strong>{nomeArquivo}</strong>: {info.size} caminhão(ões) com dados de pagamento
          {semInfo > 0 && <span className="aviso-conferir"> · {semInfo} caminhão(ões) do período sem dados na planilha</span>}. A planilha é lida só neste
          aparelho e não fica gravada no app.
        </p>
      )}
      <p className="resumo-importacao">
        {rel.cargas.length} carga(s) · {rel.caminhoes.length} caminhão(ões) · {rel.talhoes.length} talhão(ões) · {fmt(t, 1)} t
      </p>
      {erro && <p className="erro">{erro}</p>}
      <div className="acoes">
        <button type="submit" className="primario" disabled={gerando || !rel.cargas.length}>{gerando ? 'Gerando…' : 'Baixar Excel'}</button>
        <button type="button" onClick={aoFechar}>Fechar</button>
      </div>
    </form>
  );
}
