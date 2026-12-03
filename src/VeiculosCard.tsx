import { Fragment, useState, type FormEvent } from 'react';
import { adicionarVeiculo, atualizarVeiculo, excluirVeiculo, useDados } from './dados';
import { normalizarPlaca } from './colheita';
import { acertarMotoristas, editarSubstituicao, incluirMotorista, placaValida, proximoNumero, substituicaoNaData, textoPeriodo, veiculoDaPlaca } from './veiculos';
import { fmtData, hoje } from './util';
import { usePermissoes } from './permissoes';
import { Icone } from './Icone';
import type { Substituicao, Veiculo } from './tipos';

/**
 * Colheita → Veículos da colheita: motorista e placa de cada caminhão. Todos veem; só quem cadastra
 * veículos (GESTORES_VEICULOS) inclui, edita e remove. A Colheita usa esta lista ao registrar a carga.
 */
export default function VeiculosCard() {
  const dados = useDados();
  const { podeCadastrarVeiculos } = usePermissoes();
  const [motorista, setMotorista] = useState('');
  const [placa, setPlaca] = useState('');
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [editando, setEditando] = useState<string | null>(null);
  const [substituindo, setSubstituindo] = useState<string | null>(null);
  const [encerrando, setEncerrando] = useState<{ id: string; i: number } | null>(null);

  if (!dados) return null;
  const veiculos = dados.veiculos;

  function removerSubstituicao(v: Veiculo, i: number) {
    const s = v.substituicoes![i];
    if (!confirm(`Remover ${s.motorista} (${textoPeriodo(s)}) do caminhão ${v.placa}? As cargas e amostras do período voltam para ${v.motorista}.`)) return;
    const resto = v.substituicoes!.filter((_, j) => j !== i);
    atualizarVeiculo(v.id, { substituicoes: resto });
    const n = acertarMotoristas({ ...v, substituicoes: resto }, [s]);
    setOk(`Substituição removida${n ? `; ${n} registro(s) voltaram para ${v.motorista}` : ''}.`);
  }

  /**
   * Edita o período inteiro do motorista (nome, primeiro e último dia). Fora dele volta o titular.
   * Cargas e amostras já lançadas no período antigo e no novo são acertadas.
   */
  function salvarPeriodo(v: Veiculo, i: number, novo: Substituicao): string | null {
    const s = v.substituicoes![i];
    const r = editarSubstituicao(v.substituicoes!, i, novo);
    if ('erro' in r) return r.erro;
    atualizarVeiculo(v.id, { substituicoes: r.substituicoes });
    const n = acertarMotoristas({ ...v, substituicoes: r.substituicoes }, [s, novo]);
    setOk(`${novo.motorista.trim()} no caminhão ${v.placa}: ${textoPeriodo(novo)}${n ? `; ${n} registro(s) acertado(s)` : ''}.`);
    return null;
  }

  /** Confere motorista e placa; devolve a mensagem de erro ou null. */
  function validar(m: string, p: string, ignorarId?: string): string | null {
    if (!m.trim()) return 'Informe o nome do motorista.';
    if (!placaValida(p)) return 'Placa inválida: use 7 caracteres, como ABC1234 ou ABC1D23.';
    const outro = veiculoDaPlaca(veiculos, p);
    if (outro && outro.id !== ignorarId) return `A placa ${p} já está cadastrada (${outro.motorista}).`;
    return null;
  }

  function incluir(e: FormEvent) {
    e.preventDefault();
    setOk('');
    const p = normalizarPlaca(placa);
    const msg = validar(motorista, p);
    if (msg) return setErro(msg);
    adicionarVeiculo({ numero: proximoNumero(veiculos), motorista: motorista.trim().replace(/\s+/g, ' '), placa: p });
    setErro('');
    setOk(`Veículo ${p} (${motorista.trim()}) cadastrado.`);
    setMotorista('');
    setPlaca('');
  }

  return (
    <div className="cartao veiculos">
      <div className="cabecalho-cartao">
        <h2>Veículos da colheita</h2>
        <span className="mudo">{veiculos.length}</span>
      </div>
      <p className="dica">
        Caminhões da silagem, com motorista e placa. Na amostragem de colheita, o caminhão é escolhido desta lista (ou digitado, com o
        motorista, se ainda não estiver nela).{!podeCadastrarVeiculos && ' Só a Maria Laura inclui ou altera veículos.'}
      </p>

      {!veiculos.length ? (
        <p className="vazio">Nenhum veículo cadastrado.</p>
      ) : (
        <table className="tabela-cartoes lista-compacta tabela-veiculos">
          <thead>
            <tr>
              <th className="n">Nº</th>
              <th>Motorista</th>
              <th>Placa</th>
              {podeCadastrarVeiculos && <th />}
            </tr>
          </thead>
          <tbody>
            {veiculos.map((v) =>
              editando === v.id ? (
                <LinhaEdicao key={v.id} v={v} validar={validar} aoFechar={() => setEditando(null)} />
              ) : (
                <Fragment key={v.id}>
                <tr className={substituindo === v.id ? 'selecionada' : undefined}>
                  <td className="n mudo">{v.numero ?? '—'}</td>
                  <td>
                    <strong>{v.motorista}</strong>
                    {(v.substituicoes ?? []).map((s, i) => (
                      <div key={i} className="substituicao">
                        <small>
                          <Icone nome="trocar" /> {s.motorista} · {textoPeriodo(s)}
                          {substituicaoNaData(v, hoje()) === s && <> <span className="selo">hoje</span></>}
                        </small>
                        {podeCadastrarVeiculos &&
                          (encerrando?.id === v.id && encerrando.i === i ? (
                            <FormPeriodo
                              s={s}
                              aoSalvar={(novo) => {
                                const e = salvarPeriodo(v, i, novo);
                                if (!e) setEncerrando(null);
                                return e;
                              }}
                              aoFechar={() => setEncerrando(null)}
                            />
                          ) : (
                            <>
                              <button type="button" className="link" onClick={() => setEncerrando({ id: v.id, i })} title={`Editar o período de ${s.motorista} neste caminhão (motorista, primeiro e último dia)`}>
                                editar período
                              </button>
                              <button type="button" className="link" onClick={() => removerSubstituicao(v, i)}>remover</button>
                            </>
                          ))}
                      </div>
                    ))}
                  </td>
                  <td className="placa">{v.placa}</td>
                  {podeCadastrarVeiculos && (
                    <td className="acoes-veiculo">
                      <button
                        type="button"
                        className="icone-acao"
                        aria-label={`Motorista substituto de ${v.placa}`}
                        title="Novo motorista neste caminhão (a partir de um dia)"
                        onClick={() => setSubstituindo(substituindo === v.id ? null : v.id)}
                      >
                        <Icone nome="trocar" />
                      </button>
                      <button type="button" className="icone-acao" aria-label={`Editar ${v.placa}`} title="Editar" onClick={() => setEditando(v.id)}>
                        <Icone nome="editar" />
                      </button>
                      <button
                        type="button"
                        className="icone-acao perigo"
                        aria-label={`Remover ${v.placa}`}
                        title="Remover"
                        onClick={() => confirm(`Remover o veículo ${v.placa} (${v.motorista})? As cargas já registradas não mudam.`) && excluirVeiculo(v.id)}
                      >
                        <Icone nome="excluir" />
                      </button>
                    </td>
                  )}
                </tr>
                {substituindo === v.id && podeCadastrarVeiculos && (
                  <FormSubstituto v={v} aoFechar={() => setSubstituindo(null)} aoSalvar={setOk} />
                )}
                </Fragment>
              ),
            )}
          </tbody>
        </table>
      )}

      {podeCadastrarVeiculos && (
        <form className="grade-form novo-veiculo" onSubmit={incluir}>
          <h3 className="largo">Novo veículo</h3>
          <label>
            Nome do motorista
            <input value={motorista} onChange={(e) => setMotorista(e.target.value)} placeholder="Ex.: João da Silva" autoComplete="off" />
          </label>
          <label>
            Placa
            <input value={placa} onChange={(e) => setPlaca(e.target.value.toUpperCase())} placeholder="Ex.: ABC1D23" maxLength={8} autoComplete="off" />
          </label>
          {erro && <p className="erro largo">{erro}</p>}
          {ok && <p className="ok largo">{ok}</p>}
          <div className="acoes largo">
            <button type="submit" className="primario"><Icone nome="adicionar" /> Cadastrar veículo</button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Período do motorista no caminhão: nome, primeiro e último dia (vazio = ainda no caminhão). */
function FormPeriodo({ s, aoSalvar, aoFechar }: { s: Substituicao; aoSalvar: (novo: Substituicao) => string | null; aoFechar: () => void }) {
  const [nome, setNome] = useState(s.motorista);
  const [de, setDe] = useState(s.de);
  const [ate, setAte] = useState(s.ate ?? '');
  const [erro, setErro] = useState('');
  return (
    <form
      className="form-ultimo-dia"
      onSubmit={(e) => {
        e.preventDefault();
        setErro(aoSalvar({ motorista: nome, de, ate: ate || null }) ?? '');
      }}
    >
      <label>
        <small>Motorista</small>
        <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="off" autoFocus />
      </label>
      <label>
        <small>Primeiro dia</small>
        <input type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} />
      </label>
      <label>
        <small>Último dia (vazio = ainda no caminhão)</small>
        <span className="ultimo-dia-campo">
          <input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} />
          {ate ? (
            <button type="button" className="link" onClick={() => setAte('')}>em aberto</button>
          ) : (
            <button type="button" className="link" onClick={() => setAte(hoje() < de ? de : hoje())}>hoje</button>
          )}
        </span>
      </label>
      <button type="submit" className="primario mini">Salvar</button>
      <button type="button" className="mini" onClick={aoFechar}>Cancelar</button>
      {erro && <p className="erro">{erro}</p>}
    </form>
  );
}

/**
 * Novo motorista no caminhão: nome e o dia em que começou (fica até ser informado o último dia dele).
 * O motorista que estava em aberto termina na véspera. Cargas e amostras a partir desse dia, as já
 * registradas e as que entrarem depois, ficam com o novo motorista. Com o nome do titular, ele volta.
 */
function FormSubstituto({ v, aoFechar, aoSalvar }: { v: Veiculo; aoFechar: () => void; aoSalvar: (msg: string) => void }) {
  const [nome, setNome] = useState('');
  const [de, setDe] = useState(hoje());
  const [erro, setErro] = useState('');

  function salvar(e: FormEvent) {
    e.preventDefault();
    const m = nome.trim().replace(/\s+/g, ' ');
    if (!m) return setErro('Informe o nome do motorista.');
    if (!de) return setErro('Informe o dia em que ele começou.');
    const lista = v.substituicoes ?? [];
    const titular = m.toLocaleLowerCase('pt-BR') === v.motorista.toLocaleLowerCase('pt-BR');
    // O titular voltando: só termina quem estava em aberto, na véspera
    const r = incluirMotorista(lista, m, de);
    if ('erro' in r) return setErro(r.erro);
    const substituicoes = titular ? r.substituicoes.filter((s) => !(s.motorista === m && s.de === de && !s.ate)) : r.substituicoes;
    if (titular && !r.encerrada) return setErro(`${v.motorista} já é o motorista do caminhão nessa data.`);
    atualizarVeiculo(v.id, { substituicoes });
    const n = acertarMotoristas({ ...v, substituicoes }, [{ de, ate: null }, ...(r.encerrada ? [r.encerrada] : [])]);
    const antes = r.encerrada ? ` ${r.encerrada.motorista} ficou até ${fmtData(r.substituicoes.find((s) => s.motorista === r.encerrada!.motorista && s.de === r.encerrada!.de)!.ate!)}.` : '';
    aoSalvar(`${m} no caminhão ${v.placa} a partir de ${fmtData(de)}.${antes}${n ? ` ${n} carga(s)/amostra(s) atualizada(s).` : ''}`);
    aoFechar();
  }

  return (
    <tr className="linha-detalhe linha-substituto">
      <td colSpan={4}>
        <form className="form-substituto" onSubmit={salvar}>
          <strong>Novo motorista no caminhão {v.numero ?? ''} ({v.placa})</strong>
          <label>
            Nome do motorista
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do motorista" autoComplete="off" autoFocus />
          </label>
          <label>
            Começou em
            <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
          </label>
          <div className="acoes">
            <button type="submit" className="primario mini">Salvar</button>
            <button type="button" className="mini" onClick={aoFechar}>Cancelar</button>
          </div>
          {erro && <p className="erro">{erro}</p>}
          <p className="dica">
            Ele fica no caminhão até você informar o último dia dele (link "editar período" ao lado do nome). Quem estava no caminhão termina
            na véspera. Para o titular ({v.motorista}) voltar, informe o último dia do substituto ou cadastre {v.motorista} aqui.
          </p>
        </form>
      </td>
    </tr>
  );
}

function LinhaEdicao({ v, validar, aoFechar }: { v: Veiculo; validar: (m: string, p: string, ignorarId?: string) => string | null; aoFechar: () => void }) {
  const [motorista, setMotorista] = useState(v.motorista);
  const [placa, setPlaca] = useState(v.placa);
  const [erro, setErro] = useState('');

  function salvar() {
    const p = normalizarPlaca(placa);
    const msg = validar(motorista, p, v.id);
    if (msg) return setErro(msg);
    atualizarVeiculo(v.id, { motorista: motorista.trim().replace(/\s+/g, ' '), placa: p });
    aoFechar();
  }

  return (
    <tr className="linha-edicao-veiculo">
      <td className="n mudo">{v.numero ?? '—'}</td>
      <td>
        <input value={motorista} onChange={(e) => setMotorista(e.target.value)} aria-label="Nome do motorista" />
      </td>
      <td>
        <input value={placa} onChange={(e) => setPlaca(e.target.value.toUpperCase())} aria-label="Placa" maxLength={8} />
      </td>
      <td className="acoes-veiculo">
        <button type="button" className="primario mini" onClick={salvar}>Salvar</button>
        <button type="button" className="mini" onClick={aoFechar}>Cancelar</button>
        {erro && <p className="erro">{erro}</p>}
      </td>
    </tr>
  );
}
