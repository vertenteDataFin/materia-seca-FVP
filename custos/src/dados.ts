import { useEffect, useState } from 'react';
import { addDoc, collection, deleteDoc, deleteField, doc, getDoc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { obterFirebase } from '../../src/firebase';
import { FAZENDA_ID } from '../../src/firebaseConfig';
import { deDocumento } from '../../src/repositorioFirestore';
import { chaveMotorista, type LancamentoConta, type PagamentoFrete } from '../../src/extratoFrete';
import type { Amostra, AmostraColheita, Carga, Coleta, Talhao, Veiculo } from '../../src/tipos';
import type { ConfigMaquinas, FormaDia } from '../../src/custoMaquinas';

/**
 * Dados do app de custos, direto do Firestore do Silagem MS: cargas, talhões e veículos (leitura), os
 * lançamentos de frete (fazendas/<id>/pagamentosFrete) e os dados bancários de cada motorista
 * (fazendas/<id>/pagamento/motoristas). Lançamentos e dados bancários: só os gestores de pagamento.
 */
export interface DadosBancariosMotorista {
  /** Nome do motorista (titular do caminhão) como nas cargas. */
  nome?: string;
  /**
   * Quem emitia a nota (cadastros antigos): agora o emitente fica em cada nota do fechamento (notaFiscal);
   * estes campos só servem de sugestão para a primeira nota.
   */
  nomeNota?: string;
  cnpj?: string;
  /** Titular da conta. */
  nomeConta: string;
  banco: string;
  agencia: string;
  conta: string;
  pix: string;
}

/** Dados bancários do titular do caminhão (o emitente e o CNPJ ficam em cada nota fiscal). */
export const CAMPOS_BANCO: { campo: 'nomeConta' | 'banco' | 'agencia' | 'conta' | 'pix'; rotulo: string }[] = [
  { campo: 'nomeConta', rotulo: 'Titular da conta' },
  { campo: 'banco', rotulo: 'Banco' },
  { campo: 'agencia', rotulo: 'Agência' },
  { campo: 'conta', rotulo: 'Conta' },
  { campo: 'pix', rotulo: 'PIX' },
];

export interface DadosCustos {
  cargas: Carga[];
  talhoes: Talhao[];
  veiculos: Veiculo[];
  pagamentos: PagamentoFrete[];
  /** Por chaveMotorista(nome). */
  bancarios: Record<string, Partial<DadosBancariosMotorista>>;
  /** Dados bancários antigos, por placa (planilha de novembro): sugestão para o titular do caminhão. */
  porPlaca: Record<string, Partial<DadosBancariosMotorista>>;
  /** Descontos e acréscimos lançados à mão na conta corrente (fazendas/<id>/pagamento/conta). */
  lancamentosConta: LancamentoConta[];
  /** Para a área colhida de cada talhão (máquinas). */
  coletas: Coleta[];
  amostras: Amostra[];
  amostrasColheita: AmostraColheita[];
  /** Forma de colher por dia e faturas pagas das máquinas (fazendas/<id>/pagamento/maquinas). */
  maquinas: ConfigMaquinas;
}

const COLECOES = ['cargas', 'talhoes', 'veiculos', 'pagamentosFrete', 'coletas', 'amostras', 'amostrasColheita'] as const;

export function useDadosCustos(ativo: boolean): { dados: DadosCustos | null; erro: string } {
  const [partes, setPartes] = useState<Partial<Record<(typeof COLECOES)[number], unknown[]>>>({});
  const [bancarios, setBancarios] = useState<DadosCustos['bancarios'] | null>(null);
  const [porPlaca, setPorPlaca] = useState<DadosCustos['porPlaca'] | null>(null);
  const [lancamentosConta, setLancamentosConta] = useState<LancamentoConta[] | null>(null);
  const [maquinas, setMaquinas] = useState<ConfigMaquinas | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    if (!ativo) return;
    const { firestore } = obterFirebase();
    const falha = (nome: string) => (e: { code?: string; message: string }) => {
      console.error(nome, e);
      setErro(e.code === 'permission-denied' ? 'Sem permissão para ler os dados de custos com esta conta.' : `Não foi possível ler ${nome}: ${e.message}`);
    };
    const paradas = COLECOES.map((nome) =>
      onSnapshot(
        collection(firestore, 'fazendas', FAZENDA_ID, nome),
        (snap) => setPartes((p) => ({ ...p, [nome]: snap.docs.map((d) => deDocumento(d.id, d.data())) })),
        falha(nome),
      ),
    );
    paradas.push(
      onSnapshot(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'motoristas'), (s) => setBancarios((s.get('porMotorista') as DadosCustos['bancarios']) ?? {}), falha('dados bancários')),
      onSnapshot(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'caminhoes'), (s) => setPorPlaca((s.get('porPlaca') as DadosCustos['porPlaca']) ?? {}), falha('dados dos caminhões')),
      onSnapshot(
        doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'conta'),
        (s) => setLancamentosConta(Object.entries((s.get('lancamentos') as Record<string, Omit<LancamentoConta, 'id'>>) ?? {}).map(([id, l]) => ({ ...l, id }))),
        falha('lançamentos da conta'),
      ),
      onSnapshot(
        doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'maquinas'),
        (s) => setMaquinas({ formas: (s.get('formas') as ConfigMaquinas['formas']) ?? {}, semCompactacao: (s.get('semCompactacao') as ConfigMaquinas['semCompactacao']) ?? {}, pctColhedora: (s.get('pctColhedora') as ConfigMaquinas['pctColhedora']) ?? {}, pagas: (s.get('pagas') as ConfigMaquinas['pagas']) ?? {} }),
        falha('custos das máquinas'),
      ),
    );
    return () => paradas.forEach((p) => p());
  }, [ativo]);
  const completo = COLECOES.every((c) => partes[c]) && bancarios && porPlaca && lancamentosConta && maquinas;
  return {
    dados: completo
      ? {
          cargas: partes.cargas as Carga[],
          talhoes: partes.talhoes as Talhao[],
          veiculos: partes.veiculos as Veiculo[],
          pagamentos: (partes.pagamentosFrete as PagamentoFrete[]).sort((a, b) => a.periodo.de.localeCompare(b.periodo.de) || a.motorista.localeCompare(b.motorista)),
          bancarios: bancarios!,
          porPlaca: porPlaca!,
          lancamentosConta: lancamentosConta!,
          coletas: partes.coletas as Coleta[],
          amostras: partes.amostras as Amostra[],
          amostrasColheita: partes.amostrasColheita as AmostraColheita[],
          maquinas: maquinas!,
        }
      : null,
    erro,
  };
}

export async function gravarPagamento(p: Omit<PagamentoFrete, 'id'>, quem: string): Promise<string> {
  const { firestore } = obterFirebase();
  const r = await addDoc(collection(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete'), { ...p, criadoEm: new Date().toISOString(), criadoPor: quem });
  return r.id;
}

export async function atualizarPagamento(id: string, campos: Partial<PagamentoFrete>): Promise<void> {
  const { firestore } = obterFirebase();
  await updateDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete', id), { ...campos, atualizadoEm: new Date().toISOString() });
}

export async function excluirPagamento(id: string, anexo?: ArquivoNota | null): Promise<void> {
  const { firestore } = obterFirebase();
  if (anexo) await apagarPartes(id, anexo.partes);
  await deleteDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete', id));
}

/**
 * Arquivo da nota fiscal: guardado em pedaços (base64) em fazendas/<id>/pagamento/nf-<lançamento>-<n>,
 * onde só os gestores de pagamento leem e gravam (as mesmas regras dos dados bancários).
 */
export interface ArquivoNota {
  nome: string;
  tipo: string;
  tamanho: number;
  partes: number;
  enviadoEm: string;
}

export const TAMANHO_MAX_NOTA = 8 * 1024 * 1024;
const TAMANHO_PARTE = 700 * 1024; // em base64 fica ~930 KB, abaixo do limite de 1 MiB do documento

const docParte = (pagamentoId: string, n: number) => doc(obterFirebase().firestore, 'fazendas', FAZENDA_ID, 'pagamento', `nf-${pagamentoId}-${n}`);

async function apagarPartes(pagamentoId: string, partes: number): Promise<void> {
  for (let n = 0; n < partes; n++) await deleteDoc(docParte(pagamentoId, n));
}

function paraBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function anexarNota(pagamentoId: string, arquivo: File, anterior?: ArquivoNota | null): Promise<void> {
  if (arquivo.size > TAMANHO_MAX_NOTA) throw new Error(`arquivo de ${(arquivo.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB; o máximo é 8 MB`);
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const partes = Math.max(1, Math.ceil(bytes.length / TAMANHO_PARTE));
  for (let n = 0; n < partes; n++) {
    await setDoc(docParte(pagamentoId, n), { dados: paraBase64(bytes.subarray(n * TAMANHO_PARTE, (n + 1) * TAMANHO_PARTE)) });
  }
  // sobras do arquivo anterior, se ele tinha mais pedaços
  if (anterior) for (let n = partes; n < anterior.partes; n++) await deleteDoc(docParte(pagamentoId, n));
  const notaArquivo: ArquivoNota = { nome: arquivo.name, tipo: arquivo.type || 'application/octet-stream', tamanho: arquivo.size, partes, enviadoEm: new Date().toISOString() };
  await atualizarPagamento(pagamentoId, { notaArquivo });
}

export async function removerNota(pagamentoId: string, anexo: ArquivoNota): Promise<void> {
  await apagarPartes(pagamentoId, anexo.partes);
  await atualizarPagamento(pagamentoId, { notaArquivo: null });
}

export async function lerNota(pagamentoId: string, anexo: ArquivoNota): Promise<Blob> {
  const pedacos: BlobPart[] = [];
  for (let n = 0; n < anexo.partes; n++) {
    const s = await getDoc(docParte(pagamentoId, n));
    const b64 = s.get('dados') as string | undefined;
    if (!b64) throw new Error('arquivo incompleto');
    pedacos.push(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  }
  return new Blob(pedacos, { type: anexo.tipo });
}

export async function salvarBancarios(motorista: string, dados: Partial<DadosBancariosMotorista>): Promise<void> {
  const { firestore } = obterFirebase();
  await setDoc(
    doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'motoristas'),
    { porMotorista: { [chaveMotorista(motorista)]: { ...dados, nome: motorista } }, atualizadoEm: new Date().toISOString() },
    { merge: true },
  );
}

/** Grava um desconto ou acréscimo à mão na conta corrente do caminhão. */
export async function salvarLancamentoConta(l: Omit<LancamentoConta, 'id'>, quem: string): Promise<void> {
  const { firestore } = obterFirebase();
  const id = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'conta'), { lancamentos: { [id]: { ...l, criadoEm: new Date().toISOString(), criadoPor: quem } } }, { merge: true });
}

export async function excluirLancamentoConta(id: string): Promise<void> {
  const { firestore } = obterFirebase();
  await updateDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'conta'), { [`lancamentos.${id}`]: deleteField() });
}
/** Forma de colher do talhão em cada dia (null apaga). */
export async function salvarFormasColher(talhaoId: string, porDia: Record<string, FormaDia | null>): Promise<void> {
  const { firestore } = obterFirebase();
  const campos: Record<string, unknown> = { atualizadoEm: new Date().toISOString() };
  for (const [dia, f] of Object.entries(porDia)) campos[`formas.${talhaoId}.${dia}`] = f ?? deleteField();
  const ref = doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'maquinas');
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { formas: {}, pagas: {} });
  await updateDoc(ref, campos);
}

/** Trator de compactação no dia: false = não trabalhou (o padrão é trabalhar). */
export async function salvarTratorDia(talhaoId: string, dia: string, trabalhou: boolean): Promise<void> {
  const { firestore } = obterFirebase();
  const ref = doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'maquinas');
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { formas: {}, pagas: {} });
  await updateDoc(ref, { [`semCompactacao.${talhaoId}.${dia}`]: trabalhou ? deleteField() : true, atualizadoEm: new Date().toISOString() });
}

/** Dia colhido das duas maneiras: % da área só com a colhedora. */
export async function salvarPctColhedora(talhaoId: string, dia: string, pct: number): Promise<void> {
  const { firestore } = obterFirebase();
  const ref = doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'maquinas');
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { formas: {}, pagas: {} });
  await updateDoc(ref, { [`pctColhedora.${talhaoId}.${dia}`]: pct, atualizadoEm: new Date().toISOString() });
}

/** Fatura das máquinas do talhão paga (null desfaz). */
export async function salvarFaturaPaga(talhaoId: string, paga: ConfigMaquinas['pagas'][string] | null, quem: string): Promise<void> {
  const { firestore } = obterFirebase();
  const ref = doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'maquinas');
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { formas: {}, pagas: {} });
  await updateDoc(ref, { [`pagas.${talhaoId}`]: paga ? { ...paga, registradoPor: quem, registradoEm: new Date().toISOString() } : deleteField() });
}