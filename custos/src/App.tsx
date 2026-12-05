import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { obterFirebase } from '../../src/firebase';
import { ehGestorPagamento } from '../../src/firebaseConfig';
import { cargaPesada, normalizarPlaca } from '../../src/colheita';
import {
  chaveMotorista,
  diferencaDoPagamento,
  estaPago,
  LIMIAR_ACERTO,
  lancamentoDoExtrato,
  montarExtrato,
  motoristasDoPeriodo,
  type Extrato,
  type PagamentoFrete,
} from '../../src/extratoFrete';
import { lerXlsxPagamentos } from '../../src/pagamentosPlanilha';
import { fimDoMes, type Periodo } from '../../src/periodo';
import { TAXAS_PADRAO } from '../../src/relatorioPagamento';
import { fmt, fmtData, hoje } from '../../src/util';
import {
  atualizarPagamento,
  CAMPOS_BANCO,
  excluirPagamento,
  gravarPagamento,
  salvarBancarios,
  useDadosCustos,
  type DadosBancariosMotorista,
  type DadosCustos,
} from './dados';
import { compartilharOuBaixar, gerarImagemExtrato } from './imagemExtrato';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (am: string) => `${MESES[Number(am.slice(5, 7)) - 1]} de ${am.slice(0, 4)}`;
const numero = (s: string) => {
  const limpo = s.replace(/\s|R\$/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!limpo) return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
};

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
        <p className="mudo">Fretes dos caminhões: extratos por motorista, notas fiscais e pagamentos. Entre com a conta do Silagem MS.</p>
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
          <button className={aba === 'pagamentos' ? 'ativa' : ''} onClick={() => setAba('pagamentos')}>Notas e pagamentos</button>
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

/** Dados bancários do motorista: os cadastrados; e, como sugestão, os do caminhão dele (planilha de novembro). */
function bancoDe(dados: DadosCustos, motorista: string) {
  const cad = dados.bancarios[chaveMotorista(motorista)];
  const veiculo = dados.veiculos.find((v) => chaveMotorista(v.motorista) === chaveMotorista(motorista));
  const placa = veiculo ? normalizarPlaca(veiculo.placa) : '';
  const doCaminhao = placa ? dados.porPlaca[placa] : undefined;
  const sugestao = doCaminhao && Object.values(doCaminhao).some(Boolean) ? { placa, banco: doCaminhao } : null;
  const cadastrado = !!cad && CAMPOS_BANCO.some(({ campo }) => cad[campo]);
  return { banco: (cad ?? {}) as Partial<DadosBancariosMotorista>, cadastrado, sugestao };
}

/** Lançamento do motorista neste mesmo período, se houver. */
const lancamentoDe = (dados: DadosCustos, motorista: string, p: Periodo) =>
  dados.pagamentos.find((x) => chaveMotorista(x.motorista) === chaveMotorista(motorista) && x.periodo.de === p.de && x.periodo.ate === p.ate);

function textoSituacao(l: PagamentoFrete | undefined): { texto: string; classe: string } {
  if (!l) return { texto: 'a informar', classe: 'sit-pendente' };
  if (estaPago(l)) return { texto: `pago ${real(l.valorPago ?? l.liquidoPago)}${l.pagoEm ? ` em ${fmtData(l.pagoEm).slice(0, 5)}` : ''}`, classe: 'sit-pago' };
  if (l.status === 'nota') return { texto: `nota ${l.notaFiscal?.numero ?? ''} · aguardando pagamento`, classe: 'sit-nota' };
  return { texto: `informado ${l.informadoEm ? fmtData(l.informadoEm).slice(0, 5) : ''} · aguardando nota`, classe: 'sit-informado' };
}

async function imagensDe(dados: DadosCustos, extratos: Extrato[]) {
  return Promise.all(
    extratos.map(async (e) => ({ blob: await gerarImagemExtrato(e, bancoDe(dados, e.motorista).banco), nome: `Extrato frete ${e.motorista} ${e.periodo.de} a ${e.periodo.ate}.png` })),
  );
}

export function Extratos({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const { periodo, campos } = usePeriodo(dados);
  const [aberto, setAberto] = useState<string | null>(null);
  const [diesel, setDiesel] = useState<Record<string, string>>({});
  const [gerando, setGerando] = useState(false);
  const extratos = useMemo(
    () => motoristasDoPeriodo(dados, periodo, dados.pagamentos).map((m) => montarExtrato(dados, m, periodo, dados.pagamentos, numero(diesel[m] ?? '') ?? 0)),
    [dados, periodo, diesel],
  );
  const totais = extratos.reduce((s, e) => ({ t: s.t + e.toneladas, frete: s.frete + e.freteDevido, acertos: s.acertos + e.totalAcertos, pagar: s.pagar + e.aPagar }), { t: 0, frete: 0, acertos: 0, pagar: 0 });
  async function imagensDeTodos() {
    setGerando(true);
    try {
      await compartilharOuBaixar(await imagensDe(dados, extratos), 'Extratos de frete');
    } finally {
      setGerando(false);
    }
  }

  return (
    <section className="cartao">
      <div className="cabecalho">
        <h2>Extratos por motorista</h2>
        {extratos.length > 0 && <button onClick={imagensDeTodos} disabled={gerando}>{gerando ? 'Gerando…' : 'Imagens de todos'}</button>}
      </div>
      {campos}
      <p className="dica">
        Frete por tonelada pelo trecho do talhão até as trincheiras: até 10 km {real(TAXAS_PADRAO.ate10km)}; mais de 10 km {real(TAXAS_PADRAO.acima10km)}. O que foi pago a
        mais antes é descontado aqui (até zerar o pagamento; o resto passa para o próximo), com o motivo; o pago a menos é acrescentado.
      </p>
      <p className="dica fluxo">
        <strong>Fluxo:</strong> imagem do extrato ao motorista → marcar como informado → ele emite a nota fiscal no valor a pagar → registrar a nota → registrar o pagamento
        (quanto e quando).
      </p>
      {!extratos.length ? (
        <p className="vazio">Nenhuma carga nem acerto pendente neste período.</p>
      ) : (
        <table className="tabela">
          <thead>
            <tr><th>Motorista</th><th>Caminhão</th><th className="n">Toneladas</th><th className="n">Frete</th><th className="n">Descontos / acréscimos</th><th className="n">A pagar</th><th>Situação</th></tr>
          </thead>
          <tbody>
            {extratos.map((e) => (
              <ExtratoLinha
                key={e.motorista}
                dados={dados}
                e={e}
                aberto={aberto === e.motorista}
                alternar={() => setAberto(aberto === e.motorista ? null : e.motorista)}
                diesel={diesel[e.motorista] ?? ''}
                setDiesel={(v) => setDiesel({ ...diesel, [e.motorista]: v })}
                usuario={usuario}
              />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Todos</td><td></td><td className="n">{fmt(totais.t, 1)}</td><td className="n">{real(totais.frete)}</td>
              <td className="n">{totais.acertos > 0 ? `− ${real(totais.acertos)}` : totais.acertos < 0 ? `+ ${real(-totais.acertos)}` : '—'}</td>
              <td className="n">{real(totais.pagar)}</td><td></td>
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

function ExtratoLinha({ dados, e, aberto, alternar, diesel, setDiesel, usuario }: {
  dados: DadosCustos; e: Extrato; aberto: boolean; alternar: () => void; diesel: string; setDiesel: (v: string) => void; usuario: string;
}) {
  const lanc = lancamentoDe(dados, e.motorista, e.periodo);
  const sit = textoSituacao(lanc);
  const [msg, setMsg] = useState('');
  const [gerando, setGerando] = useState(false);
  async function imagem() {
    setGerando(true);
    try {
      await compartilharOuBaixar(await imagensDe(dados, [e]), `Extrato de frete ${e.motorista}`);
    } finally {
      setGerando(false);
    }
  }
  async function informar() {
    if (!confirm(`Marcar o extrato de ${e.motorista} como informado? Fica registrado o valor de ${real(e.aPagar)} para a nota fiscal; os descontos deste extrato contam como acertados.`)) return;
    try {
      await gravarPagamento(lancamentoDoExtrato(e, hoje()), usuario);
      setMsg('Registrado como informado ao motorista.');
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    }
  }
  return (
    <>
      <tr className="clicavel" onClick={alternar}>
        <td><strong>{e.motorista}</strong></td>
        <td>{e.placas.join(', ') || '—'}</td>
        <td className="n">{fmt(e.toneladas, 1)}</td>
        <td className="n">{real(e.freteDevido)}</td>
        <td className={`n ${e.totalAcertos > 0 ? 'desconto' : e.totalAcertos < 0 ? 'acrescimo' : ''}`}>{e.totalAcertos ? (e.totalAcertos > 0 ? `− ${real(e.totalAcertos)}` : `+ ${real(-e.totalAcertos)}`) : '—'}</td>
        <td className="n"><strong>{real(e.aPagar)}</strong>{e.saldoParaProximo > 0 && <div className="mudo"><small>+ {real(e.saldoParaProximo)} a descontar depois</small></div>}</td>
        <td><span className={`situacao ${sit.classe}`}>{sit.texto}</span></td>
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
              <div className="lado-a-lado">
                <div className="conta">
                  <div><span>Frete das cargas do período</span><strong>{real(e.freteDevido)}</strong></div>
                  <div>
                    <label>(−) Diesel <small className="mudo">(só no primeiro pagamento)</small> <input inputMode="decimal" value={diesel} onChange={(ev) => setDiesel(ev.target.value)} placeholder="0,00" disabled={!!lanc} /></label>
                    <strong>{e.diesel ? `− ${real(e.diesel)}` : '—'}</strong>
                  </div>
                  {e.acertos.map((a) => (
                    <div key={a.pagamento.id} className={a.aplicado >= 0 ? 'desconto' : 'acrescimo'}>
                      <span>{a.aplicado >= 0 ? '(−) Desconto' : '(+) Acréscimo'}: pagamento de {fmtData(a.pagamento.pagoEm)}</span>
                      <strong>{a.aplicado >= 0 ? `− ${real(a.aplicado)}` : `+ ${real(-a.aplicado)}`}</strong>
                    </div>
                  ))}
                  <div className="total"><span>Valor a pagar (nota fiscal)</span><strong>{real(e.aPagar)}</strong></div>
                </div>
                <FormBanco key={e.motorista} dados={dados} motorista={e.motorista} />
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
                <button onClick={imagem} disabled={gerando}>{gerando ? 'Gerando…' : 'Imagem do extrato'}</button>
                {!lanc && <button className="primario" onClick={informar}>Marcar como informado ao motorista</button>}
              </div>
              {lanc && (
                <>
                  {!estaPago(lanc) && Math.abs(lanc.liquidoPago - e.aPagar) >= 0.01 && (
                    <p className="erro">Os valores mudaram desde que o extrato foi informado ({real(lanc.liquidoPago)}; hoje {real(e.aPagar)}). Se for o caso, desfaça e informe de novo.</p>
                  )}
                  <AcoesLancamento l={lanc} />
                </>
              )}
              {msg && <p className="mudo">{msg}</p>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

/** Dados bancários do motorista (gravados no app; só a conta do gestor de pagamento vê). */
function FormBanco({ dados, motorista }: { dados: DadosCustos; motorista: string }) {
  const { banco, sugestao, cadastrado } = bancoDe(dados, motorista);
  const [form, setForm] = useState<Partial<DadosBancariosMotorista>>(banco);
  const [editando, setEditando] = useState(!cadastrado);
  const [msg, setMsg] = useState('');
  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    try {
      await salvarBancarios(motorista, Object.fromEntries(CAMPOS_BANCO.map(({ campo }) => [campo, String(form[campo] ?? '').trim()])));
      setEditando(false);
      setMsg('Dados bancários salvos.');
    } catch (err) {
      setMsg(`Não foi possível salvar: ${(err as Error).message}`);
    }
  }
  return (
    <form className="banco" onSubmit={salvar}>
      <div className="cabecalho"><h4>Dados para o pagamento</h4>{!editando && <button type="button" className="link" onClick={() => setEditando(true)}>editar</button>}</div>
      {!editando ? (
        <dl>
          {CAMPOS_BANCO.filter(({ campo }) => banco[campo]).map(({ campo, rotulo }) => (
            <div key={campo}><dt>{rotulo}</dt><dd>{banco[campo]}</dd></div>
          ))}
        </dl>
      ) : (
        <>
          {sugestao && !cadastrado && (
            <p className="dica">
              Há dados do caminhão {sugestao.placa} (planilha de novembro).{' '}
              <button type="button" className="link" onClick={() => setForm({ ...form, ...sugestao.banco })}>usar esses dados</button>
            </p>
          )}
          <div className="grade-banco">
            {CAMPOS_BANCO.map(({ campo, rotulo }) => (
              <label key={campo}>{rotulo}<input value={form[campo] ?? ''} onChange={(ev) => setForm({ ...form, [campo]: ev.target.value })} autoComplete="off" /></label>
            ))}
          </div>
          <div className="acoes">
            <button type="submit" className="primario">Salvar dados bancários</button>
            {cadastrado && <button type="button" onClick={() => { setForm(banco); setEditando(false); }}>Cancelar</button>}
          </div>
        </>
      )}
      {msg && <p className="mudo">{msg}</p>}
    </form>
  );
}

/** Passos de um lançamento: nota fiscal recebida → pagamento (quanto e quando); desfazer enquanto não pago. */
function AcoesLancamento({ l }: { l: PagamentoFrete }) {
  const [nf, setNf] = useState(l.notaFiscal?.numero ?? '');
  const [dataNf, setDataNf] = useState(l.notaFiscal?.data ?? hoje());
  const [valor, setValor] = useState(String(l.valorPago ?? l.liquidoPago).replace('.', ','));
  const [pagoEm, setPagoEm] = useState(l.pagoEm || hoje());
  const [msg, setMsg] = useState('');
  const fazer = (f: () => Promise<void>, ok: string) => () => {
    f().then(() => setMsg(ok)).catch((err) => setMsg(`Não foi possível: ${(err as Error).message}`));
  };
  const pago = estaPago(l);
  return (
    <div className="passos">
      <div className={`passo ${l.informadoEm || l.origem === 'planilha' ? 'feito' : ''}`}>
        <strong>1. Informado ao motorista</strong>
        <span>{l.origem === 'planilha' ? 'importado da planilha' : l.informadoEm ? `${fmtData(l.informadoEm)} · ${real(l.liquidoPago)}` : '—'}</span>
      </div>
      <div className={`passo ${l.notaFiscal?.numero ? 'feito' : ''}`}>
        <strong>2. Nota fiscal</strong>
        <span className="linha-form">
          <input placeholder="nº da nota" value={nf} onChange={(ev) => setNf(ev.target.value)} />
          <input type="date" value={dataNf} onChange={(ev) => setDataNf(ev.target.value)} />
          <button
            disabled={!nf.trim()}
            onClick={fazer(() => atualizarPagamento(l.id, { notaFiscal: { numero: nf.trim(), data: dataNf }, ...(pago ? {} : { status: 'nota' as const }) }), 'Nota fiscal registrada.')}
          >
            {l.notaFiscal?.numero ? 'Atualizar nota' : 'Nota recebida'}
          </button>
        </span>
      </div>
      <div className={`passo ${pago ? 'feito' : ''}`}>
        <strong>3. Pagamento</strong>
        <span className="linha-form">
          <label className="inline">Valor pago <input inputMode="decimal" value={valor} onChange={(ev) => setValor(ev.target.value)} /></label>
          <label className="inline">em <input type="date" value={pagoEm} onChange={(ev) => setPagoEm(ev.target.value)} /></label>
          <button
            className={pago ? '' : 'primario'}
            disabled={numero(valor) == null}
            onClick={fazer(() => atualizarPagamento(l.id, { status: 'pago', valorPago: numero(valor), pagoEm }), 'Pagamento registrado.')}
          >
            {pago ? 'Atualizar pagamento' : 'Registrar pagamento'}
          </button>
          {pago && l.origem === 'app' && (
            <button className="link" onClick={fazer(() => atualizarPagamento(l.id, { status: l.notaFiscal?.numero ? 'nota' : 'informado', valorPago: null, pagoEm: '' }), 'Voltou para "não pago".')}>
              não foi pago
            </button>
          )}
        </span>
        {pago && Math.abs((l.valorPago ?? l.liquidoPago) - l.liquidoPago) >= 0.01 && (
          <span className="mudo">Pago {real(l.valorPago ?? 0)} de {real(l.liquidoPago)}: a diferença entra no próximo extrato.</span>
        )}
      </div>
      {!pago && (
        <button className="link perigo" onClick={() => { if (confirm('Desfazer este lançamento? O extrato volta a "a informar".')) void excluirPagamento(l.id); }}>
          desfazer lançamento
        </button>
      )}
      {msg && <p className="mudo">{msg}</p>}
    </div>
  );
}

export function Pagamentos({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [periodo, setPeriodo] = useState<Periodo>({ de: '2026-11-17', ate: '2026-11-30' });
  const [pagoEm, setPagoEm] = useState('2026-12-02');
  const [previa, setPrevia] = useState<{ pagamentos: Omit<PagamentoFrete, 'id'>[]; avisos: string[]; nome: string } | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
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

  const lista = [...dados.pagamentos].reverse().map((p) => ({ p, x: estaPago(p) ? diferencaDoPagamento(dados, p, dados.pagamentos) : null }));
  const aguardando = lista.filter(({ p }) => !estaPago(p)).length;
  return (
    <section className="cartao">
      <div className="cabecalho"><h2>Notas e pagamentos</h2></div>
      <p className="dica">
        Cada extrato informado aguarda a nota fiscal do motorista e depois o pagamento. Depois de pago, a diferença é recalculada com os dados de hoje (faixa certa de cada
        talhão e cargas corrigidas): o que foi pago a mais é descontado no próximo extrato, com o motivo.
        {aguardando > 0 && <strong> {aguardando} aguardando nota ou pagamento.</strong>}
      </p>
      {!lista.length ? (
        <p className="vazio">Nenhum lançamento ainda.</p>
      ) : (
        <table className="tabela">
          <thead><tr><th>Motorista</th><th>Cargas de</th><th>Situação</th><th className="n">Combinado (nota)</th><th className="n">Pago</th><th className="n">Diferença</th></tr></thead>
          <tbody>
            {lista.map(({ p, x }) => {
              const sit = textoSituacao(p);
              return (
                <Fragment key={p.id}>
                  <tr className="clicavel" onClick={() => setAberto(aberto === p.id ? null : p.id)}>
                    <td><strong>{p.motorista}</strong> <span className="mudo"><small>{p.placa}{p.origem === 'planilha' ? ' · planilha' : ''}</small></span></td>
                    <td>{fmtData(p.periodo.de).slice(0, 5)} a {fmtData(p.periodo.ate)}</td>
                    <td><span className={`situacao ${sit.classe}`}>{sit.texto}</span></td>
                    <td className="n">{real(p.liquidoPago)}{p.diesel ? <div className="mudo"><small>diesel {real(p.diesel)}</small></div> : null}</td>
                    <td className="n">{estaPago(p) ? real(p.valorPago ?? p.liquidoPago) : '—'}</td>
                    <td className={`n ${x && x.diferenca >= LIMIAR_ACERTO ? 'desconto' : x && x.diferenca <= -LIMIAR_ACERTO ? 'acrescimo' : ''}`}>
                      {!x ? '—' : Math.abs(x.diferenca) < LIMIAR_ACERTO ? 'ok' : x.diferenca > 0 ? `recebeu ${real(x.diferenca)} a mais` : `recebeu ${real(-x.diferenca)} a menos`}
                      {x && x.jaAcertado !== 0 && <div className="mudo"><small>acertado {real(x.jaAcertado)}</small></div>}
                    </td>
                  </tr>
                  {aberto === p.id && (
                    <tr className="detalhe">
                      <td colSpan={6}>
                        {x && x.explicacao.length > 0 && (
                          <div className="motivos"><p>{x.explicacao.map((i) => `• ${i.texto} = ${real(Math.abs(i.valor))}${i.valor < 0 ? ' a menos' : ' a mais'}`).join('\n')}</p></div>
                        )}
                        <AcoesLancamento l={p} />
                        {p.origem === 'planilha' && (
                          <button className="link perigo" onClick={() => { if (confirm(`Excluir o pagamento importado de ${p.motorista}?`)) void excluirPagamento(p.id); }}>excluir</button>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}

      <div className="importar">
        <h3>Importar pagamentos já feitos (planilha)</h3>
        <p className="dica">
          Planilha de pagamento com a parte "valor que realmente foi pago" (Placa, Motorista, Período, Total (t), valor, DIESEL). Cada motorista vira um pagamento já pago; num
          caminhão com substitutos, o diesel fica no titular.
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
