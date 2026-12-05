import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useDados } from '../dados';
import { criarColeta, lembrarResponsavel, responsavelPadrao } from '../coletas';
import { usePermissoes } from '../permissoes';
import { motivoSemAmostragem, talhoesParaAmostragem } from '../colheita';
import { fmt, hoje } from '../util';

/** Registro de uma nova coleta pela lista (sem mapa). Depois segue para a etapa de pontos. */
export default function NovaColeta() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const dados = useDados();
  const { nomeUsuario } = usePermissoes();
  const [form, setForm] = useState({
    talhaoId: params.get('talhao') ?? '',
    data: hoje(),
    responsavel: responsavelPadrao(nomeUsuario),
  });
  const [erro, setErro] = useState('');

  function criar(e: FormEvent) {
    e.preventDefault();
    if (!form.talhaoId || !talhao) return setErro('Selecione o talhão.');
    if (!form.data) return setErro('Informe a data.');
    lembrarResponsavel(form.responsavel);
    const id = criarColeta(form.talhaoId, { data: form.data, responsavel: form.responsavel.trim() });
    navigate(`/coletas/${id}/pontos`, { replace: true });
  }

  if (!dados) return null;
  // talhões em colheita (com carga) ou com colheita finalizada não recebem mais amostragem de campo
  const talhoes = talhoesParaAmostragem(dados.talhoes, dados.cargas);
  const pedido = dados.talhoes.find((t) => t.id === form.talhaoId);
  const motivo = pedido ? motivoSemAmostragem(pedido, dados.cargas) : null;
  const talhao = motivo ? undefined : pedido;

  if (!talhoes.length) {
    return (
      <div className="cartao">
        <p className="vazio">Cadastre um talhão antes de registrar coletas. <Link to="/talhoes">Ir para Talhões →</Link></p>
      </div>
    );
  }

  return (
    <>
      <div className="titulo-linha">
        <h1>Nova coleta{talhao ? ` — ${talhao.nome}` : ''}</h1>
        <Link to="/mapa?nova=coleta">← Mapa</Link>
      </div>

      {talhao && (
        <div className="cartao resumo-talhao">
          <div><span className="mudo">Talhão</span><br /><strong>{talhao.nome}</strong></div>
          <div><span className="mudo">Capim</span><br /><strong>{talhao.capim || '—'}</strong></div>
          <div><span className="mudo">Área</span><br /><strong>{talhao.areaHa > 0 ? `${fmt(talhao.areaHa, 1)} ha` : '—'}</strong></div>
          {talhao.fazenda && <div><span className="mudo">Fazenda</span><br /><strong>{talhao.fazenda}</strong></div>}
        </div>
      )}

      <form className="cartao grade-form" onSubmit={criar}>
        <label>
          Talhão
          <select value={form.talhaoId} onChange={(e) => { setForm({ ...form, talhaoId: e.target.value }); setErro(''); }}>
            <option value="">Selecione…</option>
            {talhoes.map((t) => (
              <option key={t.id} value={t.id}>{t.nome}{t.capim ? ` — ${t.capim}` : ''}</option>
            ))}
          </select>
          {motivo && <small className="erro">{pedido!.nome}: {motivo}, não recebe mais amostragem de campo.</small>}
          {!talhao && <small className="mudo">Ou escolha pelo <Link to="/mapa?nova=coleta">mapa</Link>. Talhões em colheita ou com a colheita finalizada não aparecem.</small>}
        </label>
        <label>
          Data
          <input type="date" value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })} />
        </label>
        <label>
          Responsável
          <input value={form.responsavel} onChange={(e) => setForm({ ...form, responsavel: e.target.value })} />
        </label>
        {erro && <p className="erro largo">{erro}</p>}
        <div className="acoes largo">
          <button type="submit" className="primario">Iniciar coleta → marcar pontos</button>
          <Link className="botao" to="/coletas">Cancelar</Link>
        </div>
      </form>
    </>
  );
}
