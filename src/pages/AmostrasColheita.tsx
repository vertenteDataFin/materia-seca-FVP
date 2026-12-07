import { EdicaoDadosColheita } from '../EdicaoDadosAmostra';
import { Fragment, useState } from 'react';
import { atualizarAmostraColheita, excluirAmostraColheita, useDados } from '../dados';
import { msColheita, PENEIRAS, pennState } from '../amostragemColheita';
import { lancarSeco, UMIDO_PADRAO_G } from '../calc';
import { fmtSaida } from '../colheita';
import { CampoNumero } from '../components';
import { usePermissoes } from '../permissoes';
import { fmt, fmtData } from '../util';
import type { AmostraColheita } from '../tipos';
import { faltaPeFdn, peFdnDaAmostra, rotuloPeFdn, textoFonteFdn, textoPeFdn, useConfigFdn } from '../fdn';
import { LegendaPenn, PctPeneira, PercentuaisPenn } from '../PennState';
import { compartilharOuBaixarImagem, gerarImagemAmostra } from '../imagemAmostraColheita';
import { nomeCaminhao, veiculoDaPlaca } from '../veiculos';
import { nomeComSigla } from '../nomes';
import { BotaoFoto, MAX_FOTOS, MiniaturasFotos } from '../FotosAmostraMilho';
import { DIAS_FOTO, excluirFotosDaAmostra, imagemDaFoto, useFotosMilho } from '../fotosMilho';

const LIMITE = 80;

/**
 * Amostragem de colheita (caminhões): talhão, caminhão, silo, MS e Penn State de cada amostra.
 * Toque numa linha para completar ou corrigir os pesos.
 */
export default function AmostrasColheitaCard({ destaque }: { destaque: string | null }) {
  const dados = useDados();
  const { podeExcluir } = usePermissoes();
  const cfgFdn = useConfigFdn();
  const [aberta, setAberta] = useState<string | null>(null);
  const [diaEscolhido, setDia] = useState<string | null>(null);
  if (!dados || !dados.amostrasColheita.length) return null;
  const nomes = new Map(dados.talhoes.map((t) => [t.id, t.nome]));
  const capins = new Map(dados.talhoes.map((t) => [t.id, t.capim]));
  // nome curto, como no mapa ("TL 21 - Conf"), para a linha do celular caber
  const curtos = new Map(dados.talhoes.map((t) => [t.id, nomeComSigla(t.nome, t.fazenda)]));
  const nomeCurtoTalhao = (id: string) => curtos.get(id) ?? 'talhão removido';
  // o caminhão pelo nº do cadastro ("Caminhão 1"), não pela placa
  const caminhao = (placa: string) => nomeCaminhao(dados.veiculos, placa);
  // Um dia por vez: o escolhido; senão o da amostra em destaque; senão o mais recente.
  const porDia = new Map<string, number>();
  for (const a of dados.amostrasColheita) porDia.set(a.coletadaEm.slice(0, 10), (porDia.get(a.coletadaEm.slice(0, 10)) ?? 0) + 1);
  const dias = [...porDia.keys()].sort().reverse();
  const doDestaque = dados.amostrasColheita.find((a) => a.id === destaque)?.coletadaEm.slice(0, 10);
  const dia = diaEscolhido && porDia.has(diaEscolhido) ? diaEscolhido : doDestaque ?? dias[0];
  const lista = dados.amostrasColheita.filter((a) => a.coletadaEm.startsWith(dia)).slice(0, LIMITE);

  return (
    <div className="cartao amostras-colheita">
      <div className="cabecalho-cartao">
        <h2>Amostragem de colheita</h2>
        <select value={dia} onChange={(e) => { setDia(e.target.value); setAberta(null); }} aria-label="Dia das amostras">
          {dias.map((d) => (
            <option key={d} value={d}>{fmtData(d)} ({porDia.get(d)})</option>
          ))}
        </select>
      </div>
      <p className="dica">
        <LegendaPenn />
      </p>
      <div className="rolagem">
        {/* lista como a de campo: no celular, o Penn State vai numa linha embaixo da amostra; MS e FDNfe à direita */}
        <table className="tabela-cartoes lista-compacta tabela-amostras-colheita">
          <thead>
            <tr>
              <th>Amostra</th>
              <th className="oculta-cel">Talhão</th>
              <th className="oculta-cel">Silo</th>
              <th className="n col-ms-amostra">MS %</th>
              <th className="n col-penn oculta-cel">Penn State % <small className="mudo">(19 · 8 · 4 · F)</small></th>
              <th className="n th-fdnfe col-fdnfe-amostra">{rotuloPeFdn(cfgFdn.pef)}<span className="oculta-cel"> <small className="mudo">(% MS)</small></span></th>
            </tr>
          </thead>
          <tbody>
            {lista.map((a) => {
              const ms = msColheita(a);
              const ps = pennState(a);
              const talhao = nomes.get(a.talhaoId) ?? 'talhão removido';
              const peR = peFdnDaAmostra(a, capins.get(a.talhaoId) ?? '', cfgFdn);
              const pe = { r: peR, texto: textoPeFdn(peR, cfgFdn.pef) };
              const alternar = () => setAberta(aberta === a.id ? null : a.id);
              return (
                <Fragment key={a.id}>
                  <tr
                    className={`clicavel${a.id === destaque ? ' linha-sel' : ''}`}
                    tabIndex={0}
                    aria-expanded={aberta === a.id}
                    onClick={alternar}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(); } }}
                  >
                    <td className="nome-talhao largo-cel">
                      <strong>{a.codigo ?? caminhao(a.placa)}</strong> <span className="mudo"><small>{fmtSaida(a.coletadaEm)}</small></span>
                      <div className="mudo linha-detalhe"><small>{a.codigo ? caminhao(a.placa) : ''}<span className="so-cel-inline">{a.codigo ? ' · ' : ''}{nomeCurtoTalhao(a.talhaoId)} → {a.silo}</span></small></div>
                      {ps && (
                        <div className="so-cel linha-penn">
                          <small className="mudo">Penn </small>
                          <PercentuaisPenn pct={ps.pct} />
                        </div>
                      )}
                    </td>
                    <td className="oculta-cel">{talhao}</td>
                    <td className="oculta-cel">{a.silo}</td>
                    <td className="n col-ms-amostra" data-rotulo="MS %">{ms == null ? <span className="mudo">—</span> : fmt(ms)}</td>
                    <td className="n col-penn oculta-cel" data-rotulo="Penn State % (19·8·4·F)">
                      {ps ? <PercentuaisPenn pct={ps.pct} /> : <span className="mudo">—</span>}
                    </td>
                    <td className="n peFdn-celula col-fdnfe-amostra" data-rotulo={rotuloPeFdn(cfgFdn.pef)}>
                      {pe.texto ?? <span className="mudo">—</span>}
                      {pe.texto && pe.r.fonte === 'laboratorio' && <small className="mudo">FDN lab</small>}
                    </td>
                  </tr>
                  {aberta === a.id && (
                    <tr className="linha-edicao-amostra">
                      <td colSpan={6}>
                        <EdicaoAmostra a={a} talhao={talhao} podeExcluir={podeExcluir} capim={capins.get(a.talhaoId) ?? ''} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="dica">{dados.amostrasColheita.length} amostras no total; escolha o dia acima para ver as outras.</p>
    </div>
  );
}

function EdicaoAmostra({ a, talhao, podeExcluir, capim }: { a: AmostraColheita; talhao: string; podeExcluir: boolean; capim: string }) {
  const ps = pennState(a);
  const cfgFdn = useConfigFdn();
  const dados = useDados();
  const pe = peFdnDaAmostra(a, capim, cfgFdn);
  const pct = (v: number | null) => (v == null ? '—' : `${fmt(v * 100, 1)}%`);
  const [gerando, setGerando] = useState(false);
  const { podeEditarAmostras } = usePermissoes();
  const [editandoDados, setEditandoDados] = useState(false);
  // Fotos gravadas (ficam 7 dias, mesmo armazenamento das do milho): baixadas só quando a amostra é aberta.
  const fotos = useFotosMilho(a.id) ?? [];
  async function exportarImagem() {
    setGerando(true);
    try {
      const imagens = await Promise.all(fotos.slice(0, MAX_FOTOS).map((f) => imagemDaFoto(f.dataUrl)));
      const blob = await gerarImagemAmostra({ amostra: a, talhao, capim, pe, pef: cfgFdn.pef, numeroCaminhao: veiculoDaPlaca(dados?.veiculos ?? [], a.placa)?.numero ?? null }, imagens);
      const nome = `coleta-${(a.codigo ?? a.placa).replace(/[^\w-]+/g, '_')}.png`;
      await compartilharOuBaixarImagem(blob, nome, `Amostra ${a.codigo ?? nomeCaminhao(dados?.veiculos ?? [], a.placa)}`);
    } catch (e) {
      alert(`Não deu para gerar a imagem: ${(e as Error).message}`);
    } finally {
      setGerando(false);
    }
  }
  return (
    <div className="edicao-amostra-colheita">
      <p className="mudo">
        <small>
          {talhao} → {a.silo} · {nomeCaminhao(dados?.veiculos ?? [], a.placa)}
          {a.motorista ? ` (${a.motorista})` : ''}
          {a.responsavel ? ` · amostrada por ${a.responsavel}` : ''}
          {a.observacoes ? ` · ${a.observacoes}` : ''}
        </small>
        {podeEditarAmostras && (
          <button type="button" className="link editar-dados-amostra" aria-expanded={editandoDados} onClick={() => setEditandoDados((v) => !v)}>
            {editandoDados ? 'fechar edição' : 'editar dados da amostra'}
          </button>
        )}
      </p>
      {editandoDados && <EdicaoDadosColheita a={a} />}
      <div className="peneiras">
        {PENEIRAS.map((pen, i) => (
          <label key={pen.campo}>
            {pen.rotulo} (g)
            <CampoNumero valor={a[pen.campo]} ariaLabel={`Peneira ${pen.rotulo}`} aoSalvar={(v) => atualizarAmostraColheita(a.id, { [pen.campo]: v })} />
            <PctPeneira i={i} pct={ps ? ps.pct[i] : null} />
          </label>
        ))}
        <label>
          Seco (g) de {UMIDO_PADRAO_G} g
          <CampoNumero valor={a.pesoSecoG} ariaLabel="Peso seco" placeholder="seco (g)" aoSalvar={(v) => atualizarAmostraColheita(a.id, lancarSeco(a, v))} />
          <small className="mudo">MS {fmt(msColheita(a))} %</small>
        </label>
        <label>
          FDN lab. (% MS)
          {/* Em branco vale a FDN de referência, que aparece em cinza dentro do campo */}
          <CampoNumero
            valor={a.fdnPct ?? null}
            ariaLabel="FDN do laboratório"
            placeholder={a.fdnPct == null && pe.fdnPct != null ? fmt(pe.fdnPct, 1) : '—'}
            aoSalvar={(v) => atualizarAmostraColheita(a.id, { fdnPct: v })}
          />
          <small className="mudo">{a.fdnPct != null ? 'do laboratório' : pe.fdnPct != null ? `em branco: ${textoFonteFdn(pe, capim)}` : 'sem FDN de referência'}</small>
        </label>
      </div>
      <p className="resumo-pefdn">
        <strong>FDNfe:</strong>{' '}
        {pe.peFdn4 == null ? (
          <span className="mudo">não calculada: {faltaPeFdn(pe)}.</span>
        ) : (
          <>
            FDN {fmt(pe.fdnPct, 1)}% ({textoFonteFdn(pe, capim)}) ·{' '}
            {cfgFdn.pef !== '4' && <>&gt; 8 mm {pct(pe.pef8)} → <strong>FDNfe {fmt(pe.peFdn8, 1)}%</strong></>}
            {cfgFdn.pef === 'ambos' && ' · '}
            {cfgFdn.pef !== '8' && <>&gt; 4 mm {pct(pe.pef4)} → <strong>FDNfe {fmt(pe.peFdn4, 1)}%</strong></>}
            <span className="mudo"> da MS</span>
          </>
        )}
      </p>
      <MiniaturasFotos fotos={fotos} podeExcluir={podeExcluir} />
      {fotos.length > 0 && <p className="mudo"><small>As fotos ficam guardadas por {DIAS_FOTO} dias e depois são apagadas.</small></p>}
      <div className="acoes">
        {fotos.length < MAX_FOTOS && <BotaoFoto amostraId={a.id} vagas={MAX_FOTOS - fotos.length} />}
        <button type="button" className="primario" disabled={gerando} onClick={exportarImagem}>
          {gerando ? 'Gerando relatório…' : 'Compartilhar relatório'}
        </button>
        {podeExcluir && (
          <button
            type="button"
            className="perigo"
            onClick={() => confirm(`Excluir a amostra ${a.codigo ?? ''} do ${nomeCaminhao(dados?.veiculos ?? [], a.placa)} (${fmtSaida(a.coletadaEm)})?`) && (excluirFotosDaAmostra(a.id), excluirAmostraColheita(a.id))}
          >
            Excluir amostra
          </button>
        )}
      </div>
    </div>
  );
}
