import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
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
  fechamentoDaConta,
  lancamentoDaConta,
  montarExtrato,
  motoristasDoPeriodo,
  responsavelDoPagamento,
  responsavelDaCarga,
  contaCorrente,
  cargasPorFechamento,
  cargasDoMotorista,
  type CargaExtrato,
  inteirarNotas,
  valorEmAberto,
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
  salvarLancamentoConta,
  excluirLancamentoConta,
  salvarBancarios,
  useDadosCustos,
  type DadosBancariosMotorista,
  type DadosCustos,
} from './dados';
import { compartilharOuBaixar, gerarImagemConta, gerarImagemExtrato, mensagemFechamento } from './imagemExtrato';
import { baixarExtratosPdf, baixarFechamentoPdf } from './pdfExtrato';
import { Maquinas } from './Maquinas';
import { CentroCusto } from './CentroCusto';
import { somarDias } from '../../src/custoMaquinas';

const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Nº do caminhão (relação de veículos) das placas; sem número vai para o fim da lista. */
function numeroCaminhao(dados: DadosCustos, placas: string[]): number {
  const ns = placas.map((p) => dados.veiculos.find((v) => normalizarPlaca(v.placa) === normalizarPlaca(p))?.numero).filter((n): n is number => n != null);
  return ns.length ? Math.min(...ns) : Number.MAX_SAFE_INTEGER;
}
/** Ordem das listas de motoristas: a mesma em todas as páginas e guardada no aparelho. */
type Ordem = 'caminhao' | 'nome';
const CHAVE_ORDEM = 'custos.ordemMotoristas';
const ouvintesOrdem = new Set<() => void>();
function lerOrdem(): Ordem {
  try {
    return localStorage.getItem(CHAVE_ORDEM) === 'nome' ? 'nome' : 'caminhao';
  } catch {
    return 'caminhao';
  }
}
function gravarOrdem(o: Ordem) {
  try {
    localStorage.setItem(CHAVE_ORDEM, o);
  } catch { /* sem armazenamento: vale só nesta sessão */ }
  ouvintesOrdem.forEach((f) => f());
}
function useOrdem(): Ordem {
  return useSyncExternalStore((f) => { ouvintesOrdem.add(f); return () => ouvintesOrdem.delete(f); }, lerOrdem, () => 'caminhao' as Ordem);
}
function SeletorOrdem() {
  const ordem = useOrdem();
  return (
    <label className="seletor-ordem">
      Ordenar por
      <select value={ordem} onChange={(e) => gravarOrdem(e.target.value as Ordem)}>
        <option value="caminhao">nº do caminhão</option>
        <option value="nome">nome do motorista</option>
      </select>
    </label>
  );
}
/** Compara dois motoristas pela ordem escolhida (o outro critério desempata). */
function compararMotoristas(dados: DadosCustos, ordem: Ordem, a: { nome: string; placas: string[] }, b: { nome: string; placas: string[] }): number {
  const porNome = a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' });
  const porCaminhao = numeroCaminhao(dados, a.placas) - numeroCaminhao(dados, b.placas);
  return ordem === 'nome' ? porNome || porCaminhao : porCaminhao || porNome;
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

/** Descontos e acréscimos lançados na conta corrente do caminhão (diesel, adiantamento…) com data dentro do período. */
function lancadosNaConta(dados: DadosCustos, motorista: string, p: Periodo): AjusteManual[] {
  return dados.lancamentosConta
    .filter((l) => chaveMotorista(l.motorista) === chaveMotorista(motorista) && l.data >= p.de && l.data <= p.ate && l.valor > 0)
    .map((l) => ({ tipo: l.tipo, valor: l.valor, obs: l.obs }));
}

/** Descontos e acréscimos do extrato: diesel, acertos de pagamentos anteriores e a diferença do valor da nota (positivo = acréscimo). */
const ajustesDo = (e: Extrato) => Math.round((-e.diesel + totalAjustes(e.ajustes) - e.totalAcertos + (e.ajusteNota ?? 0)) * 100) / 100;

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
        <p className="mudo">Fretes dos caminhões (extratos, notas fiscais e pagamentos) e máquinas da colheita. Entre com a conta do Silagem MS.</p>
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
  const [aba, setAba] = useState<'extratos' | 'conta' | 'operacoes' | 'pagamentos' | 'maquinas' | 'capim'>('conta');
  // caminhão aberto: o mesmo na conta corrente e nas operações
  const [caminhao, setCaminhao] = useState<string | null>(null);
  return (
    <>
      <header className="topo">
        <strong>Custos da colheita</strong>
        <nav>
          {/* no celular as abas vão para o rodapé, com o nome curto */}
          <button className={aba === 'conta' ? 'ativa' : ''} onClick={() => setAba('conta')}><span className="icone" aria-hidden>≡</span><span>Conta<span className="longo"> corrente</span></span></button>
          <button className={aba === 'operacoes' ? 'ativa' : ''} onClick={() => setAba('operacoes')}><span className="icone" aria-hidden>✎</span><span>Operações</span></button>
          <button className={aba === 'extratos' ? 'ativa' : ''} onClick={() => setAba('extratos')}><span className="icone" aria-hidden>☰</span><span>Extratos<span className="longo"> (consulta)</span></span></button>
          <button className={aba === 'pagamentos' ? 'ativa' : ''} onClick={() => setAba('pagamentos')}><span className="icone" aria-hidden>$</span><span><span className="longo">Notas e p</span><span className="curto">P</span>agamentos</span></button>
          <button className={aba === 'maquinas' ? 'ativa' : ''} onClick={() => setAba('maquinas')}><span className="icone" aria-hidden>⚙</span><span>Máquinas</span></button>
          <button className={aba === 'capim' ? 'ativa' : ''} onClick={() => setAba('capim')}><span className="icone" aria-hidden>◐</span><span><span className="longo">Centro de custo</span><span className="curto">Capim</span></span></button>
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
        ) : aba === 'capim' ? (
          <CentroCusto dados={dados} />
        ) : aba === 'maquinas' ? (
          <Maquinas dados={dados} usuario={usuario.email ?? ''} />
        ) : aba === 'extratos' ? (
          <Extratos dados={dados} />
        ) : aba === 'operacoes' ? (
          <>
            <FechamentoGeral dados={dados} usuario={usuario.email ?? ''} />
            <ContaCorrente dados={dados} usuario={usuario.email ?? ''} modo="operacoes" aberto={caminhao} setAberto={setCaminhao} />
          </>
        ) : aba === 'conta' ? (
          <ContaCorrente dados={dados} usuario={usuario.email ?? ''} modo={aba === 'conta' ? 'acompanhamento' : 'operacoes'} aberto={caminhao} setAberto={setCaminhao} />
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

/**
 * Quem emite a nota do lançamento: o gravado nela; senão o da nota mais recente do mesmo caminhão; senão o nome e o
 * CNPJ do cadastro antigo do titular (planilha de novembro). de: de onde veio a sugestão.
 */
function emitenteDe(dados: DadosCustos, l: PagamentoFrete): { emitente: string; cnpj: string; de: string } {
  if (l.notaFiscal?.emitente) return { emitente: l.notaFiscal.emitente, cnpj: l.notaFiscal.cnpj ?? '', de: '' };
  const titular = chaveMotorista(responsavelDoPagamento(dados, l));
  const anterior = dados.pagamentos
    .filter((p) => p.id !== l.id && p.notaFiscal?.emitente && chaveMotorista(responsavelDoPagamento(dados, p)) === titular)
    .sort((a, b) => b.periodo.ate.localeCompare(a.periodo.ate))[0];
  if (anterior) return { emitente: anterior.notaFiscal!.emitente!, cnpj: anterior.notaFiscal!.cnpj ?? '', de: `o da nota ${anterior.notaFiscal!.numero} (cargas até ${fmtData(anterior.periodo.ate)})` };
  const cad = dados.bancarios[titular];
  if (cad?.nomeNota) return { emitente: cad.nomeNota, cnpj: cad.cnpj ?? '', de: 'o do cadastro antigo do caminhão' };
  return { emitente: '', cnpj: '', de: '' };
}

/** Dados bancários do titular do caminhão: os cadastrados; e, como sugestão, os do caminhão dele (planilha de novembro). */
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

/**
 * Cargas do caminhão desde o início da colheita até o fim do período do extrato, cada uma com o fechamento que a
 * contempla ("F1 · já paga"); as de antes do período só aparecem para conferência (não entram no valor).
 */
function cargasDesdeInicio(dados: DadosCustos, e: Extrato): { c: CargaExtrato; marca: string; anterior: boolean }[] {
  const chave = chaveMotorista(e.motorista);
  const nums = numerosDosFechamentos(dados, e.motorista);
  const fechs = dados.pagamentos.filter((p) => chaveMotorista(responsavelDoPagamento(dados, p)) === chave);
  const antes = e.periodo.de > INICIO_COLHEITA ? cargasDoMotorista(dados, e.motorista, { de: INICIO_COLHEITA, ate: somarDias(e.periodo.de, -1) }, TAXAS_PADRAO) : [];
  const marca = (c: CargaExtrato, doPeriodo = false) => {
    const dia = c.saidaEm.slice(0, 10);
    const p = fechs.find((x) => dia >= x.periodo.de && dia <= x.periodo.ate);
    if (!p) return doPeriodo ? 'neste extrato' : 'sem fechamento';
    return `F${nums.get(p.id) ?? '?'} · ${estaPago(p) ? 'já paga' : situacaoCurta(p).texto}`;
  };
  return [
    ...antes.map((c) => ({ c: { ...c, placa: textoCaminhoes(dados, [c.placa]) }, marca: marca(c), anterior: true })),
    ...e.cargas.map((c) => ({ c: { ...c, placa: textoCaminhoes(dados, [c.placa]) }, marca: marca(c, true), anterior: false })),
  ];
}

/**
 * Extratos por caminhão num período: só consulta (frete por talhão, o que foi lançado e pago). O fechamento,
 * a nota e o pagamento são feitos na conta corrente.
 */
export function Extratos({ dados: todos }: { dados: DadosCustos }) {
  // os fechamentos da conta corrente não entram aqui (o saldo da conta já leva qualquer diferença)
  const dados = useMemo(() => ({ ...todos, pagamentos: todos.pagamentos.filter((p) => !p.contaCorrente) }), [todos]);
  const { periodo, campos } = usePeriodo(dados);
  const [aberto, setAberto] = useState<string | null>(null);
  const [gerando, setGerando] = useState(false);
  const ordem = useOrdem();
  const extratos = useMemo(
    () =>
      motoristasDoPeriodo(dados, periodo, dados.pagamentos)
        .map((m) => extratoComLancamento(dados, m, periodo, lancadosNaConta(dados, m, periodo)))
        .sort((a, b) => compararMotoristas(dados, ordem, { nome: a.motorista, placas: a.placas }, { nome: b.motorista, placas: b.placas })),
    [dados, periodo, ordem],
  );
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
        extratos.map((e) => ({
          e: comNumeroCaminhao(dados, e),
          banco: bancoDe(dados, e.motorista).banco,
          fechamentos: fechamentosDe(dados, e),
          cargasDesdeInicio: cargasDesdeInicio(todos, e),
        })),
        `Extratos de frete ${periodo.de} a ${periodo.ate}.pdf`,
      );
    } finally {
      setGerando(false);
    }
  }

  return (
    <section className="cartao">
      <div className="cabecalho">
        <h2>Extratos por caminhão <small className="mudo">(consulta)</small></h2>
        <div className="botoes-relatorio">
          <SeletorOrdem />
          {extratos.length > 0 && <button onClick={pdfDeTodos} disabled={gerando}>{gerando ? 'Gerando…' : 'PDF de todos'}</button>}
        </div>
      </div>
      {campos}
      <p className="dica longa">
        Frete por tonelada pelo trecho do talhão até as trincheiras: até 10 km {real(TAXAS_PADRAO.ate10km)}; mais de 10 km {real(TAXAS_PADRAO.acima10km)}. Só consulta do
        período: o fechamento, a nota fiscal e o pagamento são feitos na aba <strong>Conta corrente</strong>.
      </p>
      {!extratos.length ? (
        <p className="vazio">Nenhuma carga neste período.</p>
      ) : (
        <table className="tabela extratos">
          <thead>
            <tr><th>Motorista</th><th>Caminhão</th><th className="n">Toneladas</th><th className="n">Frete</th><th className="n">Descontos / acréscimos</th><th className="n">A pagar</th><th>Situação</th><th></th></tr>
          </thead>
          <tbody>
            {extratos.map((e) => (
              <ExtratoLinha key={e.motorista} dados={dados} e={e} aberto={aberto === e.motorista} alternar={() => setAberto(aberto === e.motorista ? null : e.motorista)} />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Todos</td><td></td><td className="n">{fmt(totais.t, 1)}</td><td className="n">{real(totais.frete)}</td>
              <td className="n">{totais.acertos < -0.005 ? `− ${real(-totais.acertos)}` : totais.acertos > 0.005 ? `+ ${real(totais.acertos)}` : '—'}</td>
              <td className="n">{real(totais.pagar)}{totais.pago > 0 && <div className="mudo"><small>já pago {real(totais.pago)}</small></div>}</td><td></td><td></td>
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

function ExtratoLinha({ dados, e, aberto, alternar }: { dados: DadosCustos; e: Extrato; aberto: boolean; alternar: () => void }) {
  const lancs = lancamentosDe(dados, e.motorista, e.periodo, e);
  const lanc = lancamentoDe(dados, e.motorista, e.periodo, e);
  // período já pago (ex.: primeiro fechamento, pela planilha, um pagamento por motorista do caminhão): o que foi pago e a diferença para o cálculo certo
  const fechs = fechamentosDe(dados, e);
  const pagoTotal = fechs.reduce((s, x) => s + (x.pagamento.valorPago ?? x.pagamento.liquidoPago), 0);
  const difTotal = fechs.reduce((s, x) => s + x.diferenca, 0);
  const ultimoPago = fechs.map((x) => x.pagamento.pagoEm).sort().pop();
  const sit = lanc || !lancs.length ? textoSituacao(lanc) : { texto: `pago ${real(pagoTotal)}${ultimoPago ? ` em ${fmtData(ultimoPago).slice(0, 5)}` : ''}`, classe: 'sit-pago' };
  const [gerando, setGerando] = useState(false);
  async function imagem() {
    setGerando(true);
    try {
      await compartilharOuBaixar(await imagensDe(dados, [e]), `Extrato de frete ${e.motorista}`);
    } finally {
      setGerando(false);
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
            <strong>{real(valorDaNota(e))}</strong>
          )}
        </td>
        <td><span className={`situacao ${sit.classe}`}>{sit.texto}</span></td>
        <td className="acoes-linha">
          <button className="link" disabled={gerando} onClick={(ev) => { ev.stopPropagation(); void imagem(); }}>{gerando ? 'gerando…' : 'imagem'}</button>
        </td>
      </tr>
      {aberto && (
        <tr className="detalhe">
          <td colSpan={8}>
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
                  {e.ajustes.map((a, i) => (
                    <div key={i} className={a.tipo === 'desconto' ? 'desconto' : 'acrescimo'}>
                      <span>{a.tipo === 'desconto' ? '(−) Desconto' : '(+) Acréscimo'}{a.obs ? `: ${a.obs}` : ''}</span>
                      <strong>{a.tipo === 'desconto' ? `− ${real(a.valor)}` : `+ ${real(a.valor)}`}</strong>
                    </div>
                  ))}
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
                    </>
                  ) : (
                    <div className="total"><span>Valor a pagar (calculado)</span><strong>{real(e.aPagar)}</strong></div>
                  )}
                </div>
                )}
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
                <button onClick={imagem} disabled={gerando}>{gerando ? 'Gerando…' : 'Imagem do extrato'}</button>
                <span className="mudo">Fechamento, nota e pagamento: aba Conta corrente.</span>
              </div>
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
      <div className="cabecalho"><h4>Dados bancários do titular</h4>{!editando && <button type="button" className="link" onClick={() => setEditando(true)}>editar</button>}</div>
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
function AcoesLancamento({ l, dados }: { l: PagamentoFrete; dados: DadosCustos }) {
  const [nf, setNf] = useState(l.notaFiscal?.numero ?? '');
  // quem emite a nota pode mudar de um fechamento para outro: sugere o da nota anterior do caminhão
  const sugerido = emitenteDe(dados, l);
  const [emitente, setEmitente] = useState(sugerido.emitente);
  const [cnpj, setCnpj] = useState(sugerido.cnpj);
  const [dataNf, setDataNf] = useState(l.notaFiscal?.data ?? hoje());
  const [valor, setValor] = useState((l.valorPago ?? l.valorAPagar ?? l.liquidoPago).toFixed(2).replace('.', ','));
  const [valorNota, setValorNota] = useState(l.liquidoPago.toFixed(2).replace('.', ','));
  const [pagoEm, setPagoEm] = useState(l.pagoEm || l.aPagarEm || hoje());
  const [msg, setMsg] = useState('');
  const [editando, setEditando] = useState(false);
  const [dataInf, setDataInf] = useState(l.informadoEm || hoje());
  const [valorInf, setValorInf] = useState(l.liquidoPago.toFixed(2).replace('.', ','));
  const [ate, setAte] = useState(l.periodo.ate);
  const fazer = (f: () => Promise<void>, ok: string) => () => {
    f().then(() => setMsg(ok)).catch((err) => setMsg(`Não foi possível: ${(err as Error).message}`));
  };
  const pago = estaPago(l);
  const informado = !!l.informadoEm || l.origem === 'planilha';
  const temNota = !!l.notaFiscal?.numero;
  const editavel = l.origem === 'app';
  const abrirEdicao = () => {
    setDataInf(l.informadoEm || hoje());
    setValorInf(l.liquidoPago.toFixed(2).replace('.', ','));
    setAte(l.periodo.ate);
    setEditando(true);
  };
  /** Corrige o lançamento: data em que foi informado, valor informado e (fechamento da conta) até quando vai. */
  const salvarEdicao = async () => {
    const novo = numero(valorInf);
    if (novo == null) throw new Error('valor informado inválido');
    const v = Math.round(novo * 100) / 100;
    const mudouValor = Math.abs(v - l.liquidoPago) >= 0.01;
    const valores = !mudouValor ? {} : l.contaCorrente ? { liquidoPago: v, fretePago: v } : corrigirValorInformado(l, v);
    const seguePrograma = l.valorAPagar != null && Math.abs(l.valorAPagar - l.liquidoPago) < 0.01;
    const aPagar = mudouValor && seguePrograma ? { valorAPagar: v } : {};
    const periodo = l.contaCorrente && ate && ate !== l.periodo.ate ? { periodo: { ...l.periodo, ate } } : {};
    await atualizarPagamento(l.id, { informadoEm: dataInf, ...valores, ...aPagar, ...periodo });
    if (mudouValor) {
      const txt = v.toFixed(2).replace('.', ',');
      if (!temNota) setValorNota(txt);
      if (!pago && seguePrograma) setValor(txt);
    }
    setEditando(false);
  };
  const naoFoiPago = () =>
    atualizarPagamento(l.id, { status: temNota ? 'nota' : 'informado', valorPago: null, pagoEm: '', aPagarEm: l.pagoEm || l.aPagarEm || '', valorAPagar: l.valorPago ?? l.valorAPagar ?? null });
  return (
    <div className="fluxo-pagamento">
      <div className="etapas">
        {/* 1. informado ao motorista */}
        <section className={`etapa ${informado ? 'feita' : ''}`}>
          <header>
            <span className="num">1</span><h5>Informado ao motorista</h5>
            {editavel && !editando && <button className="link" onClick={abrirEdicao}>editar</button>}
          </header>
          {l.origem === 'planilha' ? (
            <p className="mudo">Importado da planilha do pagamento.</p>
          ) : editando ? (
            <>
              <div className="campos-etapa">
                <label>Informado em<input type="date" value={dataInf} onChange={(ev) => setDataInf(ev.target.value)} /></label>
                <label>Valor informado<input className="numero" inputMode="decimal" value={valorInf} onChange={(ev) => setValorInf(ev.target.value)} /></label>
                {l.contaCorrente && <label>Fechamento até<input type="date" value={ate} min={l.periodo.de} onChange={(ev) => setAte(ev.target.value)} /></label>}
              </div>
              <div className="acoes-etapa">
                <button className="primario" disabled={numero(valorInf) == null || !dataInf} onClick={fazer(salvarEdicao, 'Lançamento corrigido.')}>Salvar</button>
                <button onClick={() => setEditando(false)}>Cancelar</button>
              </div>
            </>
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
          {temNota && l.notaFiscal!.emitente && (
            <p className="mudo emitente-nota"><small>Emitida por <strong>{l.notaFiscal!.emitente}</strong>{l.notaFiscal!.cnpj ? ` · ${l.notaFiscal!.cnpj}` : ''}</small></p>
          )}
          {!temNota && sugerido.de && <p className="mudo emitente-nota"><small>Emitente sugerido: {sugerido.de}. Confira com a nota recebida.</small></p>}
          <div className="campos-etapa">
            <label>Nº da nota<input value={nf} onChange={(ev) => setNf(ev.target.value)} placeholder="ex.: 1234" /></label>
            <label className="largo">Emitente (nome na nota)<input value={emitente} onChange={(ev) => setEmitente(ev.target.value)} autoComplete="off" /></label>
            <label>CNPJ / CPF<input value={cnpj} onChange={(ev) => setCnpj(ev.target.value)} autoComplete="off" /></label>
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
                await atualizarPagamento(l.id, { notaFiscal: { numero: nf.trim(), data: dataNf, emitente: emitente.trim(), cnpj: cnpj.trim() }, ...valores, ...aPagar, ...(pago ? {} : { status: 'nota' as const }) });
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

  // por nº do caminhão: período mais recente primeiro e, dentro dele, pelo nº; por nome: o motorista e, dele, o mais recente primeiro
  const ordem = useOrdem();
  const lista = [...dados.pagamentos]
    .sort((a, b) => {
      const mot = compararMotoristas(dados, ordem, { nome: a.motorista, placas: [a.placa] }, { nome: b.motorista, placas: [b.placa] });
      const per = b.periodo.de.localeCompare(a.periodo.de);
      return ordem === 'nome' ? mot || per : per || mot;
    })
    .map((p) => ({ p, x: estaPago(p) ? diferencaDoPagamento(dados, p, dados.pagamentos) : null }));
  const aguardando = lista.filter(({ p }) => !estaPago(p)).length;
  return (
    <section className="cartao">
      <div className="cabecalho"><h2>Notas e pagamentos</h2><SeletorOrdem /></div>
      <p className="dica longa">
        Cada extrato informado aguarda a nota fiscal do motorista e depois o pagamento. Depois de pago, a diferença é recalculada com os dados de hoje (faixa certa de cada
        talhão e cargas corrigidas): o que foi pago a mais é descontado no próximo extrato, com o motivo.
        {aguardando > 0 && <strong> {aguardando} aguardando nota ou pagamento.</strong>}
      </p>
      {!lista.length ? (
        <p className="vazio">Nenhum lançamento ainda.</p>
      ) : (
        <table className="tabela pagamentos">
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
                        <AcoesLancamento l={p} dados={dados} />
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
 * diesel, descontos e pagamentos saem como débito, e o saldo vai correndo. É aqui que se faz o fechamento:
 * o valor da nota é o saldo até a data, menos as notas já emitidas e ainda não pagas.
 */
export function ContaCorrente({ dados, usuario, modo, aberto, setAberto }: {
  dados: DadosCustos;
  usuario: string;
  /** acompanhamento: extrato corrido e cargas por fechamento; operações: lançar, fechar, nota e pagamento. */
  modo: 'acompanhamento' | 'operacoes';
  aberto: string | null;
  setAberto: (m: string | null) => void;
}) {
  // vazio = tudo, inclusive o que está programado para depois de hoje
  const [ateEscolhido, setAte] = useState('');
  const operacoes = modo === 'operacoes';
  const ate = (!operacoes && ateEscolhido) || '9999-12-31';
  const ordem = useOrdem();
  const contas = useMemo(() => {
    const titulares = motoristasDoPeriodo(dados, { de: INICIO_COLHEITA, ate }, dados.pagamentos);
    for (const l of dados.lancamentosConta) if (!titulares.some((t) => chaveMotorista(t) === chaveMotorista(l.motorista))) titulares.push(l.motorista);
    return titulares
      .map((m) => {
        const linhas = contaCorrente(dados, m, dados.pagamentos, ate, TAXAS_PADRAO, dados.lancamentosConta);
        const placas = [...new Set(dados.cargas.filter((x) => chaveMotorista(responsavelDaCarga(dados, x)) === chaveMotorista(m)).map((x) => x.placa ?? ''))].filter(Boolean);
        const contabeis = linhas.filter((l) => !l.informativa);
        const soma = (k: 'credito' | 'debito') => contabeis.reduce((s, l) => s + l[k], 0);
        const abertos = dados.pagamentos.filter((p) => !estaPago(p) && chaveMotorista(responsavelDoPagamento(dados, p)) === chaveMotorista(m));
        return { m, placas, linhas, creditos: soma('credito'), debitos: soma('debito'), saldo: contabeis.length ? contabeis[contabeis.length - 1].saldo : 0, abertos };
      })
      .filter((x) => x.linhas.length)
      .sort((a, b) => compararMotoristas(dados, ordem, { nome: a.m, placas: a.placas }, { nome: b.m, placas: b.placas }));
  }, [dados, ate, ordem]);
  const total = contas.reduce((s, x) => s + x.saldo, 0);
  return (
    <section className="cartao">
      <div className="cabecalho"><h2>{operacoes ? 'Operações por caminhão' : 'Conta corrente por caminhão'}</h2><SeletorOrdem /></div>
      {operacoes ? (
        <p className="dica longa">
          Abra o caminhão para lançar <strong>descontos e acréscimos</strong>, acompanhar as <strong>notas em aberto</strong> (nota fiscal e pagamento), fazer o
          <strong> novo fechamento</strong> e conferir os <strong>dados bancários</strong> do titular. O extrato e as cargas ficam na aba Conta corrente.
        </p>
      ) : null}
      {!operacoes && <div className="campos-periodo">
        <label>Até<input type="date" value={ateEscolhido} min={INICIO_COLHEITA} onChange={(e) => setAte(e.target.value ? maior(e.target.value, INICIO_COLHEITA) : '')} /></label>
        {ateEscolhido && <button className="link" onClick={() => setAte('')}>ver tudo</button>}
        <span className="dica">Desde o início da colheita ({fmtData(INICIO_COLHEITA)}){ateEscolhido ? ` até ${fmtData(ateEscolhido)}` : ', com o que já está programado'}.</span>
      </div>}
      {!operacoes && <p className="dica longa">
        Como um extrato de banco: o frete das cargas (com a faixa certa de cada talhão) entra como <strong>crédito</strong>; diesel, descontos e pagamentos feitos saem como
        <strong> débito</strong>. Saldo positivo é o que falta pagar; negativo, o que o motorista recebeu a mais. Abra o caminhão para ver o extrato corrido e quais
        cargas cada fechamento contempla; os lançamentos e o fechamento ficam na aba <strong>Operações</strong>.
      </p>}
      {!contas.length ? (
        <p className="vazio">Nenhuma carga até esta data.</p>
      ) : (
        <table className="tabela contas">
          <thead><tr><th>Motorista</th><th>Caminhão</th><th className="n">Créditos</th><th className="n">Débitos</th><th className="n">Saldo</th><th>Em aberto</th></tr></thead>
          <tbody>
            {contas.map((x) => (
              <Fragment key={x.m}>
                <tr className="clicavel" onClick={() => setAberto(aberto === x.m ? null : x.m)}>
                  <td><strong>{x.m}</strong></td>
                  <td className="caminhao">{textoCaminhoes(dados, x.placas) || '—'}</td>
                  <td className="n">{real(x.creditos)}</td>
                  <td className="n">{real(x.debitos)}</td>
                  <td className="n"><strong><TextoSaldo v={x.saldo} /></strong></td>
                  <td>
                    {x.abertos.length ? (
                      x.abertos.map((p) => <span key={p.id} className={`situacao ${textoSituacao(p).classe}`}>{textoSituacao(p).texto}</span>)
                    ) : (
                      <span className="mudo">—</span>
                    )}
                  </td>
                </tr>
                {aberto === x.m && (
                  <tr className="detalhe">
                    <td colSpan={6}>
                      <ContaDoCaminhao dados={dados} titular={x.m} placas={x.placas} linhas={x.linhas} abertos={x.abertos} usuario={usuario} modo={modo} />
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

/** Conta de um caminhão aberta: o extrato corrido, descontos à mão, notas em aberto e o novo fechamento. */
function ContaDoCaminhao({ dados, titular, placas, linhas, abertos, usuario, modo }: {
  dados: DadosCustos; titular: string; placas: string[]; linhas: LinhaConta[]; abertos: PagamentoFrete[]; usuario: string; modo: 'acompanhamento' | 'operacoes';
}) {
  const [novo, setNovo] = useState<{ tipo: 'desconto' | 'acrescimo'; data: string; obs: string; valor: string } | null>(null);
  const [msg, setMsg] = useState('');
  const marcas = useMemo(() => numerosDosFechamentos(dados, titular), [dados, titular]);
  const [destaque, setDestaque] = useState<string | null>(null);
  async function salvarNovo() {
    if (!novo) return;
    const v = numero(novo.valor);
    if (v == null || v <= 0) return;
    try {
      await salvarLancamentoConta({ motorista: titular, data: novo.data, tipo: novo.tipo, valor: v, obs: novo.obs.trim() }, usuario);
      setNovo(null);
      setMsg(`${novo.tipo === 'desconto' ? 'Desconto' : 'Acréscimo'} lançado.`);
    } catch (err) {
      setMsg(`Não foi possível lançar: ${(err as Error).message}`);
    }
  }
  async function excluir(id: string) {
    if (!confirm('Excluir este lançamento da conta?')) return;
    try {
      await excluirLancamentoConta(id);
    } catch (err) {
      setMsg(`Não foi possível excluir: ${(err as Error).message}`);
    }
  }
  if (modo === 'acompanhamento') {
    return (
      <div className="conta-caminhao">
        {destaque && (
          <p className="dica destaque-fixo">
            Destacado: {destaque === 'a-fechar' ? 'cargas ainda sem fechamento' : `fechamento F${marcas.get(destaque) ?? '?'}`}.{' '}
            <button className="link" onClick={() => setDestaque(null)}>tirar destaque</button>
          </p>
        )}
        <SecaoConta chave="extrato" num={1} titulo="Extrato corrido" resumo={resumoExtrato(linhas)}>
          <LivroConta linhas={linhas} pagamentos={dados.pagamentos} marcas={marcas} destaque={destaque} aoDestacar={setDestaque} />
        </SecaoConta>
        <SecaoConta chave="fechamentos" num={2} titulo="Fechamentos" resumo="cargas contempladas em cada um">
          <CargasPorFechamento dados={dados} titular={titular} marcas={marcas} destaque={destaque} aoDestacar={setDestaque} quais="fechados" />
        </SecaoConta>
        <SecaoConta chave="aberto" num={3} titulo="Saldos em aberto">
          <EmAberto dados={dados} titular={titular} linhas={linhas} abertos={abertos} marcas={marcas} destaque={destaque} aoDestacar={setDestaque} />
        </SecaoConta>
        <SecaoConta chave="banco" num={4} titulo="Dados bancários" resumo={bancoDe(dados, titular).cadastrado ? undefined : 'não cadastrados'}>
          <FormBanco key={titular} dados={dados} motorista={titular} />
        </SecaoConta>
      </div>
    );
  }
  const manuais = linhas.filter((l) => l.manualId);
  return (
    <div className="conta-caminhao">
      <h4 className="titulo-operacao">Descontos e acréscimos</h4>
      {manuais.length > 0 && (
        <table className="tabela compacta manuais">
          <thead><tr><th>Data</th><th>Lançamento</th><th className="n">Valor</th><th></th></tr></thead>
          <tbody>
            {manuais.map((l) => (
              <tr key={l.manualId}>
                <td className="data">{fmtData(l.data)}</td>
                <td>{l.descricao}</td>
                <td className={`n ${l.credito ? 'acrescimo' : 'desconto'}`}>{l.credito ? `+ ${real(l.credito)}` : `− ${real(l.debito)}`}</td>
                <td className="n"><button className="link perigo" title="Excluir este lançamento" onClick={() => excluir(l.manualId!)}>excluir</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {novo ? (
        <div className={`novo-lancamento ${novo.tipo}`}>
          <strong>{novo.tipo === 'desconto' ? '(−) Desconto' : '(+) Acréscimo'}</strong>
          <label>Data<input type="date" value={novo.data} onChange={(e) => setNovo({ ...novo, data: e.target.value })} /></label>
          <label className="obs">Observação<input value={novo.obs} placeholder={novo.tipo === 'desconto' ? 'ex.: diesel, adiantamento' : 'ex.: pedágio'} onChange={(e) => setNovo({ ...novo, obs: e.target.value })} /></label>
          <label>Valor<input className="numero" inputMode="decimal" placeholder="0,00" value={novo.valor} onChange={(e) => setNovo({ ...novo, valor: e.target.value })} /></label>
          <button className="primario" disabled={!(numero(novo.valor)! > 0) || !novo.data} onClick={salvarNovo}>Lançar</button>
          <button className="link" onClick={() => setNovo(null)}>cancelar</button>
        </div>
      ) : (
        <div className="acoes">
          <button onClick={() => setNovo({ tipo: 'desconto', data: hoje(), obs: '', valor: '' })}>+ Desconto</button>
          <button onClick={() => setNovo({ tipo: 'acrescimo', data: hoje(), obs: '', valor: '' })}>+ Acréscimo</button>
          {msg && <span className="mudo">{msg}</span>}
        </div>
      )}
      {abertos.length > 0 && <h4 className="titulo-operacao">Notas em aberto</h4>}
      {abertos.map((l) => (
        <div key={l.id} className="nota-aberta">
          <h4><MarcaFechamento p={l} n={marcas.get(l.id)} /> Nota em aberto · cargas de {fmtData(l.periodo.de).slice(0, 5)} a {fmtData(l.periodo.ate)} · {real(l.liquidoPago)}</h4>
          {(() => {
            const ex = linhas.find((x) => x.pagamentoId === l.id && x.explicacao?.length)?.explicacao;
            return ex ? <ExplicacaoErro linhas={ex} /> : null;
          })()}
          <AcoesLancamento l={l} dados={dados} />
        </div>
      ))}
      <h4 className="titulo-operacao">Fechamento e pagamento</h4>
      <div className="lado-a-lado">
        <NovoFechamento dados={dados} titular={titular} placas={placas} usuario={usuario} />
        <FormBanco key={titular} dados={dados} motorista={titular} />
      </div>
    </div>
  );
}

/** Titulares com conta (carga, lançamento ou desconto à mão) e as placas de cada um, na ordem escolhida. */
function titularesDasContas(dados: DadosCustos, ordem: Ordem): { m: string; placas: string[] }[] {
  const titulares = motoristasDoPeriodo(dados, { de: INICIO_COLHEITA, ate: '9999-12-31' }, dados.pagamentos);
  for (const l of dados.lancamentosConta) if (!titulares.some((t) => chaveMotorista(t) === chaveMotorista(l.motorista))) titulares.push(l.motorista);
  return titulares
    .map((m) => ({ m, placas: [...new Set(dados.cargas.filter((x) => chaveMotorista(responsavelDaCarga(dados, x)) === chaveMotorista(m)).map((x) => x.placa ?? ''))].filter(Boolean) }))
    .sort((a, b) => compararMotoristas(dados, ordem, { nome: a.m, placas: a.placas }, { nome: b.m, placas: b.placas }));
}

/**
 * Fechamento do período para todos os caminhões de uma vez (como o relatório de pagamento da colheita): até a data
 * escolhida, o valor da nota de cada caminhão; imagem para cada motorista e informar todos. Cada caminhão gera a sua nota.
 */
function FechamentoGeral({ dados, usuario }: { dados: DadosCustos; usuario: string }) {
  const [ate, setAte] = useState(hoje());
  const [msg, setMsg] = useState('');
  const [ocupado, setOcupado] = useState('');
  const ordem = useOrdem();
  const linhas = useMemo(
    () =>
      titularesDasContas(dados, ordem).map(({ m, placas }) => {
        const f = fechamentoDaConta(dados, m, dados.pagamentos, dados.lancamentosConta, ate);
        const desde = f.desde === '0000-01-01' ? f.movimentos[0]?.data : f.desde;
        return { m, placas, f, desde, banco: bancoDe(dados, m) };
      }),
    [dados, ate, ordem],
  );
  const aFaturar = linhas.filter((x) => x.f.valorNota > 0 && x.desde && x.desde <= ate);
  const total = Math.round(aFaturar.reduce((s, x) => s + x.f.valorNota, 0) * 100) / 100;
  // PDF: quais caminhões entram (por padrão, os que têm nota a faturar) e a ordem (a escolhida ou mudada nas setas)
  const [noPdf, setNoPdf] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState<{ ordem: Ordem; lista: string[] } | null>(null);
  const ordenadas = useMemo(() => {
    if (!manual || manual.ordem !== ordem) return linhas;
    const pos = (m: string) => { const i = manual.lista.indexOf(m); return i < 0 ? Infinity : i; };
    return [...linhas].sort((a, b) => pos(a.m) - pos(b.m));
  }, [linhas, manual, ordem]);
  const entraNoPdf = (x: (typeof linhas)[number]) => noPdf[x.m] ?? aFaturar.includes(x);
  const doPdf = ordenadas.filter(entraNoPdf);
  function mover(i: number, d: -1 | 1) {
    const lista = ordenadas.map((x) => x.m);
    const j = i + d;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    setManual({ ordem, lista });
  }
  async function pdf() {
    if (!doPdf.length) return;
    setOcupado('Gerando PDF…');
    try {
      await baixarFechamentoPdf(
        doPdf.map((x) => ({ f: x.f, caminhao: textoCaminhoes(dados, x.placas), valorNota: x.f.valorNota })),
        `Fechamento ate ${ate}.pdf`,
      );
    } catch (err) {
      setMsg(`Não foi possível gerar o PDF: ${(err as Error).message}`);
    } finally {
      setOcupado('');
    }
  }
  async function imagens(quais: typeof linhas) {
    setOcupado('Gerando imagens…');
    try {
      const arquivos = await Promise.all(
        quais.map(async (x) => ({ blob: await gerarImagemConta(x.f, textoCaminhoes(dados, x.placas), x.f.valorNota, x.banco.banco), nome: `Fechamento ${x.m} ate ${ate}.png` })),
      );
      await compartilharOuBaixar(arquivos, `Fechamento até ${fmtData(ate)}`);
    } finally {
      setOcupado('');
    }
  }
  const [paraEnviar, setParaEnviar] = useState<MensagemPronta[]>([]);
  async function informar(quais: typeof linhas) {
    if (!quais.length) return;
    const nomes = quais.map((x) => `${textoCaminhoes(dados, x.placas) || x.m}: ${real(x.f.valorNota)}`).join('\n');
    if (!confirm(`Informar o fechamento até ${fmtData(ate)} a ${quais.length} caminhão(ões)?\n\n${nomes}`)) return;
    setOcupado('Registrando…');
    try {
      // imagem e mensagem de cada um antes de gravar (depois de gravado o valor a faturar zera)
      const prontas = await Promise.all(
        quais.map(async (x) => {
          const cam = textoCaminhoes(dados, x.placas);
          return {
            chave: x.m,
            rotulo: cam || x.m,
            valor: x.f.valorNota,
            blob: await gerarImagemConta(x.f, cam, x.f.valorNota, x.banco.banco),
            nome: `Fechamento ${x.m} ate ${ate}.png`,
            texto: mensagemFechamento({ caminhao: cam, titular: x.m, f: x.f, valorNota: x.f.valorNota, cargas: cargasDoMotorista(dados, x.m, { de: x.desde ?? ate, ate }) }),
          };
        }),
      );
      for (const x of quais) await gravarPagamento(lancamentoDaConta(x.f, x.placas.join(', '), hoje()), usuario);
      setParaEnviar(prontas);
      setMsg(`Fechamento até ${fmtData(ate)} informado a ${quais.length} caminhão(ões). Envie a mensagem a cada motorista abaixo; a nota fiscal e o pagamento seguem em Notas em aberto.`);
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    } finally {
      setOcupado('');
    }
  }
  return (
    <section className="cartao fechamento-geral">
      <div className="cabecalho"><h2>Fechamento do período</h2><SeletorOrdem /></div>
      <p className="dica longa">
        O mesmo período para todos os caminhões, como no relatório de pagamento da colheita: escolha até quando vão as cargas e confira o valor da nota de cada
        caminhão. Cada caminhão emite a sua nota fiscal (o emitente e o CNPJ ficam registrados na nota); o pagamento vai para a conta do titular.
      </p>
      <div className="linha-ate">
        <label>Cargas até<input type="date" value={ate} min={INICIO_COLHEITA} onChange={(e) => e.target.value && setAte(e.target.value)} /></label>
      </div>
      <table className="tabela fechamentos-gerais">
        <thead><tr><th className="col-pdf" title="Entra no PDF; as setas mudam a ordem das páginas">PDF</th><th>Caminhão</th><th>Cargas</th><th className="n">Valor da nota</th><th>Banco</th><th></th></tr></thead>
        <tbody>
          {ordenadas.map((x, i) => {
            const fatura = aFaturar.includes(x);
            return (
              <tr key={x.m} className={fatura ? '' : 'sem-fatura'}>
                <td className="col-pdf">
                  <span className="pdf-controles">
                    <input type="checkbox" checked={entraNoPdf(x)} onChange={(e) => setNoPdf((s) => ({ ...s, [x.m]: e.target.checked }))} aria-label={`Incluir ${x.m} no PDF`} />
                    <button type="button" className="link seta" disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Subir">▲</button>
                    <button type="button" className="link seta" disabled={i === ordenadas.length - 1} onClick={() => mover(i, 1)} aria-label="Descer">▼</button>
                  </span>
                </td>
                <td><strong>{textoCaminhoes(dados, x.placas) || '—'}</strong><div className="mudo"><small>{x.m}</small></div></td>
                <td>{fatura ? `${fmtData(x.desde!).slice(0, 5)} a ${fmtData(ate).slice(0, 5)}` : <span className="mudo">sem cargas novas</span>}</td>
                <td className="n">{fatura ? <strong>{real(x.f.valorNota)}</strong> : <span className="mudo">{x.f.valorNota < 0 ? `− ${real(-x.f.valorNota)}` : 'nada a faturar'}</span>}</td>
                <td>{x.banco.cadastrado ? <span className="mudo"><small>{x.banco.banco.banco || 'cadastrado'}</small></span> : <span className="situacao sit-pendente">sem dados</span>}</td>
                <td className="n acoes-linha">
                  {fatura && (
                    <>
                      <button className="link" disabled={!!ocupado} onClick={() => imagens([x])}>imagem</button>
                      <button className="link" disabled={!!ocupado} onClick={() => informar([x])}>informar</button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr><td></td><td>{aFaturar.length} a faturar</td><td></td><td className="n"><strong>{real(total)}</strong></td><td></td><td></td></tr>
        </tfoot>
      </table>
      <div className="acoes">
        <button disabled={!aFaturar.length || !!ocupado} onClick={() => imagens(aFaturar)}>Imagens de todos</button>
        <button disabled={!doPdf.length || !!ocupado} onClick={() => void pdf()} title="Uma página por caminhão, na ordem da tabela, só os marcados na coluna PDF">PDF ({doPdf.length})</button>
        {manual?.ordem === ordem && <button className="link" onClick={() => setManual(null)}>voltar à ordem por {ordem === 'nome' ? 'nome' : 'nº do caminhão'}</button>}
        <button className="primario" disabled={!aFaturar.length || !!ocupado} onClick={() => informar(aFaturar)}>Informar todos ({aFaturar.length})</button>
        {ocupado && <span className="mudo">{ocupado}</span>}
      </div>
      {msg && <p className="mudo">{msg}</p>}
      <EnviarMensagens itens={paraEnviar} aoFechar={() => setParaEnviar([])} />
    </section>
  );
}

/** Imagem do extrato + legenda com o valor, prontas para o WhatsApp do motorista. */
interface MensagemPronta { chave: string; rotulo: string; valor: number; blob: Blob; nome: string; texto: string }

/**
 * Depois de informar: um botão por motorista que abre o compartilhamento (WhatsApp) com a imagem do extrato e a
 * mensagem com o valor da nota em destaque. É um toque por motorista porque o celular só abre o compartilhamento
 * logo depois de um toque (e cada motorista é uma conversa).
 */
function EnviarMensagens({ itens, aoFechar }: { itens: MensagemPronta[]; aoFechar: () => void }) {
  const [enviados, setEnviados] = useState<Set<string>>(new Set());
  if (!itens.length) return null;
  async function enviar(x: MensagemPronta) {
    await compartilharOuBaixar([{ blob: x.blob, nome: x.nome }], `Fechamento ${x.rotulo}`, x.texto);
    setEnviados((s) => new Set(s).add(x.chave));
  }
  return (
    <div className="enviar-mensagens">
      <div className="cabecalho-enviar">
        <strong>Enviar no WhatsApp</strong>
        <button className="link" onClick={aoFechar}>fechar</button>
      </div>
      {itens.map((x) => (
        <div key={x.chave} className="linha-enviar">
          <span>{x.rotulo} <strong>{real(x.valor)}</strong></span>
          <button className={enviados.has(x.chave) ? '' : 'primario'} onClick={() => void enviar(x)}>
            {enviados.has(x.chave) ? 'Enviar de novo' : 'Enviar no WhatsApp'}
          </button>
        </div>
      ))}
    </div>
  );
}

/** Novo fechamento: valor da nota = saldo até a data − notas em aberto; imagem para o motorista, informar ou programar. */
function NovoFechamento({ dados, titular, placas, usuario }: { dados: DadosCustos; titular: string; placas: string[]; usuario: string }) {
  const [ate, setAte] = useState(hoje());
  const f = useMemo(() => fechamentoDaConta(dados, titular, dados.pagamentos, dados.lancamentosConta, ate), [dados, titular, ate]);
  const calculado = f.valorNota.toFixed(2).replace('.', ',');
  const [notaEditada, setNota] = useState<string | null>(null);
  const valorNota = notaEditada ?? calculado;
  const [pagarEditado, setPagar] = useState<string | null>(null);
  const valorPagar = pagarEditado ?? valorNota;
  const [pagarEm, setPagarEm] = useState(hoje());
  const [gerando, setGerando] = useState(false);
  const [msg, setMsg] = useState('');
  const [paraEnviar, setParaEnviar] = useState<MensagemPronta[]>([]);
  const nota = numero(valorNota);
  const caminhao = textoCaminhoes(dados, placas);
  async function imagem() {
    setGerando(true);
    try {
      const blob = await gerarImagemConta(f, caminhao, nota ?? f.valorNota, bancoDe(dados, titular).banco);
      await compartilharOuBaixar([{ blob, nome: `Extrato da conta ${titular} ate ${ate}.png` }], `Extrato da conta ${titular}`);
    } finally {
      setGerando(false);
    }
  }
  async function lancar(programar: boolean) {
    if (nota == null || nota <= 0) return;
    const p = numero(valorPagar);
    const texto = programar ? `Programar ${real(p ?? nota)} a pagar a ${titular} em ${fmtData(pagarEm)} (nota de ${real(nota)})?` : `Informar a ${titular} a nota de ${real(nota)} (fechamento até ${fmtData(ate)})?`;
    if (!confirm(texto)) return;
    try {
      // informar: imagem e mensagem prontas antes de gravar (depois o valor a faturar zera)
      const pronta: MensagemPronta | null = programar
        ? null
        : {
            chave: titular,
            rotulo: caminhao || titular,
            valor: nota,
            blob: await gerarImagemConta(f, caminhao, nota, bancoDe(dados, titular).banco),
            nome: `Fechamento ${titular} ate ${ate}.png`,
            texto: mensagemFechamento({ caminhao, titular, f, valorNota: nota, cargas: cargasDoMotorista(dados, titular, { de: desde ?? ate, ate }) }),
          };
      const base = lancamentoDaConta(f, placas.join(', '), hoje(), nota);
      await gravarPagamento(programar ? { ...base, aPagarEm: pagarEm, valorAPagar: p ?? nota } : base, usuario);
      setNota(null);
      setPagar(null);
      if (pronta) setParaEnviar([pronta]);
      setMsg(programar ? `A pagar em ${fmtData(pagarEm)}.` : 'Informado. Envie a mensagem ao motorista no botão abaixo.');
    } catch (err) {
      setMsg(`Não foi possível registrar: ${(err as Error).message}`);
    }
  }
  const desde = f.desde === '0000-01-01' ? f.movimentos[0]?.data : f.desde;
  return (
    <div className="conta fechamento-conta">
      <h4>Novo fechamento</h4>
      <div className="linha-ate">
        <label>Até<input type="date" value={ate} min={INICIO_COLHEITA} onChange={(e) => e.target.value && setAte(e.target.value)} /></label>
        <span className="mudo"><small>{desde ? `movimentação desde ${fmtData(desde)}` : ''}</small></span>
      </div>
      <div><span>Saldo da conta em {fmtData(ate)}</span><strong><TextoSaldo v={f.saldo} /></strong></div>
      {f.abertos.map((p) => (
        <Fragment key={p.id}>
          <div className="mudo">
            <span>
              (−) Nota em aberto: cargas de {fmtData(p.periodo.de).slice(0, 5)} a {fmtData(p.periodo.ate).slice(0, 5)}
              {f.inteiradas[p.id] && (
                <small> · nota de {real(p.liquidoPago)}; {real(f.inteiradas[p.id].coberto)} dela pagam cargas seguintes (para inteirar), que já saíram do saldo</small>
              )}
            </span>
            <strong>− {real(valorEmAberto(p, f.inteiradas[p.id]))}</strong>
          </div>
          {f.explicacoes[p.id] && <ExplicacaoErro linhas={f.explicacoes[p.id]} />}
        </Fragment>
      ))}
      <div className="total"><span>Valor da nota (calculado)</span><strong>{f.valorNota < 0 ? `− ${real(-f.valorNota)}` : real(f.valorNota)}</strong></div>
      {f.valorNota <= 0 ? (
        <p className="mudo"><small>Nada a faturar agora{f.valorNota < 0 ? ': o motorista recebeu a mais e o saldo negativo é descontado nos próximos fretes' : ''}.</small></p>
      ) : (
        <>
          <div className="campos-etapa">
            <label>Valor da nota<input className="numero" inputMode="decimal" value={valorNota} onChange={(e) => setNota(e.target.value)} /></label>
            <label>Valor a pagar<input className="numero" inputMode="decimal" value={valorPagar} onChange={(e) => setPagar(e.target.value)} /></label>
            <label>Pagar em<input type="date" value={pagarEm} onChange={(e) => setPagarEm(e.target.value)} /></label>
          </div>
          {nota != null && Math.abs(nota - f.valorNota) >= 0.01 && (
            <p className="mudo"><small>Valor da nota diferente do saldo: a diferença de {real(Math.abs(nota - f.valorNota))} fica na conta para o próximo fechamento.</small></p>
          )}
          <div className="acoes-etapa">
            <button onClick={imagem} disabled={gerando}>{gerando ? 'Gerando…' : 'Imagem do extrato'}</button>
            <button disabled={nota == null || nota <= 0} onClick={() => lancar(false)}>Marcar como informado</button>
            <button className="primario" disabled={nota == null || nota <= 0} onClick={() => lancar(true)}>Programar pagamento</button>
          </div>
        </>
      )}
      {msg && <p className="mudo">{msg}</p>}
      <EnviarMensagens itens={paraEnviar} aoFechar={() => setParaEnviar([])} />
    </div>
  );
}

/** Nº de cada fechamento do caminhão (F1, F2…), na ordem das cargas. */
function numerosDosFechamentos(dados: DadosCustos, titular: string): Map<string, number> {
  const chave = chaveMotorista(titular);
  const ps = dados.pagamentos
    .filter((p) => chaveMotorista(responsavelDoPagamento(dados, p)) === chave)
    .sort((a, b) => a.periodo.de.localeCompare(b.periodo.de) || a.periodo.ate.localeCompare(b.periodo.ate) || a.motorista.localeCompare(b.motorista));
  return new Map(ps.map((p, i) => [p.id, i + 1]));
}

/** Situação curta do fechamento, para a marca. */
function situacaoCurta(p: PagamentoFrete): { texto: string; classe: string } {
  if (estaPago(p)) return { texto: `pago${p.pagoEm ? ` ${fmtData(p.pagoEm).slice(0, 5)}` : ''}`, classe: 'sit-pago' };
  if (p.aPagarEm) return { texto: `agendado ${fmtData(p.aPagarEm).slice(0, 5)}`, classe: 'sit-agendado' };
  if (p.status === 'nota') return { texto: `nota ${p.notaFiscal?.numero ?? ''}`, classe: 'sit-nota' };
  return { texto: 'informado', classe: 'sit-informado' };
}

/** Marca do fechamento (ex.: "F2 · agendado 10/12"); clicar destaca o que ele contempla. */
function MarcaFechamento({ p, n, destaque, aoDestacar }: { p: PagamentoFrete | null; n?: number; destaque?: string | null; aoDestacar?: (id: string | null) => void }) {
  const id = p?.id ?? 'a-fechar';
  const s = p ? situacaoCurta(p) : { texto: 'a fechar', classe: 'sit-pendente' };
  const titulo = p ? `Fechamento F${n ?? '?'}: cargas de ${fmtData(p.periodo.de)} a ${fmtData(p.periodo.ate)} · ${textoSituacao(p).texto}` : 'Cargas ainda sem fechamento';
  return (
    <button
      type="button"
      className={`marca ${s.classe}${destaque === id ? ' ativa' : ''}`}
      title={`${titulo}. Clique para destacar.`}
      onClick={(ev) => { ev.stopPropagation(); aoDestacar?.(destaque === id ? null : id); }}
    >
      {p ? `F${n ?? '?'} · ` : ''}{s.texto}
    </button>
  );
}

/** A linha da conta tem a ver com o fechamento destacado (frete contemplado, nota, pagamento)? */
function linhaDoDestaque(l: LinhaConta, destaque: string | null | undefined): boolean {
  if (!destaque) return false;
  if (destaque === 'a-fechar') return !!l.cobertura?.aFechar;
  return l.pagamentoId === destaque || !!l.cobertura?.pagamentos.some((p) => p.id === destaque);
}

/**
 * Acompanhamento das cargas: de cada fechamento (F1, F2…), quais cargas de quais dias ele contempla e a
 * situação (informado, nota, agendado, pago); por último, as cargas que ainda não entraram em nenhum.
 */
/** "23 lançamentos · saldo R$ 6.017,50 a pagar": para o título do extrato recolhido. */
function resumoExtrato(linhas: LinhaConta[]): string {
  const contabeis = linhas.filter((l) => !l.informativa);
  const saldo = contabeis.length ? contabeis[contabeis.length - 1].saldo : 0;
  const txt = Math.abs(saldo) < 0.005 ? 'zerado' : saldo > 0 ? `${real(saldo)} a pagar` : `− ${real(-saldo)} recebeu a mais`;
  return `${linhas.length} lançamento${linhas.length === 1 ? '' : 's'} · saldo ${txt}`;
}

/** Seção recolhível da conta do caminhão; lembra (neste navegador) se estava aberta ou recolhida. */
function SecaoConta({ chave, num, titulo, resumo, children }: { chave: string; num: number; titulo: string; resumo?: string; children: React.ReactNode }) {
  const k = `custos.secao.${chave}`;
  const [aberta, setAberta] = useState(() => localStorage.getItem(k) !== 'recolhida');
  return (
    <details
      className="secao-conta"
      open={aberta}
      onToggle={(e) => {
        const v = (e.currentTarget as HTMLDetailsElement).open;
        setAberta(v);
        localStorage.setItem(k, v ? 'aberta' : 'recolhida');
      }}
    >
      <summary>
        <span className="num">{num}</span>
        {titulo}
        {resumo && <small className="mudo">{resumo}</small>}
        <span className="seta" aria-hidden>{aberta ? '▾ recolher' : '▸ mostrar'}</span>
      </summary>
      {aberta && children}
    </details>
  );
}

/**
 * O que está em aberto no caminhão: o saldo da conta, as notas informadas e ainda não pagas (agendadas ou não),
 * o que sobra para o próximo fechamento e as cargas que ainda não entraram em nenhum.
 */
function EmAberto({ dados, titular, linhas, abertos, marcas, destaque, aoDestacar }: {
  dados: DadosCustos; titular: string; linhas: LinhaConta[]; abertos: PagamentoFrete[]; marcas: Map<string, number>; destaque: string | null; aoDestacar: (id: string | null) => void;
}) {
  const contabeis = linhas.filter((l) => !l.informativa);
  const saldo = contabeis.length ? contabeis[contabeis.length - 1].saldo : 0;
  const inteiradas = useMemo(() => new Map(inteirarNotas(dados, titular, dados.pagamentos).map((i) => [i.pagamento.id, i])), [dados, titular]);
  const totalAbertos = Math.round(abertos.reduce((s, p) => s + valorEmAberto(p, inteiradas.get(p.id)), 0) * 100) / 100;
  const aFechar = Math.round((saldo - totalAbertos) * 100) / 100;
  return (
    <div className="em-aberto">
      <div className="conta resumo-aberto">
        <div><span>Saldo da conta</span><strong><TextoSaldo v={saldo} /></strong></div>
        {abertos.map((p) => (
          <div key={p.id} className="nota-em-aberto">
            <span>
              <MarcaFechamento p={p} n={marcas.get(p.id)} destaque={destaque} aoDestacar={aoDestacar} />
              (−) Nota em aberto: cargas de {fmtData(p.periodo.de).slice(0, 5)} a {fmtData(p.periodo.ate)}
              <small className="mudo"> · {textoSituacao(p).texto}</small>
              {!!inteiradas.get(p.id)?.coberto && (
                <small className="mudo"> · nota de {real(p.liquidoPago)}; {real(inteiradas.get(p.id)!.coberto)} dela pagam cargas seguintes (para inteirar)</small>
              )}
            </span>
            <strong>− {real(valorEmAberto(p, inteiradas.get(p.id)))}</strong>
          </div>
        ))}
        <div className="total">
          <span>Ainda sem fechamento</span>
          <strong>{aFechar < 0 ? `− ${real(-aFechar)}` : real(aFechar)}</strong>
        </div>
        <p className="mudo"><small>
          {aFechar > 0
            ? 'É o que entra no próximo fechamento (aba Operações).'
            : aFechar < 0
              ? 'Negativo: o motorista recebeu (ou vai receber) a mais; o próximo frete desconta.'
              : 'Nada a fechar agora.'}
        </small></p>
      </div>
      <h4>Cargas ainda sem fechamento</h4>
      <CargasPorFechamento dados={dados} titular={titular} marcas={marcas} destaque={destaque} aoDestacar={aoDestacar} quais="aFechar" />
    </div>
  );
}

function CargasPorFechamento({ dados, titular, marcas, destaque, aoDestacar, quais }: {
  dados: DadosCustos; titular: string; marcas: Map<string, number>; destaque: string | null; aoDestacar: (id: string | null) => void;
  /** fechados: os grupos de cada fechamento; aFechar: só as cargas ainda sem fechamento. */
  quais: 'fechados' | 'aFechar';
}) {
  const todos = useMemo(() => cargasPorFechamento(dados, titular, dados.pagamentos), [dados, titular]);
  const grupos = todos.filter((g) => (quais === 'fechados' ? !!g.pagamento : !g.pagamento));
  const [editando, setEditando] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  async function remover(p: PagamentoFrete) {
    const n = marcas.get(p.id);
    const pago = estaPago(p);
    const texto =
      `Remover o fechamento ${n ? `F${n} ` : ''}(cargas de ${fmtData(p.periodo.de)} a ${fmtData(p.periodo.ate)}, nota de ${real(p.liquidoPago)})?\n\n` +
      (pago
        ? `ATENÇÃO: este fechamento já está PAGO (${real(p.valorPago ?? p.liquidoPago)}${p.pagoEm ? ` em ${fmtData(p.pagoEm)}` : ''}). Removendo, o registro do pagamento some e as cargas voltam para "a fechar".`
        : 'As cargas voltam para "a fechar" e entram no próximo fechamento.') +
      (p.notaArquivo ? '\nO PDF da nota anexado também é apagado.' : '');
    if (!confirm(texto)) return;
    try {
      await excluirPagamento(p.id, p.notaArquivo);
      setMsg(`Fechamento ${n ? `F${n} ` : ''}removido.`);
      if (editando === p.id) setEditando(null);
    } catch (err) {
      setMsg(`Não foi possível remover: ${(err as Error).message}`);
    }
  }
  if (!grupos.length) return <p className="vazio">{quais === 'fechados' ? 'Nenhum fechamento ainda.' : 'Nenhuma carga sem fechamento.'}</p>;
  return (
    <div className="cargas-fechamento">
      {grupos.map((g) => {
        const p = g.pagamento;
        const id = p?.id ?? 'a-fechar';
        const de = g.dias[0].data;
        const ate = g.dias[g.dias.length - 1].data;
        return (
          <details key={id} className={`grupo-cargas${destaque === id ? ' ativa' : ''}`} open={!p || !estaPago(p)}>
            <summary>
              <MarcaFechamento p={p} n={p ? marcas.get(p.id) : undefined} destaque={destaque} aoDestacar={aoDestacar} />
              <span className="resumo-grupo">
                <strong>{de === ate ? fmtData(de) : `${fmtData(de).slice(0, 5)} a ${fmtData(ate)}`}</strong>
                {' · '}{g.cargas} carga{g.cargas > 1 ? 's' : ''} · {fmt(g.toneladas, 1)} t · frete {real(g.valor)}
              </span>
              {p && <span className="mudo situacao-grupo"><small>{textoSituacao(p).texto}{p.contaCorrente ? ` · nota de ${real(p.liquidoPago)}` : ''}</small></span>}
            </summary>
            {p && (
              <div className="acoes-fechamento">
                <button className="link" onClick={() => setEditando(editando === p.id ? null : p.id)}>{editando === p.id ? 'fechar edição' : 'editar'}</button>
                <button className="link perigo" onClick={() => void remover(p)}>remover</button>
              </div>
            )}
            {p && editando === p.id && <AcoesLancamento l={p} dados={dados} />}
            <table className="tabela compacta">
              <thead><tr><th>Dia</th><th>Romaneio</th><th>Talhão</th><th className="n">t</th><th className="n">Frete</th></tr></thead>
              <tbody>
                {g.dias.map((d) =>
                  d.cargas.map((c, i) => (
                    <tr key={c.id} className={`${i === 0 ? 'inicio-dia' : ''}${c.inteirar ? ' inteirar' : ''}`}>
                      <td className="data">{i === 0 ? fmtData(d.data).slice(0, 5) : ''}</td>
                      <td>
                        {c.romaneio || '—'}{chaveMotorista(c.motorista) !== chaveMotorista(titular) ? <small className="mudo"> ({c.motorista})</small> : null}
                        {c.inteirar && <small className="tag-inteirar" title="Carga paga nesta nota para inteirar o valor dela; não entra no próximo fechamento"> para inteirar</small>}
                      </td>
                      <td>{c.talhao}</td>
                      <td className="n">{fmt(c.toneladas, 1)}{c.toneladasTotal != null && <small className="mudo"> de {fmt(c.toneladasTotal, 1)}</small>}</td>
                      <td className="n">{real(c.valor)}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </details>
        );
      })}
      {msg && <p className="mudo">{msg}</p>}
    </div>
  );
}

/** Explicação do erro de cálculo: como foi, como deveria ser, a diferença e de onde vem. */
function ExplicacaoErro({ linhas }: { linhas: string[] }) {
  return (
    <details className="explicacao-erro" onClick={(e) => e.stopPropagation()}>
      <summary>explicação do erro de cálculo</summary>
      <div>
        {linhas.map((t, i) =>
          !t ? <div key={i} className="espaco" /> : (
            <div key={i} className={/^[A-ZÇÃÉ ]{6,}/.test(t) ? 'titulo' : t.startsWith('=') ? 'resultado' : t.startsWith('•') ? 'motivo' : ''}>{t}</div>
          ),
        )}
      </div>
    </details>
  );
}

function LivroConta({ linhas, aoExcluir, pagamentos, marcas, destaque, aoDestacar }: {
  linhas: LinhaConta[];
  aoExcluir?: (id: string) => void;
  pagamentos?: PagamentoFrete[];
  marcas?: Map<string, number>;
  destaque?: string | null;
  aoDestacar?: (id: string | null) => void;
}) {
  return (
    <div className="livro-rolagem">
      <table className="tabela compacta livro">
        <thead><tr><th>Data</th><th>Lançamento</th><th className="n">Crédito</th><th className="n">Débito</th><th className="n">Saldo</th></tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className={`l-${l.tipo}${l.informativa ? ' informativa' : ''}${l.tipo === 'programado' && l.descricao.startsWith('A pagar') ? ' agendado' : ''}${linhaDoDestaque(l, destaque) ? ' destacada' : ''}`}>
              <td className="data">{fmtData(l.data).slice(0, 5)}</td>
              <td>
                {l.descricao}
                {marcas && l.cobertura && (
                  <span className="marcas">
                    {l.cobertura.pagamentos.map((p) => <MarcaFechamento key={p.id} p={p} n={marcas.get(p.id)} destaque={destaque} aoDestacar={aoDestacar} />)}
                    {l.cobertura.aFechar > 0 && <MarcaFechamento p={null} destaque={destaque} aoDestacar={aoDestacar} />}
                  </span>
                )}
                {marcas && l.pagamentoId && pagamentos?.some((p) => p.id === l.pagamentoId) && (
                  <span className="marcas">
                    <MarcaFechamento p={pagamentos.find((p) => p.id === l.pagamentoId)!} n={marcas.get(l.pagamentoId)} destaque={destaque} aoDestacar={aoDestacar} />
                  </span>
                )}
                {l.manualId && aoExcluir && (
                  <button className="link perigo excluir" title="Excluir este lançamento" onClick={() => aoExcluir(l.manualId!)}>×</button>
                )}
                {l.detalhe && <div className="mudo"><small>{l.detalhe}</small></div>}
                {l.explicacao && l.explicacao.length > 0 && <ExplicacaoErro linhas={l.explicacao} />}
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