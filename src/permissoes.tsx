import { createContext, useContext } from 'react';
import type { Papel } from './membros';
import { ehEditorAmostras, ehExcluidorCargasPesadas, ehFinalizadorColheita, ehGestorPagamento, ehGestorVeiculos, ehImportadorBalanca, ehGestorAdubacao, ehLeitorSilos, ehTestadorPrototipo } from './firebaseConfig';

export interface Permissoes {
  papel: Papel;
  /** Pode registrar e editar dados (coletas, pontos, amostras, cargas, fotos). Todos menos o membro, que só consulta e gera relatórios. */
  podeRegistrar: boolean;
  /** Pode excluir coletas, pontos, cargas e talhões (administrador). */
  podeExcluir: boolean;
  /** Pode criar/editar talhões (cadastro) e restaurar backup. */
  podeEditarTalhoes: boolean;
  /** Pode lançar o peso da balança nas cargas da colheita (administrador). */
  podePesar: boolean;
  /** Pode incluir/remover pessoas. */
  admin: boolean;
  /** Pode cadastrar, editar e remover veículos da colheita (e-mails em GESTORES_VEICULOS). */
  podeCadastrarVeiculos: boolean;
  /** Pode importar o relatório da balança (e-mails em IMPORTADORES_BALANCA). */
  podeImportarBalanca: boolean;
  /** Pode finalizar e reabrir a colheita do talhão (e-mails em FINALIZADORES_COLHEITA). */
  podeFinalizarColheita: boolean;
  /** Pode excluir cargas já pesadas (e-mails em EXCLUIDORES_CARGAS_PESADAS). */
  podeExcluirCargasPesadas: boolean;
  /** Vê e edita os dados de pagamento dos caminhões e baixa o relatório de pagamento (e-mails em GESTORES_PAGAMENTO). */
  podeVerPagamento: boolean;
  /** Edita os dados de identificação das amostras de colheita e de milho (e-mails em EDITORES_AMOSTRAS). */
  podeEditarAmostras: boolean;
  /** Vê as telas em teste (e-mails em TESTADORES_PROTOTIPO). */
  podeTestarPrototipo: boolean;
  /** Vê o relatório de formação dos silos (e-mails em LEITORES_SILOS). */
  podeVerSilos: boolean;
  /** Vê e registra a adubação no mapa (e-mails em GESTORES_ADUBACAO). */
  podeVerAdubacao: boolean;
  /** Nome de quem está logado (cadastro em Pessoas com acesso ou nome da conta); '' se não houver. Preenche "Responsável". */
  nomeUsuario: string;
}

export function permissoesDoPapel(papel: Papel, email?: string | null): Permissoes {
  // desde 04/12/2026 o membro só consulta e gera relatórios; excluir e editar talhões ficou só com o administrador
  const gestor = papel === 'admin';
  const podeRegistrar = papel !== 'membro';
  return {
    papel,
    podeRegistrar,
    podeExcluir: gestor,
    podeEditarTalhoes: gestor,
    podePesar: papel === 'admin',
    admin: papel === 'admin',
    podeCadastrarVeiculos: ehGestorVeiculos(email),
    // importar grava cargas já pesadas: além do e-mail, o papel precisa poder lançar peso (regras do Firestore)
    podeImportarBalanca: ehImportadorBalanca(email) && papel === 'admin',
    podeFinalizarColheita: ehFinalizadorColheita(email),
    // além do e-mail, o papel tem de poder excluir (regras do Firestore)
    podeExcluirCargasPesadas: ehExcluidorCargasPesadas(email) && gestor,
    podeVerPagamento: ehGestorPagamento(email),
    podeEditarAmostras: ehEditorAmostras(email) && podeRegistrar,
    podeTestarPrototipo: ehTestadorPrototipo(email),
    podeVerSilos: ehLeitorSilos(email),
    podeVerAdubacao: ehGestorAdubacao(email),
    nomeUsuario: '',
  };
}

/** Sem Firebase (modo local) todo mundo é administrador do próprio aparelho. */
export const PERMISSOES_LOCAL: Permissoes = {
  ...permissoesDoPapel('admin'),
  podeCadastrarVeiculos: true,
  podeImportarBalanca: true,
  podeFinalizarColheita: true,
  podeExcluirCargasPesadas: true,
  podeVerPagamento: true,
  podeEditarAmostras: true,
  podeTestarPrototipo: true,
  podeVerSilos: true,
  podeVerAdubacao: true,
};

/**
 * Pode remover este ponto da coleta? Administrador remove qualquer um; operador só os que ainda
 * não têm o peso de MV (um ponto marcado por engano no campo); o membro, nenhum. Igual às regras do Firestore.
 */
export function podeRemoverPonto(p: Pick<Permissoes, 'podeExcluir' | 'podeRegistrar'>, a: { pesoVerdeKg?: number | null }): boolean {
  return p.podeExcluir || (p.podeRegistrar && a.pesoVerdeKg == null);
}

export const PermissoesContext = createContext<Permissoes>(PERMISSOES_LOCAL);

export function usePermissoes(): Permissoes {
  return useContext(PermissoesContext);
}
