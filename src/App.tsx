import { useEffect, useState } from 'react';
import { HashRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { definirRepositorio } from './dados';
import { limparFotosAntigas } from './fotosMilho';
import { FIREBASE_ATIVO, obterFirebase } from './firebase';
import { ADMINS, FAZENDA_ID } from './firebaseConfig';
import { inicializarDados } from './inicializacao';
import { nomeDaConta, papelDe, useMembros } from './membros';
import { assinarParametrosNuvem } from './parametros';
import { assinarConfigFdnNuvem } from './fdn';
import { PERMISSOES_LOCAL, PermissoesContext, permissoesDoPapel, usePermissoes, type Permissoes } from './permissoes';
import { RepositorioLocal, type Repositorio } from './repositorio';
import { RepositorioFirestore } from './repositorioFirestore';
import { sair, useUsuario } from './sessao';
import { registrarSolicitacao } from './solicitacoes';
import Painel from './pages/Painel';
import Mapa from './pages/Mapa';
import Talhoes from './pages/Talhoes';
import Coletas from './pages/Coletas';
import NovaColeta from './pages/NovaColeta';
import NovaAmostraColheita from './pages/NovaAmostraColheita';
import NovaAmostraMilho from './pages/NovaAmostraMilho';
import ColetaDetalhe from './pages/ColetaDetalhe';
import ColetaPontos from './pages/ColetaPontos';
import ColetaRapida from './pages/ColetaRapida';
import ColetaCampo from './pages/ColetaCampo';
import ColetaPesos from './pages/ColetaPesos';
import Colheita from './pages/Colheita';
import Silos from './pages/Silos';
import { Icone } from './Icone';
import Config from './pages/Config';
import Login from './pages/Login';

export default function App() {
  return FIREBASE_ATIVO ? <AppNuvem /> : <AppLocal />;
}

/** Sem Firebase configurado: dados só neste aparelho, sem login. */
function AppLocal() {
  const [repo, setRepo] = useState<Repositorio | null>(null);
  useEffect(() => {
    const r = new RepositorioLocal();
    definirRepositorio(r);
    r.iniciar();
    setRepo(r);
    return () => {
      r.parar();
      definirRepositorio(null);
    };
  }, []);
  if (!repo) return null;
  return <Casca repo={repo} permissoes={PERMISSOES_LOCAL} />;
}

/** Com Firebase: exige login; os dados ficam no Firestore (com cache offline). */
function AppNuvem() {
  const usuario = useUsuario();
  const [repo, setRepo] = useState<Repositorio | null>(null);
  const uid = usuario?.uid;

  useEffect(() => {
    if (!uid) {
      setRepo(null);
      definirRepositorio(null);
      return;
    }
    // A conexão com os dados só é aberta em CascaNuvem, depois de confirmar que a conta foi liberada.
    const r = new RepositorioFirestore(obterFirebase().firestore, FAZENDA_ID, obterFirebase().auth.currentUser?.email ?? '');
    definirRepositorio(r);
    setRepo(r);
    return () => {
      r.parar();
      definirRepositorio(null);
    };
  }, [uid]);

  if (usuario === undefined) return <p className="vazio">Conectando…</p>;
  if (usuario === null) return <Login />;
  if (!repo) return null;
  return <CascaNuvem repo={repo} usuario={usuario} />;
}

/** Descobre o papel do usuário (lista de membros) antes de montar a interface. */
function CascaNuvem({ repo, usuario }: { repo: Repositorio; usuario: User }) {
  const membros = useMembros();
  const adminFixo = ADMINS.map((a) => a.toLowerCase()).includes((usuario.email ?? '').toLowerCase());
  const liberado = Array.isArray(membros) || (membros === null && adminFixo);
  const [iniciado, setIniciado] = useState(false);

  // Abre a conexão com os dados só quando a conta tem acesso (senão os ouvintes morrem com "acesso negado").
  useEffect(() => {
    if (!liberado) {
      setIniciado(false);
      return;
    }
    repo.iniciar();
    setIniciado(true);
    const pararParametros = assinarParametrosNuvem(obterFirebase().firestore, FAZENDA_ID);
    const pararFdn = assinarConfigFdnNuvem(obterFirebase().firestore, FAZENDA_ID);
    // Fotos de milho reidratado ficam só 7 dias.
    void limparFotosAntigas();
    return () => {
      repo.parar();
      pararParametros();
      pararFdn();
    };
  }, [repo, liberado]);

  if (membros === undefined) return <p className="vazio">Conectando…</p>;
  // Não consegue ler a lista de membros e não é admin fixo: conta criada, mas ainda não liberada.
  if (!liberado) return <AguardandoLiberacao usuario={usuario} />;
  if (!iniciado) return null;
  const permissoes = { ...permissoesDoPapel(papelDe(usuario.email, membros), usuario.email), nomeUsuario: nomeDaConta(usuario.email, usuario.displayName, membros) || (usuario.email ?? '') };
  return <Casca repo={repo} usuario={usuario} permissoes={permissoes} />;
}

function AguardandoLiberacao({ usuario }: { usuario: User }) {
  const [erroPedido, setErroPedido] = useState('');

  // (Re)envia o pedido de acesso a cada abertura: garante que o administrador veja a conta mesmo que o envio
  // no cadastro tenha falhado (sem internet, regras antigas) e mostra o erro em vez de esconder.
  useEffect(() => {
    if (!usuario.email) return;
    registrarSolicitacao(usuario.email, usuario.displayName ?? '')
      .then(() => setErroPedido(''))
      .catch((e: { code?: string; message?: string }) => {
        console.error('Falha ao registrar pedido de acesso', e);
        setErroPedido(
          e.code === 'permission-denied'
            ? 'Não foi possível registrar seu pedido: o banco recusou a gravação (regras do Firestore desatualizadas). Peça ao administrador para publicar as regras do app ou incluir seu e-mail manualmente em Config → Pessoas com acesso.'
            : `Não foi possível registrar seu pedido (${e.code ?? e.message ?? 'erro'}). Peça ao administrador para incluir seu e-mail manualmente em Config → Pessoas com acesso.`,
        );
      });
  }, [usuario]);

  return (
    <main className="login">
      <div className="cartao login-cartao">
        <div className="marca login-marca">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={40} height={40} />
          <span>Silagem MS</span>
        </div>
        <h2>Aguardando liberação</h2>
        <p>
          Sua conta <strong>{usuario.email}</strong> foi criada. Um administrador da fazenda precisa liberar o acesso em
          Config → Pessoas com acesso. Avise a Maria Laura ou a Maria. Esta tela atualiza sozinha quando o acesso for liberado.
        </p>
        {erroPedido && <p className="erro">{erroPedido}</p>}
        <div className="acoes">
          <button onClick={() => void sair()}>Sair</button>
        </div>
      </div>
    </main>
  );
}

/** Links antigos para /laboratorio (?coleta=…) abrem a Amostragem com a mesma coleta em destaque. */
function ParaAmostragem() {
  const { search } = useLocation();
  return <Navigate to={`/coletas${search}`} replace />;
}

/** Cabeçalho, navegação e rotas; roda a inicialização (migração, KML, fichas) quando a fonte está pronta. */
function Casca({ repo, usuario, permissoes }: { repo: Repositorio; usuario?: User; permissoes: Permissoes }) {
  const [avisos, setAvisos] = useState<string[]>([]);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let ativo = true;
    inicializarDados(permissoes)
      .then((m) => ativo && m.length && setAvisos(m))
      .catch((e) => console.error(e));
    return () => {
      ativo = false;
    };
  }, [repo, permissoes.papel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () =>
      repo.assinarErros((e) => {
        const codigo = (e as { code?: string }).code ?? '';
        if (codigo === 'permission-denied') {
          setErro(
            permissoes.papel === 'membro'
              ? `Seu acesso (${usuario?.email ?? ''}) é só de consulta e relatórios: não grava alterações. Se precisar registrar, peça ao administrador para mudar seu perfil em Config → Pessoas com acesso.`
              : permissoes.papel === 'operador'
              ? `Sem permissão para esta ação com o perfil de ${permissoes.papel} (${usuario?.email ?? ''}). Se você devia ter acesso, peça ao administrador para incluir seu e-mail em Config → Pessoas com acesso.`
              : `Acesso negado para ${usuario?.email ?? 'este usuário'}: peça ao administrador para incluir seu e-mail em Config → Pessoas com acesso.`,
          );
        } else {
          setErro(`Falha ao gravar: ${e.message}`);
        }
      }),
    [repo, usuario?.email, permissoes.papel],
  );

  return (
    <PermissoesContext.Provider value={permissoes}>
      <HashRouter>
        <header className="topo">
          <div className="marca">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={28} height={28} />
            <span>Silagem MS</span>
          </div>
          <NavPrincipal podeVerSilos={permissoes.podeVerSilos} />
        </header>
        <main>
          {erro && (
            <p className="faixa-erro">
              {erro} <button className="link" onClick={() => setErro('')}>fechar</button>
            </p>
          )}
          {avisos.length > 0 && (
            <p className="aviso">
              {avisos.join(' ')} <button className="link" onClick={() => setAvisos([])}>ok</button>
            </p>
          )}
          <Routes>
            <Route path="/" element={<Painel />} />
            <Route path="/mapa" element={<Mapa />} />
            <Route path="/talhoes" element={<Talhoes />} />
            <Route path="/coletas" element={<Coletas />} />
            {/* telas que gravam: o membro só consulta e gera relatórios */}
            <Route path="/coletas/nova" element={<SoQuemRegistra><NovaColeta /></SoQuemRegistra>} />
            <Route path="/coletas/colheita/nova" element={<SoQuemRegistra><NovaAmostraColheita /></SoQuemRegistra>} />
            <Route path="/coletas/milho/nova" element={<SoQuemRegistra><NovaAmostraMilho /></SoQuemRegistra>} />
            <Route path="/coletas/rapida" element={<SoQuemRegistra><ColetaRapida /></SoQuemRegistra>} />
            <Route path="/coletas/:id/campo" element={<SoQuemRegistra><ColetaCampo /></SoQuemRegistra>} />
            <Route path="/coletas/:id/pontos" element={<SoQuemRegistra><ColetaPontos /></SoQuemRegistra>} />
            <Route path="/coletas/:id/pesos" element={<SoQuemRegistra><ColetaPesos /></SoQuemRegistra>} />
            <Route path="/coletas/:id" element={<ColetaDetalhe />} />
            {/* o Laboratório virou o quadro "Aguardando MS" no topo de Amostragem */}
            <Route path="/laboratorio" element={<ParaAmostragem />} />
            <Route path="/colheita" element={<Colheita />} />
            <Route path="/silos" element={<Silos />} />
            <Route path="/config" element={<Config usuario={usuario} />} />
          </Routes>
        </main>
      </HashRouter>
    </PermissoesContext.Provider>
  );
}

/**
 * Navegação. No computador, todas as telas na barra do topo. No celular, barra fixa embaixo com as 3 telas do dia a dia
 * (Mapa, Amostragem, Colheita) e "Mais", que abre as outras (Painel, Silos, Talhões, Config.).
 */
export function NavPrincipal({ podeVerSilos }: { podeVerSilos: boolean }) {
  const [maisAberto, setMaisAberto] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMaisAberto(false), [pathname]);
  type Item = { to: string; icone: 'painel' | 'mapa' | 'lab' | 'colheita' | 'silo' | 'talhoes' | 'config'; rotulo: string; celular?: boolean };
  // ordem da barra do computador; "celular" = aba fixa na barra de baixo, o resto vai para o Mais
  const itens: Item[] = [
    { to: '/', icone: 'painel', rotulo: 'Painel' },
    { to: '/mapa', icone: 'mapa', rotulo: 'Mapa', celular: true },
    { to: '/coletas', icone: 'lab', rotulo: 'Amostragem', celular: true },
    { to: '/colheita', icone: 'colheita', rotulo: 'Colheita', celular: true },
    ...(podeVerSilos ? [{ to: '/silos', icone: 'silo' as const, rotulo: 'Silos' }] : []),
    { to: '/talhoes', icone: 'talhoes', rotulo: 'Talhões' },
    { to: '/config', icone: 'config', rotulo: 'Config.' },
  ];
  const extras = itens.filter((x) => !x.celular);
  const emExtra = extras.some((x) => (x.to === '/' ? pathname === '/' : pathname.startsWith(x.to)));
  return (
    <>
      <nav className="nav-principal">
        {itens.map((x) => (
          <NavLink key={x.to} to={x.to} end={x.to === '/'} className={x.celular ? undefined : 'nav-extra'}><Icone nome={x.icone} className="icone" /><span>{x.rotulo}</span></NavLink>
        ))}
        <button type="button" className={`nav-mais${emExtra || maisAberto ? ' active' : ''}`} aria-expanded={maisAberto} onClick={() => setMaisAberto((v) => !v)}>
          <Icone nome="mais" className="icone" /><span>Mais</span>
        </button>
      </nav>
      {maisAberto && (
        <div className="folha-mais-fundo" onClick={() => setMaisAberto(false)}>
          <div className="folha-mais" role="menu" onClick={(e) => e.stopPropagation()}>
            {extras.map((x) => (
              <NavLink key={x.to} to={x.to} end={x.to === '/'} role="menuitem"><Icone nome={x.icone} className="icone" /><span>{x.rotulo}</span></NavLink>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** Telas que gravam dados: quem só consulta (membro) vê um aviso em vez delas. */
function SoQuemRegistra({ children }: { children: React.ReactNode }) {
  const { podeRegistrar } = usePermissoes();
  if (podeRegistrar) return <>{children}</>;
  return (
    <div className="cartao">
      <p className="vazio">
        Seu acesso é só de consulta e relatórios: registrar e alterar amostragens fica com quem tem perfil de administrador ou operador.{' '}
        <NavLink to="/coletas">Voltar à Amostragem</NavLink>
      </p>
    </div>
  );
}
