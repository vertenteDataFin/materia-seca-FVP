import { useEffect, useRef, useState } from 'react';
import { sincronizarCargas, useDados } from '../dados';
import { completarSilos, lerArquivoAgro, planoAgro, type CampoMudado, type Correcao, type LinhaAgro } from '../sincronizarAgro';
import { sugerirTalhao } from '../relatorioBalanca';
import { fmtSaida, liquidoKg, normalizarPlaca } from '../colheita';
import { motoristaNaData, veiculoDaCarga } from '../veiculos';
import { nomeComSigla } from '../MapaTalhoes';
import { Icone } from '../Icone';
import { fmt, fmtData } from '../util';
import type { Carga, Novo } from '../tipos';

const NAO = '';

/**
 * Refaz as cargas do app pelo relatório de lançamentos da colheita do Agro 1 (um ou mais .xlsx, um por talhão).
 * Mostra antes o que muda: cargas a corrigir (talhão, data, peso, silo), a incluir e a excluir no período dos relatórios.
 */
export default function SincronizarAgro({ arquivos, aoFechar }: { arquivos: File[]; aoFechar: () => void }) {
  const dados = useDados();
  // arquivos escolhidos no botão da Colheita: lê ao abrir e a cada nova escolha
  const lidos = useRef<File[] | null>(null);
  useEffect(() => {
    if (!dados || lidos.current === arquivos) return;
    lidos.current = arquivos;
    void ler(arquivos);
  });
  const [nomes, setNomes] = useState<string[]>([]);
  const [linhas, setLinhas] = useState<LinhaAgro[] | null>(null);
  const [origens, setOrigens] = useState<Record<string, string>>({});
  // talhão do Agro dividido por data (ex.: PD - TALHAO 18 até 01/12 no 18A, a partir de 14/12 no 18A-4)
  const [divisoes, setDivisoes] = useState<Record<string, { aPartir: string; talhaoId: string }>>({});
  const [erro, setErro] = useState('');
  const [lendo, setLendo] = useState(false);
  const [feito, setFeito] = useState('');
  // ajustes à mão, carga a carga: talhão escolhido e mudanças que não entram (corrigir), cargas que não entram (incluir) e que ficam (excluir)
  const [ajCorr, setAjCorr] = useState<Record<string, { talhaoId?: string; manter?: CampoMudado[] }>>({});
  const [naoIncluir, setNaoIncluir] = useState<Set<string>>(new Set());
  const [talhaoInc, setTalhaoInc] = useState<Record<string, string>>({});
  const [manterExcl, setManterExcl] = useState<Set<string>>(new Set());

  if (!dados) return null;
  const talhoes = dados.talhoes;
  const nomeTalhao = (id: string) => {
    const t = talhoes.find((x) => x.id === id);
    return t ? nomeComSigla(t.nome, t.fazenda) : 'talhão removido';
  };
  const talhaoDe = (l: LinhaAgro): string | undefined => {
    const d = divisoes[l.talhaoAgro];
    return (d && l.dia >= d.aPartir ? d.talhaoId : origens[l.talhaoAgro]) || undefined;
  };
  // romaneio numerado por produtor: a fazenda do talhão (Pedra, Confinamento...)
  const produtorDe = (id: string) => talhoes.find((x) => x.id === id)?.fazenda?.trim().toLowerCase() || undefined;
  const plano = linhas ? planoAgro(linhas, dados.cargas, talhaoDe, produtorDe) : null;
  const chaveL = (l: LinhaAgro) => `${l.talhaoAgro}|${l.romaneio}|${l.dia}`;
  const talhaoIncluir = (l: LinhaAgro) => talhaoInc[chaveL(l)] || talhaoDe(l)!;
  // o que vai ser gravado, com os ajustes feitos à mão
  const fin = plano
    ? {
        corrigir: plano.corrigir.map((k) => ajustarCorrecao(k, ajCorr[k.carga.id])).filter((k) => k.mudou.length > 0),
        incluir: plano.incluir.filter((l) => !naoIncluir.has(chaveL(l))),
        excluir: plano.excluir.filter((c) => !manterExcl.has(c.id)),
      }
    : null;
  const ajustesFeitos = Object.keys(ajCorr).length > 0 || naoIncluir.size > 0 || Object.keys(talhaoInc).length > 0 || manterExcl.size > 0;

  async function ler(fs: File[]) {
    setErro('');
    setFeito('');
    setLendo(true);
    try {
      const todas: LinhaAgro[] = [];
      for (const f of fs) {
        const ls = await lerArquivoAgro(f);
        if (!ls.length) throw new Error(`Nenhum romaneio em ${f.name}.`);
        todas.push(...ls);
      }
      const vistos = new Set<string>();
      const unicas = todas.filter((l) => {
        // o mesmo arquivo escolhido duas vezes; o mesmo nº em outro talhão (outro produtor) é outra carga
        const k = `${l.talhaoAgro}|${l.romaneio}|${l.dia}|${l.placa}`;
        if (vistos.has(k)) return false;
        vistos.add(k);
        return true;
      });
      setNomes(fs.map((f) => f.name));
      setLinhas(completarSilos(unicas));
      const inicial: Record<string, string> = {};
      for (const l of unicas) if (!(l.talhaoAgro in inicial)) inicial[l.talhaoAgro] = sugerirTalhao(l.textoTalhao, talhoes)?.talhaoId ?? NAO;
      setOrigens(inicial);
      setDivisoes({});
      setAjCorr({});
      setNaoIncluir(new Set());
      setTalhaoInc({});
      setManterExcl(new Set());
    } catch (e) {
      setLinhas(null);
      setErro(`Não foi possível ler: ${(e as Error).message}`);
    } finally {
      setLendo(false);
    }
  }

  function aplicar() {
    if (!plano || !fin) return;
    const n = fin.corrigir.length + fin.incluir.length + fin.excluir.length;
    if (!n) return;
    if (
      !confirm(
        `Importar o relatório do Agro 1 de ${fmtData(plano.de)} a ${fmtData(plano.ate)}?\n\n` +
          `${fin.corrigir.length} corrigida(s), ${fin.incluir.length} incluída(s) e ${fin.excluir.length} excluída(s). ` +
          'Muda em todos os relatórios (colheita, silos, frete).',
      )
    )
      return;
    const incluir: Novo<Carga>[] = fin.incluir.map((l) => {
      const v = veiculoDaCarga(dados!.veiculos, l.placa, '');
      const motorista = (v && motoristaNaData(v, l.pesadoEm)) || l.motoristaRelatorio;
      return {
        talhaoId: talhaoIncluir(l),
        saidaEm: l.pesadoEm,
        placa: v ? normalizarPlaca(v.placa) : l.placa,
        ...(motorista ? { motorista } : {}),
        ...(l.silo ? { silo: l.silo } : {}),
        pesoBrutoKg: l.totalKg,
        taraKg: l.taraKg,
        pesadoEm: new Date(l.pesadoEm).toISOString(),
        romaneio: l.romaneio,
        observacoes: `Agro 1: ${l.talhaoAgro}`,
      };
    });
    sincronizarCargas(
      { excluir: fin.excluir.map((c) => c.id), corrigir: fin.corrigir.map((c) => ({ id: c.carga.id, campos: c.campos })), incluir },
      `importou o relatório do Agro 1 de ${fmtData(plano.de)} a ${fmtData(plano.ate)} (${nomes.join(', ')}): ${fin.corrigir.length} corrigida(s), ${fin.incluir.length} incluída(s), ${fin.excluir.length} excluída(s)${ajustesFeitos ? ' (com ajustes à mão)' : ''}`,
    );
    setFeito(`Pronto: ${fin.corrigir.length} carga(s) corrigida(s), ${fin.incluir.length} incluída(s) e ${fin.excluir.length} excluída(s). O app agora segue o Agro 1 de ${fmtData(plano.de)} a ${fmtData(plano.ate)}.`);
    setLinhas(null);
  }

  // Totais por talhão do app: como está e como fica (no período dos relatórios)
  const totais = (() => {
    if (!plano || !fin || !linhas) return [];
    const noPeriodo = dados.cargas.filter((c) => liquidoKg(c) != null && c.saidaEm.slice(0, 10) >= plano.de && c.saidaEm.slice(0, 10) <= plano.ate);
    const m = new Map<string, { antes: number; nAntes: number; depois: number; nDepois: number }>();
    const g = (id: string) => m.get(id) ?? (m.set(id, { antes: 0, nAntes: 0, depois: 0, nDepois: 0 }), m.get(id)!);
    for (const c of noPeriodo) { const x = g(c.talhaoId); x.antes += liquidoKg(c)! / 1000; x.nAntes++; }
    const excl = new Set(fin.excluir.map((c) => c.id));
    const corr = new Map(fin.corrigir.map((c) => [c.carga.id, c]));
    for (const c of noPeriodo) {
      if (excl.has(c.id)) continue;
      const k = corr.get(c.id);
      const id = k?.campos.talhaoId ?? c.talhaoId;
      const kg = k?.campos.pesoBrutoKg != null ? k.campos.pesoBrutoKg - (k.campos.taraKg ?? 0) : liquidoKg(c)!;
      const x = g(id); x.depois += kg / 1000; x.nDepois++;
    }
    for (const l of fin.incluir) { const x = g(talhaoIncluir(l)); x.depois += (l.totalKg - l.taraKg) / 1000; x.nDepois++; }
    return [...m.entries()].map(([id, x]) => ({ id, ...x })).sort((a, b) => nomeTalhao(a.id).localeCompare(nomeTalhao(b.id), 'pt-BR', { numeric: true }));
  })();
  // Possível pesagem repetida: mesmo caminhão, dia, peso cheio e tara de outro romaneio (o Agro 1 manda; só avisa)
  const gemea = (l: LinhaAgro) =>
    linhas?.find((x) => x !== l && x.romaneio !== l.romaneio && x.placa === l.placa && x.dia === l.dia && x.totalKg === l.totalKg && x.taraKg === l.taraKg);
  // depósito que o app não entendeu como trincheira: o silo dessas cargas não muda
  const depositosDesconhecidos = linhas ? [...new Set(linhas.filter((l) => !l.silo && l.deposito).map((l) => l.deposito))] : [];
  const repetidas = plano ? plano.incluir.filter((l) => gemea(l)).length : 0;
  const origensLista = linhas ? [...new Set(linhas.map((l) => l.talhaoAgro))] : [];
  const nada = fin && !fin.corrigir.length && !fin.incluir.length && !fin.excluir.length;

  return (
    <div className="cartao importar-balanca sincronizar-agro">
      <div className="cabecalho-cartao">
        <h2><Icone nome="balanca" /> Importar relatório do Agro 1</h2>
        <button type="button" className="icone-acao" aria-label="Fechar" title="Fechar" onClick={aoFechar}><Icone nome="fechar" /></button>
      </div>
      <p className="dica">
        Para outro relatório, use de novo o botão Importar relatório do Agro 1. Cada carga do app é
        conferida pelo romaneio: talhão, data, peso e silo passam a ser os do Agro 1; as que faltam entram e as que o Agro 1 não tem, no
        mesmo período e nos talhões dos relatórios, saem (os outros talhões não mudam). Motorista, MS e observações das cargas que ficam não mudam. Nada é gravado antes de você conferir e confirmar.
      </p>
      {lendo && <p className="mudo">Lendo…</p>}
      {erro && <p className="erro">{erro}</p>}
      {feito && <p className="ok">{feito}</p>}

      {linhas && plano && fin && (
        <>
          <p className="resumo-importacao">
            <strong>{nomes.join(', ')}</strong>: {linhas.length} romaneio(s) de {fmtData(plano.de)} a {fmtData(plano.ate)} · {plano.iguais} iguais no app ·{' '}
            <strong>{fin.corrigir.length} a corrigir · {fin.incluir.length} a incluir · {fin.excluir.length} a excluir</strong>
            {ajustesFeitos && <> · <span className="mudo">com ajustes à mão</span> <button type="button" className="link" onClick={() => { setAjCorr({}); setNaoIncluir(new Set()); setTalhaoInc({}); setManterExcl(new Set()); }}>desfazer ajustes</button></>}
            {plano.semTalhao.length > 0 && <span className="erro"> · {plano.semTalhao.length} sem talhão no app (ficam de fora)</span>}
            {depositosDesconhecidos.length > 0 && (
              <span className="erro">
                {' '}· depósito não reconhecido como trincheira: {depositosDesconhecidos.map((d) => `"${d}"`).join(', ')}. O silo dessas cargas não muda: confira o silo delas na lista de cargas
              </span>
            )}
            {repetidas > 0 && (
              <span className="erro"> · {repetidas} a incluir com mesmo caminhão, dia, peso cheio e tara de outro romaneio: possível pesagem repetida, confira no papel da balança</span>
            )}
          </p>

          <div className="origens">
            <h3>Talhão do Agro 1 → talhão do app</h3>
            {origensLista.map((o) => {
              const ls = linhas.filter((l) => l.talhaoAgro === o);
              const d = divisoes[o];
              const diasO = [...new Set(ls.map((l) => l.dia))].sort();
              const opcoes = talhoes.map((t) => <option key={t.id} value={t.id}>{nomeComSigla(t.nome, t.fazenda)}</option>);
              const nAte = d ? ls.filter((l) => l.dia < d.aPartir).length : ls.length;
              const nDepois = ls.length - nAte;
              const ultimoAntes = d ? diasO.filter((x) => x < d.aPartir).at(-1) : undefined;
              const cargas = (n: number) => `${n} carga${n === 1 ? '' : 's'}`;
              return (
                <div key={o} className="origem-agro">
                  <label className="origem">
                    <span>
                      <code className="codigo">{o}</code>{' '}
                      <small className="mudo">({d ? `${cargas(nAte)}, até ${ultimoAntes ? fmtData(ultimoAntes) : '—'}` : cargas(ls.length)})</small>
                    </span>
                    <select value={origens[o] ?? NAO} onChange={(e) => setOrigens({ ...origens, [o]: e.target.value })}>
                      <option value={NAO}>— não está no app —</option>
                      {opcoes}
                    </select>
                  </label>
                  {d ? (
                    <label className="origem divisao-agro">
                      <span>
                        a partir de{' '}
                        <select value={d.aPartir} onChange={(e) => setDivisoes({ ...divisoes, [o]: { ...d, aPartir: e.target.value } })}>
                          {diasO.slice(1).map((x) => <option key={x} value={x}>{fmtData(x)}</option>)}
                        </select>{' '}
                        <small className="mudo">({cargas(nDepois)})</small>{' '}
                        <button type="button" className="link" onClick={() => { const r = { ...divisoes }; delete r[o]; setDivisoes(r); }}>tirar divisão</button>
                      </span>
                      <select value={d.talhaoId} onChange={(e) => setDivisoes({ ...divisoes, [o]: { ...d, talhaoId: e.target.value } })}>
                        <option value={NAO}>— escolha o talhão —</option>
                        {opcoes}
                      </select>
                    </label>
                  ) : (
                    diasO.length > 1 && (
                      <button type="button" className="link" onClick={() => setDivisoes({ ...divisoes, [o]: { aPartir: diaDepoisDoIntervalo(diasO), talhaoId: NAO } })}>
                        dividir por data (parte das cargas em outro talhão)
                      </button>
                    )
                  )}
                </div>
              );
            })}
            {origensLista.some((o) => !origens[o] || (divisoes[o] && !divisoes[o].talhaoId)) && (
              <p className="dica">Talhão que não está no app: cadastre-o em Talhões e escolha o arquivo de novo, ou as cargas dele ficam de fora.</p>
            )}
          </div>

          {totais.length > 0 && (
            <div className="rolagem">
              <table className="tabela-cartoes lista-compacta tabela-agro-totais">
                <thead>
                  <tr><th>Talhão no app</th><th className="n">Hoje</th><th className="n">Depois</th><th className="n">Diferença</th></tr>
                </thead>
                <tbody>
                  {totais.map((x) => (
                    <tr key={x.id}>
                      <td>{nomeTalhao(x.id)}</td>
                      <td className="n">{x.nAntes} · {fmt(x.antes, 2)} t</td>
                      <td className="n"><strong>{x.nDepois} · {fmt(x.depois, 2)} t</strong></td>
                      <td className="n">{x.nDepois - x.nAntes >= 0 ? '+' : ''}{x.nDepois - x.nAntes} · {x.depois - x.antes >= 0 ? '+' : ''}{fmt(x.depois - x.antes, 2)} t</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {plano.excluir.length > 0 && (
            <Lista titulo={`Excluir do app (${plano.excluir.length}): cargas que estão no app, mas não no Agro 1`} n={plano.excluir.length}>
              {plano.excluir.map((c) => (
                <tr key={c.id} className={manterExcl.has(c.id) ? 'ignorada' : ''}>
                  <td>
                    <label className="marca-agro" title="Desmarque para manter esta carga no app">
                      <input type="checkbox" checked={!manterExcl.has(c.id)} onChange={(e) => setManterExcl(alternado(manterExcl, c.id, !e.target.checked))} />
                      <strong>{c.romaneio ?? '—'}</strong>
                    </label>
                    {manterExcl.has(c.id) && <small className="mudo bloco">fica no app</small>}
                  </td>
                  <td>{fmtSaida(c.saidaEm)}</td>
                  <td>{normalizarPlaca(c.placa) || '—'}</td>
                  <td>{nomeTalhao(c.talhaoId)}</td>
                  <td className="n">{fmt((liquidoKg(c) ?? 0) / 1000, 2)}</td>
                </tr>
              ))}
            </Lista>
          )}
          {plano.corrigir.length > 0 && (
            <Lista titulo={`Corrigir no app (${plano.corrigir.length}): mesmo romaneio, com dados diferentes do Agro 1`} coluna="O que muda" n={plano.corrigir.length}>
              {plano.corrigir.map((k) => {
                const a = ajCorr[k.carga.id] ?? {};
                const final = ajustarCorrecao(k, a);
                const talhaoFinal = final.campos.talhaoId ?? k.carga.talhaoId;
                const muda = (m: CampoMudado, aplicar: boolean) => {
                  const manter = new Set(a.manter ?? []);
                  if (aplicar) manter.delete(m);
                  else manter.add(m);
                  setAjCorr(semVazio({ ...ajCorr, [k.carga.id]: { ...a, manter: [...manter] } }));
                };
                return (
                  <tr key={k.carga.id} className={final.mudou.length ? '' : 'ignorada'}>
                    <td><strong>{k.linha.romaneio}</strong>{!final.mudou.length && <small className="mudo bloco">fica como está</small>}</td>
                    <td>{fmtSaida(k.linha.pesadoEm)}</td>
                    <td>{k.linha.placa || '—'}</td>
                    <td className="ajustes-agro">
                      <label className="talhao-agro">
                        <small>talhão{k.mudou.includes('talhão') ? `: ${nomeTalhao(k.carga.talhaoId)} →` : ''}</small>
                        <select
                          value={talhaoFinal}
                          onChange={(e) => setAjCorr(semVazio({ ...ajCorr, [k.carga.id]: { ...a, talhaoId: e.target.value === (k.campos.talhaoId ?? k.carga.talhaoId) ? undefined : e.target.value } }))}
                        >
                          {talhoes.map((t) => (
                            <option key={t.id} value={t.id}>
                              {nomeComSigla(t.nome, t.fazenda)}{t.id === k.carga.talhaoId ? ' (o de hoje no app)' : t.id === k.campos.talhaoId ? ' (o do Agro 1)' : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                      {k.mudou.filter((m) => m !== 'talhão').map((m) => (
                        <label key={m} className="marca-agro">
                          <input type="checkbox" checked={!(a.manter ?? []).includes(m)} onChange={(e) => muda(m, e.target.checked)} />
                          <small>
                            {m === 'data' && <>data: {fmtData(k.carga.saidaEm.slice(0, 10))} → <strong>{fmtData(k.linha.dia)}</strong></>}
                            {m === 'peso' && <>peso: {fmt((liquidoKg(k.carga) ?? 0) / 1000, 2)} → <strong>{fmt((k.linha.totalKg - k.linha.taraKg) / 1000, 2)} t</strong></>}
                            {m === 'silo' && <>silo: {k.carga.silo || '—'} → <strong>{k.campos.silo}</strong></>}
                          </small>
                        </label>
                      ))}
                    </td>
                    <td className="n">{fmt((final.campos.pesoBrutoKg != null ? final.campos.pesoBrutoKg - (final.campos.taraKg ?? 0) : liquidoKg(k.carga) ?? 0) / 1000, 2)}</td>
                  </tr>
                );
              })}
            </Lista>
          )}
          {plano.incluir.length > 0 && (
            <Lista titulo={`Incluir no app (${plano.incluir.length}): cargas que estão no Agro 1 e faltam no app`} n={plano.incluir.length}>
              {plano.incluir.map((l) => (
                <tr key={chaveL(l)} className={naoIncluir.has(chaveL(l)) ? 'ignorada' : ''}>
                  <td>
                    <label className="marca-agro" title="Desmarque para não incluir esta carga (ex.: pesagem repetida)">
                      <input type="checkbox" checked={!naoIncluir.has(chaveL(l))} onChange={(e) => setNaoIncluir(alternado(naoIncluir, chaveL(l), !e.target.checked))} />
                      <strong>{l.romaneio}</strong>
                    </label>
                    {gemea(l) && <> <span className="selo selo-alto" title="Mesmo caminhão, dia, peso cheio e tara: possível pesagem repetida">igual ao {gemea(l)!.romaneio}</span></>}
                  </td>
                  <td>{fmtSaida(l.pesadoEm)}</td>
                  <td>{l.placa || '—'}</td>
                  <td>
                    <select className="talhao-agro" value={talhaoIncluir(l)} disabled={naoIncluir.has(chaveL(l))} onChange={(e) => { const r = { ...talhaoInc }; if (e.target.value === talhaoDe(l)) delete r[chaveL(l)]; else r[chaveL(l)] = e.target.value; setTalhaoInc(r); }}>
                      {talhoes.map((t) => <option key={t.id} value={t.id}>{nomeComSigla(t.nome, t.fazenda)}</option>)}
                    </select>
                  </td>
                  <td className="n">{fmt((l.totalKg - l.taraKg) / 1000, 2)}</td>
                </tr>
              ))}
            </Lista>
          )}

          <div className="acoes">
            <button type="button" className="primario" disabled={!!nada} onClick={aplicar}>
              <Icone nome="ok" /> {nada ? 'O app já está igual ao Agro 1' : 'Aplicar no app'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Dia que começa depois do maior intervalo sem carga (ex.: 28/11 a 01/12 e depois 14/12 → 14/12): sugestão para dividir. */
function diaDepoisDoIntervalo(dias: string[]): string {
  const ms = (d: string) => Date.parse(`${d}T12:00:00Z`);
  let i = 1;
  for (let k = 2; k < dias.length; k++) if (ms(dias[k]) - ms(dias[k - 1]) > ms(dias[i]) - ms(dias[i - 1])) i = k;
  return dias[i];
}

/** Lista recolhível; abre sozinha quando é curta. */
function Lista({ titulo, coluna = 'Talhão', n, children }: { titulo: string; coluna?: string; n: number; children: React.ReactNode }) {
  return (
    <details className="lista-agro" open={n <= 40}>
      <summary><strong>{titulo}</strong></summary>
      <div className="rolagem">
        <table className="tabela-cartoes lista-compacta tabela-balanca">
          <thead>
            <tr><th>Romaneio</th><th>Pesagem</th><th>Caminhão</th><th>{coluna}</th><th className="n">Líquido t</th></tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </details>
  );
}

const CAMPOS_DO: Record<CampoMudado, (keyof Correcao['campos'])[]> = {
  talhão: ['talhaoId'],
  data: ['saidaEm', 'pesadoEm'],
  peso: ['pesoBrutoKg', 'taraKg'],
  silo: ['silo'],
};

/** Correção com os ajustes à mão: outro talhão escolhido e as mudanças que não entram (ficam como estão no app). */
export function ajustarCorrecao(k: Correcao, a?: { talhaoId?: string; manter?: CampoMudado[] }): Correcao {
  if (!a) return k;
  const campos = { ...k.campos };
  let mudou = [...k.mudou];
  for (const m of a.manter ?? []) {
    for (const c of CAMPOS_DO[m]) delete campos[c];
    mudou = mudou.filter((x) => x !== m);
  }
  if (a.talhaoId) {
    mudou = mudou.filter((x) => x !== 'talhão');
    delete campos.talhaoId;
    if (a.talhaoId !== k.carga.talhaoId) {
      campos.talhaoId = a.talhaoId;
      mudou.unshift('talhão');
    }
  }
  return { ...k, campos, mudou };
}

/** Tira do mapa os ajustes vazios (sem talhão escolhido e sem mudança mantida). */
function semVazio<T extends { talhaoId?: string; manter?: CampoMudado[] }>(m: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v.talhaoId || v.manter?.length));
}

function alternado(s: Set<string>, k: string, ligado: boolean): Set<string> {
  const n = new Set(s);
  if (ligado) n.add(k);
  else n.delete(k);
  return n;
}
