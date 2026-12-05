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
  corrigirValorInformado,
  lancamentoDoExtrato,
  montarExtrato,
  motoristasDoPeriodo,
  responsavelDoPagamento,
  responsavelDaCarga,
  contaCorrente,
  type LinhaConta,
  totalAjustes,
  type AjusteManual,
  type Extrato,
  type PagamentoFrete,
} from '../../src/extratoFrete';
import { lerXlsxPagamentos } from '../../src/pagamentosPlanilha';
import { lerArquivoPagamento } from '../../src/relatorioPagamento';
import { fimDoMes, type Periodo } from '../../src/periodo';
import { TAXAS_PADRAO } from '../../src/relatorioPagamento';
import { fmt, fmtData, hoje } from '../../src/util';
import {
  anexarNota,
  atualizarPagamento,
  CAMPOS_BANCO,
  excluirPagamento,
  gravarPagamento,
  lerNota,
  removerNota,
  salvarBancarios,
  useDadosCustos,
  type DadosBancariosMotorista,
  type DadosCustos,
} from './dados';
import { compartilharOuBaixar, gerarImagemExtrato } from './imagemExtrato';
import { baixarExtratosPdf } from './pdfExtrato';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Nº do caminhão (relação de veículos) das placas; sem número vai para o fim da lista. */
function numeroCaminhao(dados: DadosCustos, placas: string[]): number {
  const ns = placas.map((p) => dados.veiculos.find((v) => normalizarPlaca(v.placa) === normalizarPlaca(p))?.numero).filter((n): n is number => n != null);
  return ns.length ? Math.min(...ns) : Number.MAX_SAFE_INTEGER;
}
/** "9 · BWQ8D01" */
function textoCaminhoes(dados: DadosCustos, placas: string[]): string {
  return placas.map((p) => { const n = numeroCaminhao(dados, [p]); return n < Number.MAX_SAFE_INTEGER ? `${n} · ${p}` : p; }).join(', ');
}
/** Extrato para a imagem e o PDF: o caminhão aparece como "4 · CRY4H95". */
function comNumeroCaminhao(dados: DadosCustos, e: Extrato): Extrato {
  return { ...e, placas: e.placas.map((p) => textoCaminhoes(dados, [p])) };
}
/**
 * Extrato do caminhão no período; já informado ao motorista: o diesel do lançamento e a diferença do valor
 * da nota para o calculado (ajusteNota, ex.: erro de cálculo).
 */
function extratoComLancamento(dados: DadosCustos, motorista: string, periodo: Periodo, digitados: AjusteManual[]): Extrato {
  const e0 = montarExtrato(dados, motorista, periodo, dados.pagamentos, 0, TAXAS_PADRAO, digitados);
  const l = lancamentoDe(dados, motorista, periodo, e0);
  if (!l || l.origem !== 'app' || estaPago(l)) return e0;
  // já informado: os descontos e acréscimos são os do lançamento
  const e = montarExtrato(dados, motorista, periodo, dados.pagamentos, l.diesel, TAXAS_PADRAO, l.ajustes ?? []);
  const ajuste = Math.round((l.liquidoPago - e.aPagar) * 100) / 100;
  return Math.abs(ajuste) >= 0.01 ? { ...e, ajusteNota: ajuste } : e;
}

/** Descontos e acréscimos do extrato: diesel, acertos de pagamentos anteriores e a diferença do valor da nota (positivo = acréscimo). */
const ajustesDo = (e: Extrato) => Math.round((-e.diesel + totalAjustes(e.ajustes) - e.totalAcertos + (e.ajusteNota ?? 0)) * 100) / 100;

/** Linha de desconto ou acréscimo sendo digitada no extrato. */
interface LinhaAjuste {
  tipo: 'desconto' | 'acrescimo';
  valor: string;
  obs: string;
}
const paraAjustes = (ls: LinhaAjuste[] = []): AjusteManual[] =>
  ls.map((l) => ({ tipo: l.tipo, valor: numero(l.valor) ?? 0, obs: l.obs.trim() })).filter((a) => a.valor > 0);
/** Valor da nota: o calculado ou o informado ao motorista. */
const valorDaNota = (e: Extrato) => Math.round((e.aPagar + (e.ajusteNota ?? 0)) * 100) / 100;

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
  const [aba, setAba] = useState<'extratos' | 'conta' | 'pagamentos'>('extratos');
  return (
    <>
      <header className="topo">
        <strong>Custos da colheita · Fretes</strong>
        <nav>
          <button className={aba === 'extratos' ? 'ativa' : ''} onClick={() => setAba('extratos')}>Extratos</button>
          <button className={aba === 'conta' ? 'ativa' : ''} onClick={() => setAba('conta')}>Conta corrente</button>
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
        ) : aba === 'conta' ? (
          <ContaCorrente dados={dados} />
        ) : (
          <Pagamentos dados={dados} usuario={usuario.email ?? ''} />
        )}
      </main>
    </>
  );
}

/** Início da colheita (17/11/2026): nenhum período começa antes. */
export const INICIO_COLHEITA = '2026-11-17';

/** Período do mês: do dia 1 (ou do início da colheita, no primeiro mês) ao último dia. */
const periodoDoMes = (am: string): Periodo => ({ de: `${am}-01` < INICIO_COLHEITA ? INICIO_COLHEITA : `${am}-01`, ate: fimDoMes(am) });
const maior = (a: string, b: string) => (a > b ? a : b);

/** Seletor de período: mês das cargas ou datas livres (nunca antes do início da colheita). */
function usePeriodo(dados: DadosCustos) {
  const meses = useMemo(
    () => [...new Set(dados.cargas.filter((c) => cargaPesada(c) && c.saidaEm.slice(0, 10) >= INICIO_COLHEITA).map((c) => c.saidaEm.slice(0, 7)))].sort().reverse(),
    [dados.cargas],
  );
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(hoje().slice(0, 7)));
  const doMes = periodoDoMes(periodo.de.slice(0, 7));
  const mes = periodo.de === doMes.de && periodo.ate === doMes.ate ? periodo.de.slice(0, 7) : '';
  const campos = (
    <div className="campos-periodo">
      <label>
        Mês
        <select value={mes} onChange={(e) => e.target.value && setPeriodo(periodoDoMes(e.target.value))}>
          <option value="">outro período</option>
          {meses.map((m) => <option key={m} value={m}>{nomeMes(m)}</option>)}
        </select>
      </label>
      <label>
        De
        <input type="date" value={periodo.de} min={INICIO_COLHEITA} max={periodo.ate} onChange={(e) => e.target.value && setPeriodo({ ...periodo, de: maior(e.target.value, INICIO_COLHEITA) })} />
      </label>
      <label>
        Até
        <input type="date" value={periodo.ate} min={periodo.de} onChange={(e) => e.target.value && setPeriodo({ ...periodo, ate: maior(e.target.value, periodo.de) })} />
      </label>
      <small className="mudo">A colheita começou em {fmtData(INICIO_COLHEITA)}.</small>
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

/**
 * Lançamento do motorista para este período: o de período igual; ou um de dentro do período que cubra todas as cargas
 * dele (ex.: mês de novembro e o fechamento de 17/11 a 30/11).
 */
function lancamentosDe(dados: DadosCustos, motorista: string, p: Periodo, e?: Extrato): PagamentoFrete[] {
  // do caminhão: os lançados por caminhão e os antigos, um por motorista (titular e substitutos)
  const dele = dados.pagamentos.filter((x) => chaveMotorista(responsavelDoPagamento(dados, x)) === chaveMotorista(motorista));
  const iguais = dele.filter((x) => x.periodo.de === p.de && x.periodo.ate === p.ate);
  if (iguais.length || !e?.cargas.length) return iguais;
  const dentro = dele.filter((x) => x.periodo.de >= p.de && x.periodo.ate <= p.ate);
  // um período de dentro que cubra todas as cargas do caminhão
  const periodo = dentro.find((x) => e.cargas.every((c) => c.saidaEm.slice(0, 10) >= x.periodo.de && c.saidaEm.slice(0, 10) <= x.periodo.ate))?.periodo;
  return periodo ? dentro.filter((x) => x.periodo.de === periodo.de && x.periodo.ate === periodo.ate) : [];
}

/** Lançamento do extrato (para os passos nota → pagamento): o do caminhão; nos antigos, se houver um só. */
function lancamentoDe(dados: DadosCustos, motorista: string, p: Periodo, e?: Extrato): PagamentoFrete | undefined {
  const ls = lancamentosDe(dados, motorista, p, e);
  return ls.find((x) => x.porCaminhao) ?? (ls.length === 1 ? ls[0] : undefined);
}

/** Pagamentos já feitos do extrato, com a diferença de cada um para o cálculo certo. */
function fechamentosDe(dados: DadosCustos, e: Extrato) {
  return lancamentosDe(dados, e.motorista, e.periodo, e)
    .filter(estaPago)
    .map((l) => diferencaDoPagamento(dados, l, dados.pagamentos));
}

function textoSituacao(l: PagamentoFrete | undefined): { texto: string; classe: string } {
  if (!l) return { texto: 'a informar', classe: 'sit-pendente' };
  if (estaPago(l)) return { texto: `pago ${real(l.valorPago ?? l.liquidoPago)}${l.pagoEm ? ` em ${fmtData(l.pagoEm).slice(0, 5)}` : ''}`, classe: 'sit-pago' };
  if (l.aPagarEm) {
    const nota = l.notaFiscal?.numero ? `nota ${l.notaFiscal.numero} · ` : '';
    return { texto: `${nota}a pagar ${real(l.valorAPagar ?? l.liquidoPago)} em ${fmtData(l.aPagarEm).slice(0, 5)}`, classe: 'sit-nota' };
  }
  if (l.status === 'nota') return { texto: `nota ${l.notaFiscal?.numero ?? ''} · aguardando pagamento`, classe: 'sit-nota' };
  return { texto: `informado ${l.informadoEm ? fmtData(l.informadoEm).slice(0, 5) : ''} · aguardando nota`, classe: 'sit-informado' };
}

async function imagensDe(dados: DadosCustos, extratos: Extrato[]) {
  return Promise.all(
    extratos.map(async (e) => ({ blob: await gerarImagemExtrato(comNumeroCaminhao(dados, e), bancoDe(dados, e.motorista).banco), nome: `Extrato frete ${e.motorista} ${e.periodo.de} a ${e.periodo.ate}.png` })),
  );
}

export function Extratos({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const { periodo, campos } = usePeriodo(dados);
  const [aberto, setAberto] = useState<string | null>(null);
  const [ajustes, setAjustes] = useState<Record<string, LinhaAjuste[]>>({});
  const [gerando, setGerando] = useState(false);
  const [msgImport, setMsgImport] = useState('');
  const arquivo = useRef<HTMLInputElement>(null);
  const [pagoEmImport, setPagoEmImport] = useState(() => hoje());
  const extratos = useMemo(
    () =>
      motoristasDoPeriodo(dados, periodo, dados.pagamentos)
        .map((m) => extratoComLancamento(dados, m, periodo, paraAjustes(ajustes[m])))
        .sort((a, b) => numeroCaminhao(dados, a.placas) - numeroCaminhao(dados, b.placas) || a.motorista.localeCompare(b.motorista)),
    [dados, periodo, ajustes],
  );
  // total a pagar: só o que ainda não foi pago; o já pago aparece à parte
  const totais = extratos.reduce(
    (s, e) => {
      const fs = fechamentosDe(dados, e);
      const pago = fs.length ? fs.reduce((s, x) => s + (x.pagamento.valorPago ?? x.pagamento.liquidoPago), 0) : null;
      return { t: s.t + e.toneladas, frete: s.frete + e.freteDevido, acertos: s.acertos + ajustesDo(e), pagar: s.pagar + (pago == null ? valorDaNota(e) : 0), pago: s.pago + (pago ?? 0) };
    },
    { t: 0, frete: 0, acertos: 0, pagar: 0, pago: 0 },
  );
  async function pdfDeTodos() {
    setGerando(true);
    try {
      await baixarExtratosPdf(
        extratos.map((e) => ({ e: comNumeroCaminhao(dados, e), banco: bancoDe(dados, e.motorista).banco, fechamentos: fechamentosDe(dados, e) })),
        `Extratos de frete ${periodo.de} a ${periodo.ate}.pdf`,
      );
    } finally {
      setGerando(false);
    }
  }
  // período sem nenhum lançamento: oferece registrar o fechamento feito fora do app (planilha)
  const semLancamentos = extratos.length > 0 && !extratos.some((e) => lancamentosDe(dados, e.motorista, e.periodo, e).length);
  async function importarFechamento(f: File) {
    setMsgImport('');
    try {
      const r = await lerXlsxPagamentos(await f.arrayBuffer(), dados, periodo, pagoEmImport);
      if (!r.pagamentos.length) throw new Error('nenhum pagamento na planilha.');
      const avisos = r.avisos.length ? `\n\nAvisos:\n${r.avisos.join('\n')}` : '';
      if (!confirm(`Registrar ${r.pagamentos.length} pagamento(s) de ${fmtData(periodo.de)} a ${fmtData(periodo.ate)}, pagos em ${fmtData(pagoEmImport)}, e os dados bancários da planilha?${avisos}`)) return;
      for (const p of r.pagamentos) await gravarPagamento(p, usuario);
      let nBanco = 0;
      for (const p of r.pagamentos) {
        const b = r.bancoPorPlaca.get(p.placa);
        if (!b || bancoDe(dados, p.motorista).cadastrado) continue;
        await salvarBancarios(p.motorista, { nomeNota: b.nomeNota, cnpj: b.cnpj, nomeConta: b.nomeConta, banco: b.banco, agencia: b.agencia, conta: b.conta, pix: '' });
        nBanco++;
      }
      setMsgImport(`${r.pagamentos.length} pagamento(s) registrados${nBanco ? ` e dados bancários de ${nBanco} motorista(s)` : ''}.`);
    } catch (e) {
      setMsgImport(`Não foi possível importar: ${(e as Error).message}`);
    } finally {
      if (arquivo.current) arquivo.current.value = '';
    }
  }

  return (
    <section className="cartao">
      <div className="cabecalho">
        <h2>Extratos por caminhão</h2>
        {extratos.length > 0 && <button onClick={pdfDeTodos} disabled={gerando}>{gerando ? 'Gerando…' : 'PDF de todos'}</button>}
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
      {semLancamentos && (
        <div className="importar-fechamento">
          <strong>Este período já foi pago fora do app?</strong> (como o primeiro fechamento, de 17/11 a 30/11) Escolha a planilha do pagamento (ex.: <em>Colheita - pagamento
          por caminhao 2026-11-17 a 2026-11-30.xlsx</em>, pago em 02/12) para registrar o que cada motorista recebeu (toneladas, R$/t, diesel). A diferença para o cálculo certo
          aparece aqui e é descontada no próximo extrato. Os dados bancários entram pela aba Notas e pagamentos.
          <div className="campos-periodo">
            <label>Pago em<input type="date" value={pagoEmImport} onChange={(ev) => setPagoEmImport(ev.target.value)} /></label>
            <button onClick={() => arquivo.current?.click()}>Escolher planilha do pagamento</button>
            <input ref={arquivo} type="file" accept=".xlsx" hidden onChange={(ev) => ev.target.files?.[0] && importarFechamento(ev.target.files[0])} />
          </div>
        </div>
      )}
      {msgImport && <p className="mudo">{msgImport}</p>}
      {!extratos.length ? (
        <p className="vazio">Nenhuma carga nem acerto pendente neste período.</p>
      ) : (
        <table className="tabela extratos">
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
                linhas={ajustes[e.motorista] ?? []}
                setLinhas={(v) => setAjustes({ ...ajustes, [e.motorista]: v })}
                usuario={usuario}
              />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Todos</td><td></td><td className="n">{fmt(totais.t, 1)}</td><td className="n">{real(totais.frete)}</td>
              <td className="n">{totais.acertos < -0.005 ? `− ${real(-totais.acertos)}` : totais.acertos > 0.005 ? `+ ${real(totais.acertos)}` : '—'}</td>
              <td className="n">{real(totais.pagar)}{totais.pago > 0 && <div className="mudo"><small>já pago {real(totais.pago)}</small></div>}</td><td></td>
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

function ExtratoLinha({ dados, e, aberto, alternar, linhas, setLinhas, usuario }: {
  dados: DadosCustos; e: Extrato; aberto: boolean; alternar: () => void; linhas: LinhaAjuste[]; setLinhas: (v: LinhaAjuste[]) => void; usuario: string;
}) {
  const lancs = lancamentosDe(dados, e.motorista, e.periodo, e);
  const lanc = lancamentoDe(dados, e.motorista, e.periodo, e);
  // período já pago (ex.: primeiro fechamento, pela planilha, um pagamento por motorista do caminhão): o que foi pago e a diferença para o cálculo certo
  const fechs = fechamentosDe(dados, e);
  const pagoTotal = fechs.reduce((s, x) => s + (x.pagamento.valorPago ?? x.pagamento.liquidoPago), 0);
  const difTotal = fechs.reduce((s, x) => s + x.diferenca, 0);
  const ultimoPago = fechs.map((x) => x.pagamento.pagoEm).sort().pop();
  const sit = lanc || !lancs.length ? textoSituacao(lanc) : { texto: `pago ${real(pagoTotal)}${ultimoPago ? ` em ${fmtData(ultimoPago).slice(0, 5)}` : ''}`, classe: 'sit-pago' };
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
  // pagamento programado direto no extrato: fica "a pagar" na data; o pago de fato é comprovado depois
  // enquanto não editados, seguem o calculado (muda com o diesel); o valor a pagar segue o da nota
  const calculado = e.aPagar.toFixed(2).replace('.', ',');
  const [valorNotaEditado, setValorNota] = useState<string | null>(null);
  const valorNota = valorNotaEditado ?? calculado;
  const [valorPagoEditado, setValorPago] = useState<string | null>(null);
  const valorPago = valorPagoEditado ?? valorNota;
  const [pagoEm, setPagoEm] = useState(hoje());
  // valor da nota fiscal (o informado ao motorista); diferente do extrato, os descontos que não entraram voltam para o próximo
  const lancamentoNovo = () => {
    const base = lancamentoDoExtrato(e, hoje());
    const nota = numero(valorNota);
    return nota == null || Math.abs(nota - base.liquidoPago) < 0.01 ? base : { ...base, ...corrigirValorInformado(base, nota) };
  };
  const avisoNota = () => {
    const nota = numero(valorNota);
    return nota != null && Math.abs(nota - e.aPagar) >= 0.01 ? ` Valor da nota ${real(nota)} (o extrato dá ${real(e.aPagar)}).` : '';
  };
  async function registrarPago() {
    const v = numero(valorPago);
    if (v == null) return;
    if (!confirm(`Marcar ${real(v)} a pagar a ${e.motorista} em ${fmtData(pagoEm)}? Na data, comprove quanto foi pago.${avisoNota()}`)) return;
    try {
      await gravarPagamento({ ...lancamentoNovo(), aPagarEm: pagoEm, valorAPagar: v }, usuario);
      setMsg(`A pagar em ${fmtData(pagoEm)}.`);
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    }
  }
  async function informar() {
    if (!confirm(`Marcar o extrato de ${e.motorista} como informado? Fica registrado o valor de ${real(numero(valorNota) ?? e.aPagar)} para a nota fiscal.${avisoNota()}`)) return;
    try {
      await gravarPagamento(lancamentoNovo(), usuario);
      setMsg('Registrado como informado ao motorista.');
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    }
  }
  return (
    <>
      <tr className="clicavel" onClick={alternar}>
        <td><strong>{e.motorista}</strong></td>
        <td className="caminhao">{textoCaminhoes(dados, e.placas) || '—'}</td>
        <td className="n">{fmt(e.toneladas, 1)}</td>
        <td className="n">{real(e.freteDevido)}</td>
        <td className={`n ${ajustesDo(e) < 0 ? 'desconto' : ajustesDo(e) > 0 ? 'acrescimo' : ''}`}>{ajustesDo(e) ? (ajustesDo(e) < 0 ? `− ${real(-ajustesDo(e))}` : `+ ${real(ajustesDo(e))}`) : '—'}</td>
        <td className="n">
          {fechs.length ? (
            <>
              <span className="mudo">pago</span> <strong>{real(pagoTotal)}</strong>
              {Math.abs(difTotal) >= LIMIAR_ACERTO && (
                <div className={difTotal > 0 ? 'desconto' : 'acrescimo'}><small>recebeu {real(Math.abs(difTotal))} a {difTotal > 0 ? 'mais' : 'menos'}</small></div>
              )}
            </>
          ) : (
            <>
              <strong>{real(valorDaNota(e))}</strong>
              {e.saldoParaProximo > 0 && <div className="mudo"><small>+ {real(e.saldoParaProximo)} a descontar depois</small></div>}
            </>
          )}
        </td>
        <td><span className={`situacao ${sit.classe}`}>{sit.texto}</span></td>
      </tr>
      {aberto && (
        <tr className="detalhe">
          <td colSpan={7}>
            <div className="extrato">
              {e.motoristas.length > 1 && (
                <p className="dica">
                  Motoristas do caminhão: {e.motoristas.map((m) => `${m.nome} (${fmt(m.toneladas, 1)} t)`).join(' · ')}. O pagamento é feito na conta do caminhão.
                </p>
              )}
              <table className="tabela compacta">
                <thead><tr><th>Talhão</th><th>Trecho até as trincheiras</th><th className="n">R$/t</th><th className="n">Cargas</th><th className="n">Toneladas</th><th className="n">Frete</th></tr></thead>
                <tbody>
                  {e.porTalhao.map((l) => (
                    <tr key={l.talhaoId}><td>{l.talhao}</td><td>{l.trecho}</td><td className="n">{real(l.valorPorT)}</td><td className="n">{l.cargas}</td><td className="n">{fmt(l.toneladas, 2)}</td><td className="n">{real(l.valor)}</td></tr>
                  ))}
                </tbody>
              </table>
              <div className="lado-a-lado">
                {fechs.length ? <div className="fechamentos">{fechs.map((x) => <Fechamento key={x.pagamento.id} x={x} comMotorista={fechs.length > 1} />)}</div> : (
                <div className="conta">
                  <div><span>Frete das cargas do período</span><strong>{real(e.freteDevido)}</strong></div>
                  {e.diesel > 0 && <div className="desconto"><span>(−) Diesel</span><strong>− {real(e.diesel)}</strong></div>}
                  {lancs.length ? (
                    e.ajustes.map((a, i) => (
                      <div key={i} className={a.tipo === 'desconto' ? 'desconto' : 'acrescimo'}>
                        <span>{a.tipo === 'desconto' ? '(−) Desconto' : '(+) Acréscimo'}{a.obs ? `: ${a.obs}` : ''}</span>
                        <strong>{a.tipo === 'desconto' ? `− ${real(a.valor)}` : `+ ${real(a.valor)}`}</strong>
                      </div>
                    ))
                  ) : (
                    <>
                      {linhas.map((l, i) => {
                        const mudar = (campo: Partial<LinhaAjuste>) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, ...campo } : x)));
                        return (
                          <div key={i} className={`linha-ajuste ${l.tipo === 'desconto' ? 'desconto' : 'acrescimo'}`}>
                            <span className="sinal">{l.tipo === 'desconto' ? '(−)' : '(+)'}</span>
                            <input className="obs" placeholder={l.tipo === 'desconto' ? 'desconto: observação (ex.: diesel)' : 'acréscimo: observação'} value={l.obs} onChange={(ev) => mudar({ obs: ev.target.value })} />
                            <input className="valor" inputMode="decimal" placeholder="0,00" value={l.valor} onChange={(ev) => mudar({ valor: ev.target.value })} />
                            <button type="button" className="link perigo" title="Tirar esta linha" onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}>×</button>
                          </div>
                        );
                      })}
                      <div className="mais-ajustes">
                        <button type="button" className="link" onClick={() => setLinhas([...linhas, { tipo: 'desconto', valor: '', obs: '' }])}>+ desconto</button>
                        <button type="button" className="link" onClick={() => setLinhas([...linhas, { tipo: 'acrescimo', valor: '', obs: '' }])}>+ acréscimo</button>
                      </div>
                    </>
                  )}
                  {e.acertos.map((a) => (
                    <div key={a.pagamento.id} className={a.aplicado >= 0 ? 'desconto' : 'acrescimo'}>
                      <span>{a.aplicado >= 0 ? '(−) Desconto' : '(+) Acréscimo'}: pagamento de {fmtData(a.pagamento.pagoEm)}{a.pagamento.porCaminhao || chaveMotorista(a.pagamento.motorista) === chaveMotorista(e.motorista) ? '' : ` (${a.pagamento.motorista})`}</span>
                      <strong>{a.aplicado >= 0 ? `− ${real(a.aplicado)}` : `+ ${real(-a.aplicado)}`}</strong>
                    </div>
                  ))}
                  {e.ajusteNota ? (
                    <>
                      <div className="subtotal"><span>Valor a pagar (calculado)</span><strong>{real(e.aPagar)}</strong></div>
                      <div className={e.ajusteNota > 0 ? 'acrescimo' : 'desconto'}>
                        <span>{e.ajusteNota > 0 ? '(+) Acréscimo' : '(−) Desconto'}: diferença no valor da nota (erro de cálculo)</span>
                        <strong>{e.ajusteNota > 0 ? `+ ${real(e.ajusteNota)}` : `− ${real(-e.ajusteNota)}`}</strong>
                      </div>
                      <div className="total"><span>Valor da nota</span><strong>{real(valorDaNota(e))}</strong></div>
                      <p className="mudo"><small>{e.ajusteNota > 0 ? 'Pago a mais' : 'Pago a menos'}: depois do pagamento, os {real(Math.abs(e.ajusteNota))} entram no próximo extrato.</small></p>
                    </>
                  ) : (
                    <div className="total"><span>Valor a pagar (calculado)</span><strong>{real(e.aPagar)}</strong></div>
                  )}
                </div>
                )}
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
                  <thead><tr><th>Saída</th><th>Romaneio</th><th>Caminhão</th><th>Motorista</th><th>Talhão</th><th className="n">Toneladas</th><th className="n">R$/t</th><th className="n">Frete</th></tr></thead>
                  <tbody>
                    {e.cargas.map((c) => (
                      <tr key={c.id}><td>{fmtData(c.saidaEm.slice(0, 10)).slice(0, 5)} {c.saidaEm.slice(11, 16)}</td><td>{c.romaneio || '—'}</td><td>{c.placa}</td><td>{c.motorista}</td><td>{c.talhao}</td><td className="n">{fmt(c.toneladas, 2)}</td><td className="n">{real(c.valorPorT)}</td><td className="n">{real(c.valor)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </details>
              <div className="acoes">
                {!fechs.length && <button onClick={imagem} disabled={gerando}>{gerando ? 'Gerando…' : 'Imagem do extrato'}</button>}
                {!lancs.length && <button className="primario" onClick={informar}>Marcar como informado ao motorista</button>}
              </div>
              {!lancs.length && (
                <div className="passos">
                  <div className="passo">
                    <strong>Nota e pagamento</strong>
                    <span className="linha-form">
                      <label className="inline">Valor da nota <input inputMode="decimal" value={valorNota} onChange={(ev) => setValorNota(ev.target.value)} /></label>
                      <label className="inline">Valor a pagar <input inputMode="decimal" value={valorPago} onChange={(ev) => setValorPago(ev.target.value)} /></label>
                      <label className="inline">pagar em <input type="date" value={pagoEm} onChange={(ev) => setPagoEm(ev.target.value)} /></label>
                      <button disabled={numero(valorPago) == null} onClick={registrarPago}>Marcar a pagar</button>
                    </span>
                  </div>
                </div>
              )}
              {lanc && (
                <>
                  {!estaPago(lanc) && Math.abs(lanc.fretePago - e.freteDevido) >= 0.01 && (
                    <p className="erro">As cargas mudaram desde que o extrato foi informado (frete {real(lanc.fretePago)}; hoje {real(e.freteDevido)}). Se for o caso, desfaça e informe de novo.</p>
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

/** Fechamento de um período já pago: o que foi pago e a diferença para o cálculo certo (vai para o próximo extrato). */
function Fechamento({ x, comMotorista = false }: { x: ReturnType<typeof diferencaDoPagamento>; comMotorista?: boolean }) {
  const p = x.pagamento;
  return (
    <div className="conta fechamento">
      <h4>Fechamento registrado{comMotorista ? ` · ${p.motorista}` : ''}{p.origem === 'planilha' ? ' (planilha do pagamento)' : ''}</h4>
      <div><span>{p.valorPorTPago != null ? `Frete pago: ${fmt(p.toneladasPagas, 1)} t a ${real(p.valorPorTPago)}/t` : 'Frete pago'}</span><strong>{real(p.fretePago)}</strong></div>
      {p.diesel > 0 && <div><span>(−) Diesel</span><strong>− {real(p.diesel)}</strong></div>}
      {(p.ajustes ?? []).map((a, i) => (
        <div key={i} className={a.tipo === 'desconto' ? 'desconto' : 'acrescimo'}>
          <span>{a.tipo === 'desconto' ? '(−) Desconto' : '(+) Acréscimo'}{a.obs ? `: ${a.obs}` : ''}</span>
          <strong>{a.tipo === 'desconto' ? `− ${real(a.valor)}` : `+ ${real(a.valor)}`}</strong>
        </div>
      ))}
      {p.acertos.map((a) => (
        <div key={a.pagamentoId} className={a.valor >= 0 ? 'desconto' : 'acrescimo'}><span>{a.valor >= 0 ? '(−) Desconto de pagamento anterior' : '(+) Acréscimo de pagamento anterior'}</span><strong>{a.valor >= 0 ? `− ${real(a.valor)}` : `+ ${real(-a.valor)}`}</strong></div>
      ))}
      <div className="total"><span>Líquido pago{p.pagoEm ? ` em ${fmtData(p.pagoEm)}` : ''}</span><strong>{real(p.valorPago ?? p.liquidoPago)}</strong></div>
      <div><span>Frete correto do período (faixa de cada talhão)</span><strong>{real(x.devido)}</strong></div>
      {Math.abs(x.diferenca) >= LIMIAR_ACERTO ? (
        <>
          <div className={x.diferenca > 0 ? 'desconto' : 'acrescimo'}>
            <span>Recebeu a {x.diferenca > 0 ? 'mais (descontado no próximo pagamento)' : 'menos (acrescentado no próximo pagamento)'}</span>
            <strong>{real(Math.abs(x.diferenca))}</strong>
          </div>
          <p className="explicacao">{x.explicacao.map((i) => `• ${i.texto} = ${real(Math.abs(i.valor))}${i.valor < 0 ? ' a menos' : ' a mais'}`).join('\n')}</p>
          {x.jaAcertado !== 0 && <p className="mudo">Já acertado em pagamentos seguintes: {real(x.jaAcertado)}.</p>}
        </>
      ) : (
        <div><span>Diferença</span><strong>ok</strong></div>
      )}
    </div>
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

/** Arquivo da nota fiscal (PDF, XML ou foto): anexar, abrir, trocar ou remover. */
function AnexoNota({ l }: { l: PagamentoFrete }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState('');
  const [msg, setMsg] = useState('');
  const a = l.notaArquivo;
  async function enviar(f: File) {
    setMsg('');
    setOcupado('Enviando…');
    try {
      await anexarNota(l.id, f, a);
      setMsg('Arquivo da nota anexado.');
    } catch (err) {
      setMsg(`Não foi possível anexar: ${(err as Error).message}`);
    } finally {
      setOcupado('');
      if (entrada.current) entrada.current.value = '';
    }
  }
  async function abrir() {
    if (!a) return;
    setMsg('');
    setOcupado('Abrindo…');
    try {
      const url = URL.createObjectURL(await lerNota(l.id, a));
      const link = document.createElement('a');
      link.href = url;
      if (!/pdf|image/.test(a.tipo)) link.download = a.nome;
      else link.target = '_blank';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setMsg(`Não foi possível abrir: ${(err as Error).message}`);
    } finally {
      setOcupado('');
    }
  }
  async function remover() {
    if (!a || !confirm(`Remover o arquivo ${a.nome}?`)) return;
    try {
      await removerNota(l.id, a);
      setMsg('Arquivo removido.');
    } catch (err) {
      setMsg(`Não foi possível remover: ${(err as Error).message}`);
    }
  }
  return (
    <span className="anexo-nota">
      {a ? (
        <>
          <button type="button" className="link" onClick={abrir} disabled={!!ocupado} title={`Enviado em ${fmtData(a.enviadoEm.slice(0, 10))}`}>
            📎 {a.nome}
          </button>
          <span className="mudo"><small>{(a.tamanho / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB</small></span>
          <button type="button" className="link" onClick={() => entrada.current?.click()} disabled={!!ocupado}>trocar</button>
          <button type="button" className="link perigo" onClick={remover} disabled={!!ocupado}>remover</button>
        </>
      ) : (
        <button type="button" onClick={() => entrada.current?.click()} disabled={!!ocupado}>📎 Anexar arquivo da nota</button>
      )}
      <input ref={entrada} type="file" accept=".pdf,.xml,image/*" hidden onChange={(e) => e.target.files?.[0] && enviar(e.target.files[0])} />
      {ocupado && <span className="mudo">{ocupado}</span>}
      {msg && <span className="mudo">{msg}</span>}
    </span>
  );
}

/** Passos de um lançamento: nota fiscal recebida → pagamento (quanto e quando); desfazer enquanto não pago. */
function AcoesLancamento({ l }: { l: PagamentoFrete }) {
  const [nf, setNf] = useState(l.notaFiscal?.numero ?? '');
  const [dataNf, setDataNf] = useState(l.notaFiscal?.data ?? hoje());
  const [valor, setValor] = useState(String(l.valorPago ?? l.valorAPagar ?? l.liquidoPago).replace('.', ','));
  const [valorNota, setValorNota] = useState(String(l.liquidoPago).replace('.', ','));
  const [pagoEm, setPagoEm] = useState(l.pagoEm || l.aPagarEm || hoje());
  const [msg, setMsg] = useState('');
  const fazer = (f: () => Promise<void>, ok: string) => () => {
    f().then(() => setMsg(ok)).catch((err) => setMsg(`Não foi possível: ${(err as Error).message}`));
  };
  const pago = estaPago(l);
  const informado = !!l.informadoEm || l.origem === 'planilha';
  const temNota = !!l.notaFiscal?.numero;
  const naoFoiPago = () =>
    atualizarPagamento(l.id, { status: temNota ? 'nota' : 'informado', valorPago: null, pagoEm: '', aPagarEm: l.pagoEm || l.aPagarEm || '', valorAPagar: l.valorPago ?? l.valorAPagar ?? null });
  return (
    <div className="fluxo-pagamento">
      <div className="etapas">
        {/* 1. informado ao motorista */}
        <section className={`etapa ${informado ? 'feita' : ''}`}>
          <header><span className="num">1</span><h5>Informado ao motorista</h5></header>
          {l.origem === 'planilha' ? (
            <p className="mudo">Importado da planilha do pagamento.</p>
          ) : (
            <dl className="dados-etapa">
              <div><dt>Em</dt><dd>{l.informadoEm ? fmtData(l.informadoEm) : '—'}</dd></div>
              <div><dt>Valor informado</dt><dd className="valor">{real(l.liquidoPago)}</dd></div>
            </dl>
          )}
        </section>

        {/* 2. nota fiscal */}
        <section className={`etapa ${temNota ? 'feita' : ''}`}>
          <header>
            <span className="num">2</span><h5>Nota fiscal</h5>
            {temNota && <span className="situacao sit-nota">nº {l.notaFiscal!.numero}</span>}
          </header>
          <div className="campos-etapa">
            <label>Nº da nota<input value={nf} onChange={(ev) => setNf(ev.target.value)} placeholder="ex.: 1234" /></label>
            <label>Emitida em<input type="date" value={dataNf} onChange={(ev) => setDataNf(ev.target.value)} /></label>
            {l.origem === 'app' && <label>Valor da nota<input className="numero" inputMode="decimal" value={valorNota} onChange={(ev) => setValorNota(ev.target.value)} /></label>}
          </div>
          <div className="acoes-etapa">
            <button
              className={temNota ? '' : 'primario'}
              disabled={!nf.trim() || (l.origem === 'app' && numero(valorNota) == null)}
              onClick={fazer(async () => {
                const nota = numero(valorNota);
                // valor da nota diferente do informado: os descontos que não entraram voltam para o próximo extrato
                const valores = l.origem === 'app' && nota != null && Math.abs(nota - l.liquidoPago) >= 0.01 ? corrigirValorInformado(l, nota) : {};
                const aPagar = nota != null && l.valorAPagar != null && Math.abs(l.valorAPagar - l.liquidoPago) < 0.01 ? { valorAPagar: nota } : {};
                await atualizarPagamento(l.id, { notaFiscal: { numero: nf.trim(), data: dataNf }, ...valores, ...aPagar, ...(pago ? {} : { status: 'nota' as const }) });
              }, 'Nota fiscal registrada.')}
            >
              {temNota ? 'Atualizar nota' : 'Registrar nota'}
            </button>
          </div>
          <AnexoNota l={l} />
        </section>

        {/* 3. pagamento */}
        <section className={`etapa ${pago ? 'feita' : ''}`}>
          <header>
            <span className="num">3</span><h5>Pagamento</h5>
            {pago ? (
              <span className="situacao sit-pago">pago</span>
            ) : l.aPagarEm ? (
              <span className="situacao sit-nota">a pagar {fmtData(l.aPagarEm).slice(0, 5)}</span>
            ) : null}
          </header>
          {!pago && l.aPagarEm && (
            <p className="aviso-etapa">
              Programado: <strong>{real(l.valorAPagar ?? l.liquidoPago)}</strong> em <strong>{fmtData(l.aPagarEm)}</strong>. Na data, comprove quanto foi pago.
            </p>
          )}
          <div className="campos-etapa">
            <label>{pago ? 'Valor pago' : 'Valor'}<input className="numero" inputMode="decimal" value={valor} onChange={(ev) => setValor(ev.target.value)} /></label>
            <label>{pago ? 'Pago em' : 'Data'}<input type="date" value={pagoEm} onChange={(ev) => setPagoEm(ev.target.value)} /></label>
          </div>
          <div className="acoes-etapa">
            <button
              className={pago ? '' : 'primario'}
              disabled={numero(valor) == null}
              onClick={fazer(() => atualizarPagamento(l.id, { status: 'pago', valorPago: numero(valor), pagoEm }), 'Pagamento registrado.')}
            >
              {pago ? 'Atualizar pagamento' : 'Comprovar pagamento'}
            </button>
            {!pago && (
              <button
                disabled={numero(valor) == null}
                onClick={fazer(() => atualizarPagamento(l.id, { aPagarEm: pagoEm, valorAPagar: numero(valor) }), `A pagar em ${fmtData(pagoEm)}.`)}
              >
                {l.aPagarEm ? 'Reprogramar' : 'Programar'}
              </button>
            )}
            {pago && l.origem === 'app' && <button className="link" onClick={fazer(naoFoiPago, 'Voltou para "a pagar".')}>não foi pago</button>}
          </div>
          {pago && Math.abs((l.valorPago ?? l.liquidoPago) - l.liquidoPago) >= 0.01 && (
            <p className="mudo"><small>Pago {real(l.valorPago ?? 0)} de {real(l.liquidoPago)}: a diferença entra no próximo extrato.</small></p>
          )}
        </section>
      </div>
      <footer className="rodape-etapas">
        {msg ? <span className="mudo">{msg}</span> : <span />}
        {!pago && (
          <button className="link perigo" onClick={() => { if (confirm('Desfazer este lançamento? O extrato volta a "a informar".')) void excluirPagamento(l.id, l.notaArquivo); }}>
            desfazer lançamento
          </button>
        )}
      </footer>
    </div>
  );
}

/**
 * Dados bancários a partir de uma planilha com Placa, Nome da nota, CNPJ, Nome da conta, Banco, Agencia e Conta (ex.: "Colheita -
 * peso liquido por caminhao mes 1126.xlsx"): cada motorista que dirigiu o caminhão recebe os dados da conta do caminhão,
 * se ainda não tiver os seus.
 */
function ImportarBancos({ dados }: { dados: DadosCustos }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  async function ler(f: File) {
    setMsg('');
    try {
      const porPlaca = await lerArquivoPagamento(f);
      const pares: { motorista: string; placa: string }[] = [];
      for (const c of dados.cargas) {
        const placa = normalizarPlaca(c.placa);
        const motorista = c.motorista || dados.veiculos.find((v) => normalizarPlaca(v.placa) === placa)?.motorista || '';
        if (motorista && porPlaca.has(placa) && !pares.some((x) => chaveMotorista(x.motorista) === chaveMotorista(motorista))) pares.push({ motorista, placa });
      }
      const novos = pares.filter(({ motorista, placa }) => {
        const b = porPlaca.get(placa)!;
        return !bancoDe(dados, motorista).cadastrado && [b.nomeNota, b.cnpj, b.nomeConta, b.banco, b.agencia, b.conta].some(Boolean);
      });
      if (!novos.length) {
        setMsg('Nenhum motorista sem dados bancários com dados na planilha.');
        return;
      }
      if (!confirm(`Gravar os dados bancários da planilha para ${novos.length} motorista(s) (${novos.map((n) => n.motorista).join(', ')})? Quem já tem dados cadastrados não muda.`)) return;
      for (const { motorista, placa } of novos) {
        const b = porPlaca.get(placa)!;
        await salvarBancarios(motorista, { nomeNota: b.nomeNota, cnpj: b.cnpj, nomeConta: b.nomeConta, banco: b.banco, agencia: b.agencia, conta: b.conta, pix: '' });
      }
      setMsg(`Dados bancários de ${novos.length} motorista(s) gravados. Confira cada um no extrato (caminhão com substituto: a conta é a do caminhão).`);
    } catch (e) {
      setMsg(`Não foi possível ler: ${(e as Error).message}`);
    } finally {
      if (arquivo.current) arquivo.current.value = '';
    }
  }
  return (
    <div className="importar">
      <h3>Importar dados bancários (planilha)</h3>
      <p className="dica">
        Planilha com as colunas Placa, Nome da nota, CNPJ, Nome da conta, Banco, Agencia e Conta (ex.: <em>Colheita - peso liquido por caminhao mes 1126.xlsx</em>). Cada
        motorista que dirigiu o caminhão recebe os dados da conta do caminhão, se ainda não tiver os seus; depois dá para editar no extrato.
      </p>
      <button onClick={() => arquivo.current?.click()}>Escolher planilha</button>
      <input ref={arquivo} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && ler(e.target.files[0])} />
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

  // período mais recente primeiro; dentro do período, pelo nº do caminhão
  const lista = [...dados.pagamentos]
    .sort((a, b) => b.periodo.de.localeCompare(a.periodo.de) || numeroCaminhao(dados, [a.placa]) - numeroCaminhao(dados, [b.placa]) || a.motorista.localeCompare(b.motorista))
    .map((p) => ({ p, x: estaPago(p) ? diferencaDoPagamento(dados, p, dados.pagamentos) : null }));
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
                    <td><strong>{p.motorista}</strong> <span className="mudo"><small>{textoCaminhoes(dados, [p.placa])}{p.origem === 'planilha' ? ' · planilha' : ''}</small></span></td>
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
                          <button className="link perigo" onClick={() => { if (confirm(`Excluir o pagamento importado de ${p.motorista}?`)) void excluirPagamento(p.id, p.notaArquivo); }}>excluir</button>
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

      <ImportarBancos dados={dados} />

      <div className="importar">
        <h3>Importar pagamentos já feitos (planilha)</h3>
        <p className="dica">
          Planilha de pagamento com a parte "valor que realmente foi pago" (Placa, Motorista, Período, Total (t), valor, DIESEL). Cada motorista vira um pagamento já pago; num
          caminhão com substitutos, o diesel fica no titular.
        </p>
        <div className="campos-periodo">
          <label>Cargas de<input type="date" value={periodo.de} min={INICIO_COLHEITA} max={periodo.ate} onChange={(e) => e.target.value && setPeriodo({ ...periodo, de: maior(e.target.value, INICIO_COLHEITA) })} /></label>
          <label>até<input type="date" value={periodo.ate} min={periodo.de} onChange={(e) => e.target.value && setPeriodo({ ...periodo, ate: maior(e.target.value, periodo.de) })} /></label>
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

/** Saldo da conta: positivo = a pagar ao motorista; negativo = ele recebeu a mais. */
function TextoSaldo({ v }: { v: number }) {
  if (Math.abs(v) < 0.005) return <span className="mudo">zerado</span>;
  return v > 0 ? <span>{real(v)} <small className="mudo">a pagar</small></span> : <span className="desconto">− {real(-v)} <small>recebeu a mais</small></span>;
}

/**
 * Conta corrente de cada caminhão, como extrato de banco: o frete de cada dia entra como crédito do motorista,
 * diesel, descontos e pagamentos saem como débito, e o saldo vai correndo. Nota informada e pagamento
 * programado aparecem para consulta, sem mexer no saldo.
 */
export function ContaCorrente({ dados }: { dados: DadosCustos }) {
  // vazio = tudo, inclusive o que está programado para depois de hoje
  const [ateEscolhido, setAte] = useState('');
  const ate = ateEscolhido || '9999-12-31';
  const [aberto, setAberto] = useState<string | null>(null);
  const contas = useMemo(() => {
    const titulares = motoristasDoPeriodo(dados, { de: INICIO_COLHEITA, ate }, dados.pagamentos);
    return titulares
      .map((m) => {
        const linhas = contaCorrente(dados, m, dados.pagamentos, ate);
        const placas = [...new Set(dados.cargas.filter((x) => chaveMotorista(responsavelDaCarga(dados, x)) === chaveMotorista(m)).map((x) => x.placa ?? ''))].filter(Boolean);
        const soma = (k: 'credito' | 'debito') => linhas.reduce((s, l) => s + l[k], 0);
        const programado = linhas.filter((l) => l.tipo === 'programado').pop();
        return { m, placas, linhas, creditos: soma('credito'), debitos: soma('debito'), saldo: linhas.length ? linhas[linhas.length - 1].saldo : 0, programado };
      })
      .filter((x) => x.linhas.length)
      .sort((a, b) => numeroCaminhao(dados, a.placas) - numeroCaminhao(dados, b.placas) || a.m.localeCompare(b.m));
  }, [dados, ate]);
  const total = contas.reduce((s, x) => s + x.saldo, 0);
  return (
    <section className="cartao">
      <div className="cabecalho"><h2>Conta corrente por caminhão</h2></div>
      <div className="campos-periodo">
        <label>Até<input type="date" value={ateEscolhido} min={INICIO_COLHEITA} onChange={(e) => setAte(e.target.value ? maior(e.target.value, INICIO_COLHEITA) : '')} /></label>
        {ateEscolhido && <button className="link" onClick={() => setAte('')}>ver tudo</button>}
        <span className="dica">Desde o início da colheita ({fmtData(INICIO_COLHEITA)}){ateEscolhido ? ` até ` : ', com o que já está programado'}.</span>
      </div>
      <p className="dica">
        Como um extrato de banco: o frete das cargas (com a faixa certa de cada talhão) entra como <strong>crédito</strong> do motorista; diesel, descontos e pagamentos
        feitos saem como <strong>débito</strong>. Saldo positivo é o que falta pagar; negativo, o que ele recebeu a mais. Nota informada e pagamento programado aparecem em
        cinza, sem mexer no saldo, até o pagamento ser comprovado.
      </p>
      {!contas.length ? (
        <p className="vazio">Nenhuma carga até esta data.</p>
      ) : (
        <table className="tabela contas">
          <thead><tr><th>Motorista</th><th>Caminhão</th><th className="n">Créditos</th><th className="n">Débitos</th><th className="n">Saldo</th><th>Programado</th></tr></thead>
          <tbody>
            {contas.map((x) => (
              <Fragment key={x.m}>
                <tr className="clicavel" onClick={() => setAberto(aberto === x.m ? null : x.m)}>
                  <td><strong>{x.m}</strong></td>
                  <td className="caminhao">{textoCaminhoes(dados, x.placas) || '—'}</td>
                  <td className="n">{real(x.creditos)}</td>
                  <td className="n">{real(x.debitos)}</td>
                  <td className="n"><strong><TextoSaldo v={x.saldo} /></strong></td>
                  <td>{x.programado ? <span className="situacao sit-nota">{x.programado.descricao.replace(/ \(.*\)$/, '')}</span> : <span className="mudo">—</span>}</td>
                </tr>
                {aberto === x.m && (
                  <tr className="detalhe">
                    <td colSpan={6}>
                      <LivroConta linhas={x.linhas} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr><td>Todos</td><td></td><td className="n">{real(contas.reduce((s, x) => s + x.creditos, 0))}</td><td className="n">{real(contas.reduce((s, x) => s + x.debitos, 0))}</td><td className="n"><TextoSaldo v={total} /></td><td></td></tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

function LivroConta({ linhas }: { linhas: LinhaConta[] }) {
  return (
    <div className="livro-rolagem">
      <table className="tabela compacta livro">
        <thead><tr><th>Data</th><th>Lançamento</th><th className="n">Crédito</th><th className="n">Débito</th><th className="n">Saldo</th></tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className={`l-${l.tipo}${l.informativa ? ' informativa' : ''}`}>
              <td className="data">{fmtData(l.data).slice(0, 5)}</td>
              <td>
                {l.descricao}
                {l.detalhe && <div className="mudo"><small>{l.detalhe}</small></div>}
              </td>
              <td className="n acrescimo">{l.credito ? real(l.credito) : ''}</td>
              <td className="n desconto">{l.debito ? `− ${real(l.debito)}` : ''}</td>
              <td className="n">{l.informativa ? '' : <TextoSaldo v={l.saldo} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}