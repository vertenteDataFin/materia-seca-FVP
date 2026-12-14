import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { amostrasPorColeta, useDados } from '../dados';
import {
  andamentoTalhao,
  cargaPesada,
  fmtSaida,
  liquidoKg,
  msColheitaPorTalhao,
  msDaCarga,
  normalizarPlaca,
  referenciaDoTalhao,
} from '../colheita';
import { msColheita, pennState } from '../amostragemColheita';
import { fmt, fmtData } from '../util';
import type { AmostraColheita, Carga, Talhao } from '../tipos';
import { peFdnDaAmostra, rotuloPeFdn, textoPeFdn, useConfigFdn } from '../fdn';
import { PercentuaisPenn } from '../PennState';
import { nomeCaminhao, veiculoDaPlaca } from '../veiculos';
import { mediaPenn } from '../relatorioSilos';

const MAX_CARGAS = 10;

/**
 * Colheita de um talhão: andamento (entregue, MS, ritmo), amostras de caminhão e cargas da balança.
 * Mesmos cálculos da página Colheita e do Painel; as tabelas abrem nas linhas do resumo do talhão.
 */
export function useColheitaTalhao(t: Talhao) {
  const dados = useDados();
  return useMemo(() => {
    if (!dados) return null;
    const cargas = dados.cargas.filter((c) => c.talhaoId === t.id);
    const amostras = dados.amostrasColheita.filter((a) => a.talhaoId === t.id); // já em ordem: mais recente primeiro
    const ref = referenciaDoTalhao(t.id, dados.coletas, amostrasPorColeta(dados.amostras), t.coletaReferenciaId);
    const msCol = msColheitaPorTalhao(dados.amostrasColheita).get(t.id) ?? null;
    const pesadas = cargas.filter(cargaPesada).sort((a, b) => b.saidaEm.localeCompare(a.saidaEm));
    const dias = [...new Set(pesadas.map((c) => c.saidaEm.slice(0, 10)))].sort();
    // duração: do primeiro ao último dia de carga, contando os dias parados
    const duracaoDias = dias.length ? Math.round((Date.parse(dias[dias.length - 1]) - Date.parse(dias[0])) / 86400000) + 1 : null;
    return {
      andamento: cargas.length ? andamentoTalhao(t, dados.cargas, ref, msCol) : null,
      pesadas,
      amostras,
      msCol,
      ref,
      dias,
      duracaoDias,
      penn: mediaPenn(amostras),
    };
  }, [dados, t]);
}

export type InfoColheitaTalhao = NonNullable<ReturnType<typeof useColheitaTalhao>>;

/** Amostras de caminhão do talhão: MS, Penn State e FDNfe de cada uma. */
export function TabelaAmostrasCaminhao({ amostras, talhao: t }: { amostras: AmostraColheita[]; talhao: Talhao }) {
  const dados = useDados();
  const cfgFdn = useConfigFdn();
  if (!amostras.length) return <p className="vazio">Sem amostras de caminhão.</p>;
  return (
    <div className="rolagem">
      <table className="tabela-cartoes lista-compacta">
        <thead>
          <tr>
            <th>Amostra</th>
            <th className="oculta-cel">Silo</th>
            <th className="n">MS %</th>
            <th className="n oculta-cel">Penn State % <small className="mudo">(19·8·4·F)</small></th>
            <th className="n th-fdnfe">{rotuloPeFdn(cfgFdn.pef)} %</th>
          </tr>
        </thead>
        <tbody>
          {amostras.map((x) => {
            const ps = pennState(x);
            const ms = msColheita(x);
            return (
              <tr key={x.id}>
                <td className="nome-talhao largo-cel">
                  <strong className="sem-quebra">{x.codigo ?? nomeCaminhao(dados?.veiculos ?? [], x.placa)}</strong>
                  <div className="mudo">
                    <small>
                      {fmtSaida(x.coletadaEm)}{x.codigo ? ` · ${nomeCaminhao(dados?.veiculos ?? [], x.placa)}` : ''}
                      {x.motorista && <span className="oculta-cel"> · {x.motorista}</span>}
                    </small>
                  </div>
                  {ps && <div className="so-cel mudo"><small>Penn State: <PercentuaisPenn pct={ps.pct} /> %</small></div>}
                </td>
                <td className="oculta-cel">{x.silo}</td>
                <td className="n" data-rotulo="MS %">{ms == null ? <span className="mudo">aguardando</span> : fmt(ms)}</td>
                <td className="n oculta-cel" data-rotulo="Penn State %">{ps ? <PercentuaisPenn pct={ps.pct} /> : '—'}</td>
                <td className="n" data-rotulo="FDNfe %">{textoPeFdn(peFdnDaAmostra(x, t.capim, cfgFdn), cfgFdn.pef) ?? <span className="mudo">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** MS entregue por dia: massa verde, MS usada (caminhões do dia ou, na falta, a amostragem de campo) e t de MS. */
export function TabelaMSPorDia({ info }: { info: InfoColheitaTalhao }) {
  const linhas = info.dias
    .map((dia) => {
      const cs = info.pesadas.filter((c) => c.saidaEm.startsWith(dia));
      let tMV = 0;
      let tMS = 0;
      let tComMS = 0;
      for (const c of cs) {
        const t = (liquidoKg(c) ?? 0) / 1000;
        tMV += t;
        const ms = msDaCarga(c, info.msCol, info.ref);
        if (ms != null) { tMS += (t * ms) / 100; tComMS += t; }
      }
      const doDia = info.msCol?.porDia.get(dia);
      return { dia, n: cs.length, tMV, ms: tComMS ? (tMS / tComMS) * 100 : null, tMS: tComMS ? tMS : null, fonte: doDia ? `${doDia.n} amostra${doDia.n === 1 ? '' : 's'} do dia` : 'campo' };
    })
    .reverse();
  return (
    <div className="rolagem">
      <table className="tabela-cartoes lista-compacta">
        <thead>
          <tr>
            <th>Dia</th>
            <th className="n">MN t</th>
            <th className="n">MS %</th>
            <th className="n">MS t</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.dia}>
              <td className="nome-talhao largo-cel">
                <strong>{fmtData(l.dia)}</strong> <span className="mudo"><small>{l.n} carga{l.n === 1 ? '' : 's'} · MS: {l.fonte}</small></span>
              </td>
              <td className="n" data-rotulo="MN t">{fmt(l.tMV, 1)}</td>
              <td className="n" data-rotulo="MS %">{fmt(l.ms, 1)}</td>
              <td className="n" data-rotulo="MS t"><strong>{fmt(l.tMS, 1)}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Líquido total por caminhão (todas as cargas pesadas do talhão), do maior para o menor. */
export function TabelaPorCaminhao({ pesadas }: { pesadas: Carga[] }) {
  const dados = useDados();
  const grupos = new Map<string, { placa: string; numero: number | null; n: number; t: number; motoristas: Set<string> }>();
  for (const c of pesadas) {
    const placa = normalizarPlaca(c.placa);
    const g = grupos.get(placa) ?? { placa, numero: veiculoDaPlaca(dados?.veiculos ?? [], placa)?.numero ?? null, n: 0, t: 0, motoristas: new Set<string>() };
    g.n++;
    g.t += (liquidoKg(c) ?? 0) / 1000;
    if (c.motorista) g.motoristas.add(c.motorista);
    grupos.set(placa, g);
  }
  const porCaminhao = [...grupos.values()].sort((x, y) => y.t - x.t).map((g) => ({ ...g, motoristas: [...g.motoristas].join(', ') }));
  const totalT = porCaminhao.reduce((s, g) => s + g.t, 0);
  if (!porCaminhao.length) return null;
  return (
    <div className="rolagem">
      <table className="tabela-cartoes lista-compacta">
        <thead>
          <tr>
            <th>Caminhão</th>
            <th className="n">Cargas</th>
            <th className="n oculta-cel">Média t</th>
            <th className="n">Líquido t</th>
          </tr>
        </thead>
        <tbody>
          {porCaminhao.map((k) => (
            <tr key={k.placa}>
              <td className="nome-talhao largo-cel">
                <strong className="sem-quebra">{k.numero != null ? `${k.numero} · ` : ''}{k.placa || 'sem placa'}</strong>
                {k.motoristas && <span className="mudo"><small> · {k.motoristas}</small></span>}
              </td>
              <td className="n" data-rotulo="Cargas">{k.n}</td>
              <td className="n oculta-cel" data-rotulo="Média t">{fmt(k.t / k.n, 2)}</td>
              <td className="n" data-rotulo="Líquido t"><strong>{fmt(k.t, 2)}</strong> <small className="mudo">{fmt((k.t / totalT) * 100, 0)}%</small></td>
            </tr>
          ))}
          <tr className="linha-total">
            <td className="nome-talhao largo-cel"><strong>Total</strong></td>
            <td className="n" data-rotulo="Cargas"><strong>{pesadas.length}</strong></td>
            <td className="n oculta-cel" data-rotulo="Média t">{fmt(totalT / pesadas.length, 2)}</td>
            <td className="n" data-rotulo="Líquido t"><strong>{fmt(totalT, 2)}</strong></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** As cargas mais recentes da balança do talhão. */
export function TabelaCargas({ pesadas }: { pesadas: Carga[] }) {
  if (!pesadas.length) return null;
  return (
    <>
      <div className="rolagem">
        <table className="tabela-cartoes lista-compacta">
          <thead>
            <tr>
              <th>Romaneio</th>
              <th>Pesagem</th>
              <th className="oculta-cel">Caminhão</th>
              <th className="oculta-cel">Silo</th>
              <th className="n">Líquido t</th>
            </tr>
          </thead>
          <tbody>
            {pesadas.slice(0, MAX_CARGAS).map((c) => (
              <tr key={c.id}>
                <td className="nome-talhao largo-cel"><strong>{c.romaneio || '—'}</strong></td>
                <td>{fmtSaida(c.saidaEm)}</td>
                <td className="oculta-cel">{c.placa || '—'}{c.motorista ? <span className="mudo"><small> · {c.motorista}</small></span> : null}</td>
                <td className="oculta-cel">{c.silo || '—'}</td>
                <td className="n">{fmt((liquidoKg(c) ?? 0) / 1000, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pesadas.length > MAX_CARGAS && (
        <p className="mudo"><small>Mostrando as {MAX_CARGAS} mais recentes de {pesadas.length}. <Link to="/colheita">Ver todas na Colheita →</Link></small></p>
      )}
    </>
  );
}
