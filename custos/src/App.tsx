import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { obterFirebase } from '../../src/firebase';
import { ehGestorPagamento } from '../../src/firebaseConfig';
import { cargaPesada } from '../../src/colheita';
import {
  diferencaDoPagamento,
  LIMIAR_ACERTO,
  montarExtrato,
  motoristasDoPeriodo,
  pagamentoDoExtrato,
  type Extrato,
  type PagamentoFrete,
} from '../../src/extratoFrete';
import { lerXlsxPagamentos } from '../../src/pagamentosPlanilha';
import { fimDoMes, type Periodo } from '../../src/periodo';
import { TAXAS_PADRAO } from '../../src/relatorioPagamento';
import { fmt, fmtData, hoje } from '../../src/util';
import { excluirPagamento, gravarPagamento, useDadosCustos, type DadosCustos } from './dados';
import { baixarExtratosPdf } from './pdfExtrato';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (am: string) => `${MESES[Number(am.slice(5, 7)) - 1]} de ${am.slice(0, 4)}`;

export default function App() {
  const [usuario, setUsuario] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(obterFirebase().auth, setUsuario), []);
  if (usuario === undefined) return <p className="carregando">Carregando…</p>;
  if (!usuario) return <Login />;
  return <Principal usuario={usuario} />;
}

function Login() {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  async function entrar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    try {
      await signInWithEmailAndPassword(obterFirebase().auth, email.trim(), senha);
    } catch {
      setErro('E-mail ou senha incorretos. Use a mesma conta do Silagem MS.');
    }
  }
  return (
    <main className="login">
      <form className="cartao" onSubmit={entrar}>
        <h1>Custos da colheita</h1>
        <p className="mudo">Fretes dos caminhões: extratos por motorista e pagamentos. Entre com a conta do Silagem MS.</p>
        <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></label>
        <label>Senha<input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required /></label>
        {erro && <p className="erro">{erro}</p>}
        <button type="submit" className="primario">Entrar</button>
      </form>
    </main>
  );
}

function Principal({ usuario }: { usuario: User }) {
  const autorizado = ehGestorPagamento(usuario.email);
  const { dados, erro } = useDadosCustos(autorizado);
  const [aba, setAba] = useState<'extratos' | 'pagamentos'>('extratos');
  return (
    <>
      <header className="topo">
        <strong>Custos da colheita · Fretes</strong>
        <nav>
          <button className={aba === 'extratos' ? 'ativa' : ''} onClick={() => setAba('extratos')}>Extratos</button>
          <button className={aba === 'pagamentos' ? 'ativa' : ''} onClick={() => setAba('pagamentos')}>Pagamentos feitos</button>
        </nav>
        <span className="mudo usuario">
          {usuario.email} · <button className="link" onClick={() => signOut(obterFirebase().auth)}>sair</button>
        </span>
      </header>
      <main>
        {!autorizado ? (
          <p className="cartao erro">Esta conta não tem acesso aos custos da colheita.</p>
        ) : erro ? (
          <p className="cartao erro">{erro}</p>
        ) : !dados ? (
          <p className="carregando">Carregando os dados…</p>
        ) : aba === 'extratos' ? (
          <Extratos dados={dados} usuario={usuario.email ?? ''} />
        ) : (
          <Pagamentos dados={dados} usuario={usuario.email ?? ''} />
        )}
      </main>
    </>
  );
}

/** Seletor de período: mês das cargas ou datas livres. */
function usePeriodo(dados: DadosCustos) {
  const meses = useMemo(() => [...new Set(dados.cargas.filter(cargaPesada).map((c) => c.saidaEm.slice(0, 7)))].sort().reverse(), [dados.cargas]);
  const [periodo, setPeriodo] = useState<Periodo>(() => ({ de: `${hoje().slice(0, 7)}-01`, ate: fimDoMes(hoje().slice(0, 7)) }));
  const mes = periodo.de.endsWith('-01') && periodo.ate === fimDoMes(periodo.de.slice(0, 7)) ? periodo.de.slice(0, 7) : '';
  const campos = (
    <div className="campos-periodo">
      <label>
        Mês
        <select value={mes} onChange={(e) => e.target.value && setPeriodo({ de: `${e.target.value}-01`, ate: fimDoMes(e.target.value) })}>
          <option value="">outro período</option>
          {meses.map((m) => <option key={m} value={m}>{nomeMes(m)}</option>)}
        </select>
      </label>
      <label>De<input type="date" value={periodo.de} max={periodo.ate} onChange={(e) => e.target.value && setPeriodo({ ...periodo, de: e.target.value })} /></label>
      <label>Até<input type="date" value={periodo.ate} min={periodo.de} onChange={(e) => e.target.value && setPeriodo({ ...periodo, ate: e.target.value })} /></label>
    </div>
  );
  return { periodo, campos };
}

export function Extratos({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const { periodo, campos } = usePeriodo(dados);
  const [aberto, setAberto] = useState<string | null>(null);
  const [diesel, setDiesel] = useState<Record<string, string>>({});
  const dieselDe = (m: string) => Number((diesel[m] ?? '').replace(/\./g, '').replace(',', '.')) || 0;
  const extratos = useMemo(
    () => motoristasDoPeriodo(dados, periodo, dados.pagamentos).map((m) => montarExtrato(dados, m, periodo, dados.pagamentos, dieselDe(m))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dados, periodo, diesel],
  );
  const totais = extratos.reduce((s, e) => ({ t: s.t + e.toneladas, frete: s.frete + e.freteDevido, acertos: s.acertos + e.totalAcertos, pagar: s.pagar + e.aPagar }), { t: 0, frete: 0, acertos: 0, pagar: 0 });
  const nomeArquivo = (sufixo: string) => `Extrato de frete ${sufixo} ${periodo.de} a ${periodo.ate}.pdf`;
  const jaPago = (m: string) => dados.pagamentos.some((p) => p.motorista === m && p.periodo.de === periodo.de && p.periodo.ate === periodo.ate);

  return (
    <section className="cartao">
      <div className="cabecalho">
        <h2>Extratos por motorista</h2>
        {extratos.length > 0 && <button onClick={() => baixarExtratosPdf(extratos, nomeArquivo('todos'))}>PDF de todos</button>}
      </div>
      {campos}
      <p className="dica">
        Frete por tonelada pelo trecho do talhão até as trincheiras: até 10 km {real(TAXAS_PADRAO.ate10km)}; mais de 10 km {real(TAXAS_PADRAO.acima10km)}. O que foi pago a
        mais em pagamentos anteriores é descontado aqui (até zerar o pagamento; o resto passa para o próximo), sempre com o motivo; o pago a menos é acrescentado.
      </p>
      {!extratos.length ? (
        <p className="vazio">Nenhuma carga nem acerto pendente neste período.</p>
      ) : (
        <table className="tabela">
          <thead>
            <tr><th>Motorista</th><th>Caminhão</th><th className="n">Toneladas</th><th className="n">Frete</th><th className="n">Descontos / acréscimos</th><th className="n">A pagar</th><th></th></tr>
          </thead>
          <tbody>
            {extratos.map((e) => (
              <ExtratoLinha
                key={e.motorista}
                e={e}
                aberto={aberto === e.motorista}
                alternar={() => setAberto(aberto === e.motorista ? null : e.motorista)}
                diesel={diesel[e.motorista] ?? ''}
                setDiesel={(v) => setDiesel({ ...diesel, [e.motorista]: v })}
                jaPago={jaPago(e.motorista)}
                usuario={usuario}
                nomeArquivo={nomeArquivo(e.motorista)}
              />
            ))}
          </tbody>
          <tfoot>
            <tr><td>Todos</td><td></td><td className="n">{fmt(totais.t, 1)}</td><td className="n">{real(totais.frete)}</td><td className="n">{totais.acertos > 0 ? `− ${real(totais.acertos)}` : totais.acertos < 0 ? `+ ${real(-totais.acertos)}` : '—'}</td><td className="n">{real(totais.pagar)}</td><td></td></tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

function ExtratoLinha({ e, aberto, alternar, diesel, setDiesel, jaPago, usuario, nomeArquivo }: {
  e: Extrato; aberto: boolean; alternar: () => void; diesel: string; setDiesel: (v: string) => void; jaPago: boolean; usuario: string; nomeArquivo: string;
}) {
  const [pagoEm, setPagoEm] = useState(hoje());
  const [msg, setMsg] = useState('');
  async function registrar() {
    if (!confirm(`Registrar o pagamento de ${real(e.aPagar)} a ${e.motorista} em ${fmtData(pagoEm)}? Os descontos e acréscimos deste extrato ficam como acertados.`)) return;
    try {
      await gravarPagamento(pagamentoDoExtrato(e, pagoEm), usuario);
      setMsg('Pagamento registrado.');
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    }
  }
  return (
    <>
      <tr className="clicavel" onClick={alternar}>
        <td><strong>{e.motorista}</strong>{jaPago && <span className="selo ok"> pago</span>}</td>
        <td>{e.placas.join(', ') || '—'}</td>
        <td className="n">{fmt(e.toneladas, 1)}</td>
        <td className="n">{real(e.freteDevido)}</td>
        <td className={`n ${e.totalAcertos > 0 ? 'desconto' : e.totalAcertos < 0 ? 'acrescimo' : ''}`}>{e.totalAcertos ? (e.totalAcertos > 0 ? `− ${real(e.totalAcertos)}` : `+ ${real(-e.totalAcertos)}`) : '—'}</td>
        <td className="n"><strong>{real(e.aPagar)}</strong>{e.saldoParaProximo > 0 && <div className="mudo"><small>+ {real(e.saldoParaProximo)} a descontar depois</small></div>}</td>
        <td className="n">{aberto ? '▾' : '▸'}</td>
      </tr>
      {aberto && (
        <tr className="detalhe">
          <td colSpan={7}>
            <div className="extrato">
              <table className="tabela compacta">
                <thead><tr><th>Talhão</th><th>Trecho até as trincheiras</th><th className="n">R$/t</th><th className="n">Cargas</th><th className="n">Toneladas</th><th className="n">Frete</th></tr></thead>
                <tbody>
                  {e.porTalhao.map((l) => (
                    <tr key={l.talhaoId}><td>{l.talhao}</td><td>{l.trecho}</td><td className="n">{real(l.valorPorT)}</td><td className="n">{l.cargas}</td><td className="n">{fmt(l.toneladas, 2)}</td><td className="n">{real(l.valor)}</td></tr>
                  ))}
                </tbody>
              </table>
              <div className="conta">
                <div><span>Frete das cargas do período</span><strong>{real(e.freteDevido)}</strong></div>
                <div>
                  <label>(−) Diesel <small className="mudo">(só no primeiro pagamento)</small> <input inputMode="decimal" value={diesel} onChange={(ev) => setDiesel(ev.target.value)} placeholder="0,00" /></label>
                  <strong>{e.diesel ? `− ${real(e.diesel)}` : '—'}</strong>
                </div>
                {e.acertos.map((a) => (
                  <div key={a.pagamento.id} className={a.aplicado >= 0 ? 'desconto' : 'acrescimo'}>
                    <span>{a.aplicado >= 0 ? '(−) Desconto' : '(+) Acréscimo'}: pagamento de {fmtData(a.pagamento.pagoEm)}</span>
                    <strong>{a.aplicado >= 0 ? `− ${real(a.aplicado)}` : `+ ${real(-a.aplicado)}`}</strong>
                  </div>
                ))}
                <div className="total"><span>Valor a pagar</span><strong>{real(e.aPagar)}</strong></div>
              </div>
              {e.acertos.length > 0 && (
                <div className="motivos">
                  <h4>Por que há desconto ou acréscimo</h4>
                  {e.acertos.map((a) => (
                    <p key={a.pagamento.id}>
                      {a.motivo}
                      {a.restante !== 0 && <><br /><em>Neste pagamento entram {real(a.aplicado)}; os {real(a.restante)} restantes serão descontados no próximo.</em></>}
                    </p>
                  ))}
                </div>
              )}
              <details>
                <summary>Cargas ({e.cargas.length})</summary>
                <table className="tabela compacta">
                  <thead><tr><th>Saída</th><th>Romaneio</th><th>Caminhão</th><th>Talhão</th><th className="n">Toneladas</th><th className="n">R$/t</th><th className="n">Frete</th></tr></thead>
                  <tbody>
                    {e.cargas.map((c) => (
                      <tr key={c.id}><td>{fmtData(c.saidaEm.slice(0, 10)).slice(0, 5)} {c.saidaEm.slice(11, 16)}</td><td>{c.romaneio || '—'}</td><td>{c.placa}</td><td>{c.talhao}</td><td className="n">{fmt(c.toneladas, 2)}</td><td className="n">{real(c.valorPorT)}</td><td className="n">{real(c.valor)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </details>
              <div className="acoes">
                <button onClick={() => baixarExtratosPdf([e], nomeArquivo)}>Baixar PDF</button>
                <label className="pago-em">Pago em <input type="date" value={pagoEm} onChange={(ev) => setPagoEm(ev.target.value)} /></label>
                <button className="primario" onClick={registrar} disabled={jaPago}>{jaPago ? 'Já registrado' : 'Registrar pagamento'}</button>
              </div>
              {msg && <p className="mudo">{msg}</p>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function Pagamentos({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [periodo, setPeriodo] = useState<Periodo>({ de: '2026-11-17', ate: '2026-11-30' });
  const [pagoEm, setPagoEm] = useState('2026-12-02');
  const [previa, setPrevia] = useState<{ pagamentos: Omit<PagamentoFrete, 'id'>[]; avisos: string[]; nome: string } | null>(null);
  const [msg, setMsg] = useState('');

  async function ler(f: File) {
    setMsg('');
    try {
      const r = await lerXlsxPagamentos(await f.arrayBuffer(), dados, periodo, pagoEm);
      setPrevia({ ...r, nome: f.name });
    } catch (e) {
      setMsg(`Não foi possível ler: ${(e as Error).message}`);
    } finally {
      if (arquivo.current) arquivo.current.value = '';
    }
  }
  async function confirmar() {
    if (!previa) return;
    for (const p of previa.pagamentos) await gravarPagamento(p, usuario);
    setMsg(`${previa.pagamentos.length} pagamento(s) registrados.`);
    setPrevia(null);
  }

  const lista = dados.pagamentos.map((p) => ({ p, x: diferencaDoPagamento(dados, p, dados.pagamentos) }));
  return (
    <section className="cartao">
      <div className="cabecalho"><h2>Pagamentos feitos</h2></div>
      <p className="dica">
        O que já foi pago a cada motorista. A diferença é recalculada com os dados de hoje (faixa certa de cada talhão e cargas corrigidas): o que foi pago a mais é
        descontado no próximo extrato, com o motivo.
      </p>
      {!lista.length ? (
        <p className="vazio">Nenhum pagamento registrado ainda.</p>
      ) : (
        <table className="tabela">
          <thead><tr><th>Motorista</th><th>Cargas de</th><th>Pago em</th><th className="n">Toneladas</th><th className="n">Frete pago</th><th className="n">Diesel</th><th className="n">Líquido</th><th className="n">Devido</th><th className="n">Diferença</th><th></th></tr></thead>
          <tbody>
            {lista.map(({ p, x }) => (
              <tr key={p.id} title={x.explicacao.map((e) => e.texto).join('\n')}>
                <td><strong>{p.motorista}</strong> <span className="mudo"><small>{p.placa}{p.origem === 'planilha' ? ' · planilha' : ''}</small></span></td>
                <td>{fmtData(p.periodo.de).slice(0, 5)} a {fmtData(p.periodo.ate)}</td>
                <td>{fmtData(p.pagoEm)}</td>
                <td className="n">{fmt(p.toneladasPagas, 1)}</td>
                <td className="n">{real(p.fretePago)}</td>
                <td className="n">{p.diesel ? real(p.diesel) : '—'}</td>
                <td className="n">{real(p.liquidoPago)}</td>
                <td className="n">{real(x.devido)}</td>
                <td className={`n ${x.diferenca >= LIMIAR_ACERTO ? 'desconto' : x.diferenca <= -LIMIAR_ACERTO ? 'acrescimo' : ''}`}>
                  {Math.abs(x.diferenca) < LIMIAR_ACERTO ? 'ok' : x.diferenca > 0 ? `recebeu ${real(x.diferenca)} a mais` : `recebeu ${real(-x.diferenca)} a menos`}
                  {x.jaAcertado !== 0 && <div className="mudo"><small>acertado {real(x.jaAcertado)}</small></div>}
                </td>
                <td><button className="link perigo" onClick={() => confirm(`Excluir o pagamento de ${p.motorista} (${fmtData(p.pagoEm)})?`) && excluirPagamento(p.id)}>excluir</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="importar">
        <h3>Importar pagamentos já feitos (planilha)</h3>
        <p className="dica">
          Planilha de pagamento com a parte "valor que realmente foi pago" (Placa, Motorista, Período, Total (t), valor, DIESEL). Cada motorista vira um pagamento; num caminhão com
          substitutos, o diesel fica no titular.
        </p>
        <div className="campos-periodo">
          <label>Cargas de<input type="date" value={periodo.de} onChange={(e) => setPeriodo({ ...periodo, de: e.target.value })} /></label>
          <label>até<input type="date" value={periodo.ate} onChange={(e) => setPeriodo({ ...periodo, ate: e.target.value })} /></label>
          <label>Pago em<input type="date" value={pagoEm} onChange={(e) => setPagoEm(e.target.value)} /></label>
          <button onClick={() => arquivo.current?.click()}>Escolher planilha</button>
          <input ref={arquivo} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && ler(e.target.files[0])} />
        </div>
        {previa && (
          <div className="previa">
            <p><strong>{previa.nome}</strong>: {previa.pagamentos.length} pagamento(s).</p>
            {previa.avisos.map((a) => <p key={a} className="erro">{a}</p>)}
            <table className="tabela compacta">
              <thead><tr><th>Motorista</th><th>Caminhão</th><th className="n">Toneladas</th><th className="n">R$/t</th><th className="n">Frete pago</th><th className="n">Diesel</th><th className="n">Líquido</th></tr></thead>
              <tbody>
                {previa.pagamentos.map((p) => (
                  <tr key={p.motorista + p.placa}><td>{p.motorista}</td><td>{p.placa}</td><td className="n">{fmt(p.toneladasPagas, 1)}</td><td className="n">{p.valorPorTPago == null ? '—' : real(p.valorPorTPago)}</td><td className="n">{real(p.fretePago)}</td><td className="n">{p.diesel ? real(p.diesel) : '—'}</td><td className="n">{real(p.liquidoPago)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="acoes">
              <button className="primario" onClick={confirmar}>Registrar estes pagamentos</button>
              <button onClick={() => setPrevia(null)}>Cancelar</button>
            </div>
          </div>
        )}
        {msg && <p className="mudo">{msg}</p>}
      </div>
    </section>
  );
}
