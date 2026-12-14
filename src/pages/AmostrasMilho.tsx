import { EdicaoDadosMilho } from '../EdicaoDadosAmostra';
import { Fragment, useState } from 'react';
import { atualizarAmostraMilho, excluirAmostraMilho, useDados } from '../dados';
import { granulometriaMilho, lancarSecoMilho, msMilho, PENEIRAS_MILHO, UMIDO_PADRAO_MILHO_G } from '../milhoReidratado';
import { fmtSaida } from '../colheita';
import { CampoNumero } from '../components';
import { usePermissoes } from '../permissoes';
import type { AmostraMilho } from '../tipos';
import { LegendaMilho, MetasMilho, MSMilho, PctPeneiraMilho } from '../MetasMilho';
import { gerarImagemAmostraMilho } from '../imagemAmostraMilho';
import { compartilharOuBaixarImagem } from '../imagemAmostraColheita';
import { BotaoFoto, MAX_FOTOS, MiniaturasFotos } from '../FotosAmostraMilho';
import { DIAS_FOTO, excluirFotosDaAmostra, imagemDaFoto, useFotosMilho } from '../fotosMilho';
import GraficoMSMilho from '../GraficoMSMilho';
import { fmtData } from '../util';

const LIMITE = 40;

/** Milho reidratado: silo, MS e granulometria de cada amostra. Toque numa linha para completar ou corrigir. */
export default function AmostrasMilhoCard({ destaque }: { destaque: string | null }) {
  const dados = useDados();
  const { podeExcluir } = usePermissoes();
  const [aberta, setAberta] = useState<string | null>(destaque);
  const [diaEscolhido, setDia] = useState<string | null>(null);
  if (!dados || !dados.amostrasMilho.length) return null;
  // Um dia por vez (como na amostragem de colheita): o escolhido; senão o da amostra em destaque; senão o mais recente.
  const porDia = new Map<string, number>();
  for (const a of dados.amostrasMilho) porDia.set(a.coletadaEm.slice(0, 10), (porDia.get(a.coletadaEm.slice(0, 10)) ?? 0) + 1);
  const dias = [...porDia.keys()].sort().reverse();
  const doDestaque = dados.amostrasMilho.find((a) => a.id === destaque)?.coletadaEm.slice(0, 10);
  const dia = diaEscolhido && porDia.has(diaEscolhido) ? diaEscolhido : doDestaque ?? dias[0];
  const lista = dados.amostrasMilho
    .filter((a) => a.coletadaEm.startsWith(dia))
    .sort((a, b) => b.coletadaEm.localeCompare(a.coletadaEm))
    .slice(0, LIMITE);

  return (
    <div className="cartao amostras-colheita">
      <div className="cabecalho-cartao">
        <h2>Milho reidratado</h2>
        <select value={dia} onChange={(e) => { setDia(e.target.value); setAberta(null); }} aria-label="Dia das amostras">
          {dias.map((d) => (
            <option key={d} value={d}>{fmtData(d)} ({porDia.get(d)})</option>
          ))}
        </select>
      </div>
      <GraficoMSMilho amostras={dados.amostrasMilho} />
      <p className="dica"><LegendaMilho /></p>
      <div className="rolagem">
        {/* lista como a de campo: no celular, as metas vão numa linha embaixo da amostra; MS à direita */}
        <table className="tabela-cartoes lista-compacta tabela-amostras-colheita">
          <thead>
            <tr>
              <th>Amostra</th>
              <th className="oculta-cel">Silo</th>
              <th className="n col-ms-amostra">MS %</th>
              <th className="n col-penn oculta-cel">Metas <small className="mudo">(6 · 3,25+2 · 1,25+F)</small></th>
            </tr>
          </thead>
          <tbody>
            {lista.map((a) => {
              const ms = msMilho(a);
              const g = granulometriaMilho(a);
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
                      <strong>{a.codigo ?? a.silo}</strong> <span className="mudo"><small>{fmtSaida(a.coletadaEm)}</small></span>
                      <div className="mudo so-cel"><small>{a.silo}</small></div>
                      {g && (
                        <div className="so-cel linha-penn">
                          <MetasMilho g={g} />
                        </div>
                      )}
                    </td>
                    <td className="oculta-cel">{a.silo}</td>
                    <td className="n col-ms-amostra" data-rotulo="MS %"><MSMilho ms={ms} /></td>
                    <td className="n col-penn oculta-cel" data-rotulo="Metas">{g ? <MetasMilho g={g} /> : <span className="mudo">—</span>}</td>
                  </tr>
                  {aberta === a.id && (
                    <tr className="linha-edicao-amostra">
                      <td colSpan={4}>
                        <EdicaoAmostraMilho a={a} podeExcluir={podeExcluir} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {(porDia.get(dia) ?? 0) > LIMITE && <p className="dica">Mostrando as {LIMITE} mais recentes do dia.</p>}
    </div>
  );
}

function EdicaoAmostraMilho({ a, podeExcluir }: { a: AmostraMilho; podeExcluir: boolean }) {
  const g = granulometriaMilho(a);
  const [gerando, setGerando] = useState(false);
  const { podeEditarAmostras } = usePermissoes();
  const [editandoDados, setEditandoDados] = useState(false);
  // Fotos gravadas (ficam 7 dias): baixadas só quando a amostra é aberta.
  const fotos = useFotosMilho(a.id) ?? [];
  async function exportarImagem() {
    setGerando(true);
    try {
      const imagens = await Promise.all(fotos.slice(0, MAX_FOTOS).map((f) => imagemDaFoto(f.dataUrl)));
      const blob = await gerarImagemAmostraMilho(a, imagens);
      const nome = `milho-${(a.codigo ?? a.silo).replace(/[^\w-]+/g, '_')}.png`;
      await compartilharOuBaixarImagem(blob, nome, `Milho reidratado ${a.codigo ?? a.silo}`);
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
          {a.silo}
          {a.responsavel ? ` · amostrada por ${a.responsavel}` : ''}
          {a.observacoes ? ` · ${a.observacoes}` : ''}
        </small>
        {podeEditarAmostras && (
          <button type="button" className="link editar-dados-amostra" aria-expanded={editandoDados} onClick={() => setEditandoDados((v) => !v)}>
            {editandoDados ? 'fechar edição' : 'editar dados da amostra'}
          </button>
        )}
      </p>
      {editandoDados && <EdicaoDadosMilho a={a} />}
      <div className="peneiras">
        {PENEIRAS_MILHO.map((pen, i) => (
          <label key={pen.campo}>
            {pen.rotulo} (g)
            <CampoNumero valor={a[pen.campo]} ariaLabel={`Peneira ${pen.rotulo}`} aoSalvar={(v) => atualizarAmostraMilho(a.id, { [pen.campo]: v })} />
            <PctPeneiraMilho i={i} pct={g ? g.pct[i] : null} />
          </label>
        ))}
        <label>
          Seco (g) de {a.pesoUmidoG ?? UMIDO_PADRAO_MILHO_G} g
          <CampoNumero valor={a.pesoSecoG} ariaLabel="Peso seco" placeholder="seco (g)" aoSalvar={(v) => atualizarAmostraMilho(a.id, lancarSecoMilho(a, v))} />
          <small className="mudo">MS {msMilho(a) == null ? '—' : <MSMilho ms={msMilho(a)} />}</small>
        </label>
      </div>
      {(g || msMilho(a) != null) && (
        <p className="resumo-pefdn">
          <strong>Metas:</strong> {g && <MetasMilho g={g} />}
          {msMilho(a) != null && <>{g && <span className="mudo"> · </span>}<span className="mudo">MS </span><MSMilho ms={msMilho(a)} comMeta /></>}
        </p>
      )}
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
            onClick={() => confirm(`Excluir a amostra ${a.codigo ?? ''} de milho reidratado (${a.silo}, ${fmtSaida(a.coletadaEm)})?`) && (excluirFotosDaAmostra(a.id), excluirAmostraMilho(a.id))}
          >
            Excluir amostra
          </button>
        )}
      </div>
    </div>
  );
}
