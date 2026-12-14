import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { amostrasPorColeta, atualizarTalhao, excluirTalhao, useDados } from '../dados';
import { cargaPesada, referenciaDoTalhao, resumoColheita, textoProgresso, tituloProgresso, type AndamentoTalhao } from '../colheita';
import type { Talhao } from '../tipos';
import { CAPINS_COMUNS, fmt, numParaTexto, parseNum } from '../util';
import { usePermissoes } from '../permissoes';
import DetalheTalhao from './DetalheTalhao';
import { capimFoto, mesmoCapim } from '../capinsFoto';

const vazio = { nome: '', fazenda: '', area: '', capim: '', observacoes: '', distancia: '' };

export default function Talhoes() {
  const dados = useDados();
  const { podeEditarTalhoes, podeExcluir, podeExcluirCargasPesadas } = usePermissoes();
  const [form, setForm] = useState(vazio);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [params] = useSearchParams();
  const inicial = params.get('talhao');
  const [selecionadoId, setSelecionadoId] = useState<string | null>(inicial);
  const [mostrarRegistros, setMostrarRegistros] = useState(inicial != null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [erro, setErro] = useState('');
  const carregado = dados != null;
  // Andamento da colheita de cada talhão (MS dos caminhões, cargas da balança), para a coluna Colheita.
  const colheita = useMemo(
    () => (dados ? resumoColheita(dados.talhoes, dados.cargas, dados.coletas, amostrasPorColeta(dados.amostras), dados.amostrasColheita).porTalhao : new Map<string, AndamentoTalhao>()),
    [dados],
  );

  // Vindo do mapa (?talhao=id): rola até o card, que já abre com o detalhe embaixo
  useEffect(() => {
    if (inicial && carregado) document.getElementById(`talhao-${inicial}`)?.scrollIntoView({ block: 'start' });
  }, [inicial, carregado]);

  function fecharForm() {
    setEditandoId(null);
    setForm(vazio);
    setErro('');
    setMostrarForm(false);
  }

  function salvar(e: FormEvent) {
    e.preventDefault();
    const areaHa = parseNum(form.area);
    if (!form.nome.trim()) return setErro('Informe o nome do talhão.');
    if (areaHa == null || areaHa <= 0) return setErro('Informe uma área válida (ha).');
    const campos = {
      nome: form.nome.trim(),
      fazenda: form.fazenda.trim(),
      areaHa,
      capim: form.capim.trim(),
      observacoes: form.observacoes.trim(),
      distanciaTrincheiraKm: parseNum(form.distancia),
    };
    // Só edição: talhão novo não se cria pelo app (vem do mapa da fazenda, KML).
    // atualizar preserva os demais campos (ex.: contorno importado do KML)
    if (editandoId != null) atualizarTalhao(editandoId, campos);
    fecharForm();
  }

  function editar(t: Talhao) {
    setEditandoId(t.id);
    setForm({ nome: t.nome, fazenda: t.fazenda ?? '', area: numParaTexto(t.areaHa), capim: t.capim, observacoes: t.observacoes ?? '', distancia: t.distanciaTrincheiraKm != null ? numParaTexto(t.distanciaTrincheiraKm) : '' });
    setMostrarForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** Abre o detalhe logo abaixo do card clicado (ou fecha, se já estava aberto). */
  function abrirOuFechar(id: string) {
    if (id === selecionadoId && mostrarRegistros) return setMostrarRegistros(false);
    setSelecionadoId(id);
    setMostrarRegistros(true);
    // mantém o card clicado no lugar: o detalhe que fecha acima dele não pode empurrar a tela
    requestAnimationFrame(() => document.getElementById(`talhao-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  // Arrastar o card: para a direita edita, para a esquerda exclui (no lugar dos botões de lápis e lixeira)
  const LIMITE_ARRASTE = 90;
  const [arraste, setArraste] = useState<{ id: string; dx: number } | null>(null);
  const toque = useRef<{ id: string; x: number; y: number; ativo: boolean; pointerId: number } | null>(null);
  const arrastou = useRef(false);
  const podeEditarArrastando = podeEditarTalhoes;
  const podeExcluirArrastando = podeExcluir && podeEditarTalhoes;
  function iniciarArraste(e: PointerEvent<HTMLTableRowElement>, t: Talhao) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as Element).closest('input, select, textarea')) return;
    toque.current = { id: t.id, x: e.clientX, y: e.clientY, ativo: false, pointerId: e.pointerId };
  }
  function moverArraste(e: PointerEvent<HTMLTableRowElement>) {
    const i = toque.current;
    if (!i || i.pointerId !== e.pointerId) return;
    const dx = e.clientX - i.x;
    const dy = e.clientY - i.y;
    if (!i.ativo) {
      if (Math.abs(dx) < 12) return;
      // movimento mais vertical que horizontal: é rolagem da página, não arraste
      if (Math.abs(dy) > Math.abs(dx)) { toque.current = null; return; }
      i.ativo = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    let d = Math.max(-150, Math.min(150, dx));
    if (d > 0 && !podeEditarArrastando) d = 0;
    if (d < 0 && !podeExcluirArrastando) d = 0;
    setArraste({ id: i.id, dx: d });
  }
  function soltarArraste(t: Talhao) {
    const i = toque.current;
    toque.current = null;
    const d = arraste?.id === t.id ? arraste.dx : 0;
    setArraste(null);
    if (!i?.ativo) return;
    arrastou.current = true; // o clique que vem depois do arraste não abre o card
    if (d <= -LIMITE_ARRASTE) excluir(t);
    else if (d >= LIMITE_ARRASTE) editar(t);
  }

  function excluir(t: Talhao) {
    const n = dados?.coletas.filter((c) => c.talhaoId === t.id).length ?? 0;
    // excluir o talhão apaga as cargas dele; carga pesada só quem pode excluí-la (regras do Firestore)
    const pesadas = dados?.cargas.filter((c) => c.talhaoId === t.id && cargaPesada(c)).length ?? 0;
    if (pesadas && !podeExcluirCargasPesadas) {
      return alert(`O talhão "${t.nome}" tem ${pesadas} carga(s) pesada(s) da balança. Só a Maria Laura pode excluí-lo.`);
    }
    const aviso = n || pesadas ? `\n\nIsso também excluirá ${n} coleta(s) e suas amostras${pesadas ? ` e ${pesadas} carga(s) pesada(s)` : ''}.` : '';
    if (confirm(`Excluir o talhão "${t.nome}"?${aviso}`)) excluirTalhao(t.id);
  }

  if (!dados) return null;
  const talhoes = dados.talhoes;
  const semArea = talhoes.filter((t) => !(t.areaHa > 0)).length;
  // MS média do talhão: dos caminhões da colheita (ponderada pelo peso das cargas) quando houver;
  // senão, a da amostragem de campo de referência (a mesma do resumo do talhão).
  const porColeta = amostrasPorColeta(dados.amostras);
  const msMedia = (t: Talhao): { ms: number; origem: 'caminhões' | 'campo' } | null => {
    const a = colheita.get(t.id);
    if (a?.msColheita && a.tMS != null && a.tMV > 0) return { ms: (a.tMS / a.tMV) * 100, origem: 'caminhões' };
    if (a?.msColheita) return { ms: a.msColheita.media, origem: 'caminhões' };
    const ref = referenciaDoTalhao(t.id, dados.coletas, porColeta, t.coletaReferenciaId);
    return ref?.msPct != null ? { ms: ref.msPct, origem: 'campo' } : null;
  };
  const selecionado = talhoes.find((t) => t.id === selecionadoId) ?? null;
  const diverge = (t: Talhao) => {
    const f = capimFoto(t.nome);
    return !!(t.capimKml && f && !mesmoCapim(t.capimKml, f));
  };
  const nDiverge = talhoes.filter(diverge).length;

  return (
    <>
      <div className="titulo-linha">
        <h1>Talhões</h1>
      </div>

      {nDiverge > 0 && (
        <p className="aviso">
          {nDiverge} talhão(ões) com capim divergente entre KML e foto — clique no nome para conferir e escolher.
        </p>
      )}

      {mostrarForm && editandoId != null && (
      <form className="cartao grade-form" onSubmit={salvar}>
        <h2>Editar talhão</h2>
        <label>
          Nome / identificação
          <input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Talhão 17A - PD" />
        </label>
        <label>
          Fazenda
          <input value={form.fazenda} onChange={(e) => setForm({ ...form, fazenda: e.target.value })} placeholder="Ex.: Pedra" />
        </label>
        <label>
          Área (ha)
          <input inputMode="decimal" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="Ex.: 12,5" />
        </label>
        <label>
          Capim / cultura
          <input list="capins" value={form.capim} onChange={(e) => setForm({ ...form, capim: e.target.value })} placeholder="Ex.: Mombaça" />
          <datalist id="capins">
            {CAPINS_COMUNS.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label>
          Distância até a trincheira (km)
          <input inputMode="decimal" value={form.distancia} onChange={(e) => setForm({ ...form, distancia: e.target.value })} placeholder="Ex.: 8 (frete: até 10 km R$ 13/t, mais R$ 17/t)" />
        </label>
        <label className="largo">
          Observações
          <input value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} />
        </label>
        {erro && <p className="erro largo">{erro}</p>}
        <div className="acoes largo">
          <button type="submit" className="primario">Salvar alterações</button>
          <button type="button" onClick={fecharForm}>Cancelar</button>
        </div>
      </form>
      )}

      <div className="cartao">
        {semArea > 0 && <p className="aviso">{semArea} talhão(ões) sem área informada — a estimativa de produção total depende da área.</p>}
        {(podeEditarArrastando || podeExcluirArrastando) && (
          <p className="mudo dica-arraste">
            <small>
              Toque no nome para ver o resumo. Arraste o talhão{podeEditarArrastando ? ' para a direita para editar' : ''}
              {podeEditarArrastando && podeExcluirArrastando ? ' ou' : ''}{podeExcluirArrastando ? ' para a esquerda para excluir' : ''}.
            </small>
          </p>
        )}
        {!talhoes.length ? (
          <p className="vazio">Nenhum talhão cadastrado. Os talhões vêm do mapa da fazenda (KML).</p>
        ) : (
          <div className="rolagem">
            <table className="tabela-cartoes lista-talhoes">
              <thead>
                <tr>
                  <th>Talhão</th>
                  <th>Fazenda</th>
                  <th className="n">Área (ha)</th>
                  <th>Capim</th>
                  <th className="n">MS média</th>
                  <th className="n">Colheita</th>
                  <th>Contorno</th>
                  <th>Obs.</th>
                </tr>
              </thead>
              <tbody>
                {talhoes.map((t) => {
                  const aberto = t.id === selecionado?.id && mostrarRegistros;
                  const dx = arraste?.id === t.id ? arraste.dx : 0;
                  return (
                  <Fragment key={t.id}>
                  <tr
                    id={`talhao-${t.id}`}
                    className={[
                      t.id === selecionadoId ? 'linha-sel' : '',
                      aberto ? 'aberto' : '',
                      'arrastavel',
                      dx ? `arrastando ${dx < 0 ? 'para-esq' : 'para-dir'}${Math.abs(dx) >= LIMITE_ARRASTE ? ' pronto' : ''}` : '',
                    ].filter(Boolean).join(' ')}
                    style={dx ? ({ '--arraste': `${dx}px` } as CSSProperties) : undefined}
                    onPointerDown={(e) => iniciarArraste(e, t)}
                    onPointerMove={moverArraste}
                    onPointerUp={() => soltarArraste(t)}
                    onPointerCancel={() => { toque.current = null; setArraste(null); }}
                    onClickCapture={(e) => { if (arrastou.current) { arrastou.current = false; e.stopPropagation(); e.preventDefault(); } }}
                  >
                    <td className="largo-cel nome-talhao">
                      <button className="link" aria-expanded={aberto} onClick={() => abrirOuFechar(t.id)}><strong>{t.nome}</strong></button>
                      <span className="so-cel mudo"><small>{t.fazenda ? `Faz. ${t.fazenda} · ` : ''}{t.geometria?.length ? 'contorno do KML' : 'sem contorno'}</small></span>
                    </td>
                    <td className="oculta-cel">{t.fazenda || '—'}</td>
                    <td className="n" data-rotulo="Área (ha)">{t.areaHa > 0 ? fmt(t.areaHa, 2) : <span className="selo selo-alto">informar</span>}</td>
                    <td data-rotulo="Capim">{t.capim || '—'}{diverge(t) && <span className="selo selo-alto" style={{ marginLeft: '0.4rem' }}>KML≠foto</span>}</td>
                    {(() => {
                      const m = msMedia(t);
                      return (
                        <td
                          className="n"
                          data-rotulo="MS média"
                          title={m ? (m.origem === 'caminhões' ? 'Média dos caminhões da colheita, ponderada pelo peso das cargas' : 'MS da amostragem de campo de referência') : 'Sem MS'}
                        >
                          {m ? <>{fmt(m.ms, 0)}% <small className="mudo">{m.origem}</small></> : '—'}
                        </td>
                      );
                    })()}
                    <td className="n" data-rotulo="Colheita">
                      {colheita.get(t.id) ? (
                        <span className={colheita.get(t.id)!.finalizada ? 'progresso-mini finalizado' : 'progresso-mini'} title={tituloProgresso(colheita.get(t.id)!)}>
                          <span className="progresso-texto">{textoProgresso(colheita.get(t.id)!)}</span>
                        </span>
                      ) : (
                        <span className="mudo">—</span>
                      )}
                    </td>
                    <td className="oculta-cel">{t.geometria?.length ? <span className="selo selo-ideal">KML</span> : <span className="mudo">—</span>}</td>
                    <td className="obs largo-cel">{t.observacoes}</td>

                  </tr>
                  {aberto && (
                    <tr className="linha-detalhe">
                      <td colSpan={8}>
                        <DetalheTalhao talhao={t} aoFechar={() => setMostrarRegistros(false)} aoEditar={editar} embutido />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
