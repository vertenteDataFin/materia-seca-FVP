/**
 * Configuração do projeto Firebase (console → Configurações do projeto → Seus apps → Web).
 * Estes valores são públicos por natureza: a proteção dos dados vem das regras em firestore.rules.
 * Se projectId estiver vazio, o app funciona só neste aparelho (IndexedDB), sem login.
 */
export const firebaseConfig = {
  apiKey: 'AIzaSyBOaZyHukCN5qzSE-UU3jVptiC776O52u8',
  authDomain: 'silagem-ms.firebaseapp.com',
  projectId: 'silagem-ms',
  storageBucket: 'silagem-ms.firebasestorage.app',
  messagingSenderId: '1076252828874',
  appId: '1:1076252828874:web:703502fd6f3c7f3a014033',
};

/** Id do documento da fazenda no Firestore (fazendas/<id>/…). */
export const FAZENDA_ID = 'vertente';

/**
 * E-mails administradores: sempre têm acesso e podem incluir outras pessoas (Config → Pessoas com acesso).
 * Mantenha igual à lista admins() em firestore.rules.
 */
export const ADMINS: string[] = ['marialauragcardoso@gmail.com'];

/**
 * Quem vê o histórico de alterações (Config → Histórico) e pode desfazer exclusões/edições.
 * Mantenha igual à lista auditores() em firestore.rules.
 */
export const AUDITORES: string[] = ['marialauragcardoso@gmail.com'];

export function ehAuditor(email: string | null | undefined): boolean {
  return !!email && AUDITORES.includes(email.trim().toLowerCase());
}

/**
 * Quem cadastra, edita e remove veículos da colheita (motorista e placa).
 * Mantenha igual à lista gestoresVeiculos() em firestore.rules.
 */
export const GESTORES_VEICULOS: string[] = ['marialauragcardoso@gmail.com'];

export function ehGestorVeiculos(email: string | null | undefined): boolean {
  return !!email && GESTORES_VEICULOS.includes(email.trim().toLowerCase());
}

/** Quem importa o relatório da balança na página Colheita. */
export const IMPORTADORES_BALANCA: string[] = ['marialauragcardoso@gmail.com'];

export function ehImportadorBalanca(email: string | null | undefined): boolean {
  return !!email && IMPORTADORES_BALANCA.includes(email.trim().toLowerCase());
}

/**
 * Quem finaliza (e reabre) a colheita de um talhão.
 * Mantenha igual à lista finalizadoresColheita() em firestore.rules.
 */
export const FINALIZADORES_COLHEITA: string[] = ['marialauragcardoso@gmail.com'];

/**
 * Quem exclui cargas já pesadas (vindas da balança). Carga sem peso segue com a regra geral (admin e membro).
 * Mantenha igual à lista excluidoresCargasPesadas() em firestore.rules.
 */
export const EXCLUIDORES_CARGAS_PESADAS: string[] = ['marialauragcardoso@gmail.com'];

export function ehExcluidorCargasPesadas(email: string | null | undefined): boolean {
  return !!email && EXCLUIDORES_CARGAS_PESADAS.includes(email.trim().toLowerCase());
}

export function ehFinalizadorColheita(email: string | null | undefined): boolean {
  return !!email && FINALIZADORES_COLHEITA.includes(email.trim().toLowerCase());
}

/**
 * Quem vê e edita os dados de pagamento dos caminhões (banco, conta, CNPJ, diesel) e baixa o relatório de
 * pagamento. Mantenha igual à lista gestoresPagamento() em firestore.rules.
 */
export const GESTORES_PAGAMENTO: string[] = ['marialauragcardoso@gmail.com'];

export function ehGestorPagamento(email: string | null | undefined): boolean {
  return !!email && GESTORES_PAGAMENTO.includes(email.trim().toLowerCase());
}

/**
 * Quem edita os dados de identificação das amostras já gravadas (colheita e milho reidratado: data e hora,
 * talhão, silo, caminhão, motorista, responsável, código, observações). As regras do Firestore já deixam
 * todo membro atualizar amostras; esta lista só mostra o formulário.
 */
export const EDITORES_AMOSTRAS: string[] = ['marialauragcardoso@gmail.com'];

/** Quem vê o relatório de formação dos silos (em teste: só a usuária que pediu). */
export const LEITORES_SILOS: string[] = ['marialauragcardoso@gmail.com', 'cristhiane.viol@fazendavertente.com.br'];

export function ehLeitorSilos(email: string | null | undefined): boolean {
  return !!email && LEITORES_SILOS.includes(email.trim().toLowerCase());
}

/**
 * Quem vê e registra a adubação no mapa (em teste). Mantenha igual a gestoresAdubacao() em firestore.rules.
 */
export const GESTORES_ADUBACAO: string[] = ['marialauragcardoso@gmail.com', 'cristhiane.viol@fazendavertente.com.br'];

export function ehGestorAdubacao(email: string | null | undefined): boolean {
  return !!email && GESTORES_ADUBACAO.includes(email.trim().toLowerCase());
}

export function ehEditorAmostras(email: string | null | undefined): boolean {
  return !!email && EDITORES_AMOSTRAS.includes(email.trim().toLowerCase());
}

/** Quem vê as telas em teste (protótipo da coleta de campo). Só esconde as telas: os dados seguem as regras normais. */
export const TESTADORES_PROTOTIPO: string[] = ['marialauragcardoso@gmail.com'];

export function ehTestadorPrototipo(email: string | null | undefined): boolean {
  return !!email && TESTADORES_PROTOTIPO.includes(email.trim().toLowerCase());
}