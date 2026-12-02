import { Fragment, useState, type FormEvent } from 'react';
import { adicionarVeiculo, atualizarVeiculo, excluirVeiculo, useDados } from './dados';
import { normalizarPlaca } from './colheita';
import { acertarMotoristas, placaValida, proximoNumero, substituicaoNaData, veiculoDaPlaca } from './veiculos';
import { fmtData, hoje } from './util';
import { usePermissoes } from './permissoes';
import { Icone } from './Icone';
import type { Veiculo } from './tipos';

/** Dia anterior a "AAAA-MM-DD". */
export function diaAnterior(dia: string): string {
  return new Date(Date.parse(`${dia}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
}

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

  if (!dados) return null;
  const veiculos = dados.veiculos;

  function removerSubstituicao(v: Veiculo, i: number) {
    const s = v.substituicoes![i];
    if (!confirm(`Remover a substituição de ${v.motorista} por ${s.motorista} (${fmtData(s.de)} a ${fmtData(s.ate)})? As cargas e amostras do período voltam para ${v.motorista}.`)) return;
    const resto = v.substituicoes!.filter((_, j) => j !== i);
    atualizarVeiculo(v.id, { substituicoes: resto });
    const n = acertarMotoristas({ ...v, substituicoes: resto }, [s]);
    setOk(`Substituição removida${n ? `; ${n} registro(s) voltaram para ${v.motorista}` : ''}.`);
  }

  /** Termina a substituição em andamento ontem: de hoje em diante volta o titular (cargas e amostras já lançadas também). */
  function encerrarSubstituicao(v: Veiculo, i: number) {
    const s = v.substituicoes![i];
    const ontem = diaAnterior(hoje());
    if (!confirm(`${s.motorista} fica no caminhão ${v.placa} até ${fmtData(ontem)} e ${v.motorista} volta a partir de hoje (${fmtData(hoje())})? Cargas e amostras de hoje em diante passam para ${v.motorista}.`)) return;
    const substituicoes = v.substituicoes!.map((x, j) => (j === i ? { ...x, ate: ontem } : x));
    atualizarVeiculo(v.id, { substituicoes });
    const n = acertarMotoristas({ ...v, substituicoes }, [s]);
    setOk(`Substituição por ${s.motorista} encerrada em ${fmtData(ontem)}${n ? `; ${n} registro(s) voltaram para ${v.motorista}` : ''}.`);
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
                          <Icone nome="trocar" /> {s.motorista} · {fmtData(s.de).slice(0, 5)} a {fmtData(s.ate).slice(0, 5)}
                          {substituicaoNaData(v, hoje()) === s && <> <span className="selo">hoje</span></>}
                        </small>
                        {podeCadastrarVeiculos && s.de < hoje() && s.ate >= hoje() && (
                          <button type="button" className="link" onClick={() => encerrarSubstituicao(v, i)} title={`${s.motorista} até ontem; ${v.motorista} a partir de hoje`}>
                            encerrar ontem
                          </button>
                        )}
                        {podeCadastrarVeiculos && (
                          <button type="button" className="link" onClick={() => removerSubstituicao(v, i)}>remover</button>
                        )}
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
                        title="Motorista substituto por um período"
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

/**
 * Motorista substituto por um período: as cargas e amostras de colheita do caminhão nessas datas
 * (as já registradas e as que entrarem depois) ficam com o nome do substituto.
 */
function FormSubstituto({ v, aoFechar, aoSalvar }: { v: Veiculo; aoFechar: () => void; aoSalvar: (msg: string) => void }) {
  const [nome, setNome] = useState('');
  const [de, setDe] = useState(hoje());
  const [ate, setAte] = useState('');
  const [erro, setErro] = useState('');

  function salvar(e: FormEvent) {
    e.preventDefault();
    const m = nome.trim().replace(/\s+/g, ' ');
    if (!m) return setErro('Informe o nome do motorista substituto.');
    if (!de || !ate) return setErro('Informe o período (de e até).');
    if (ate < de) return setErro('A data final é antes da inicial.');
    const outras = v.substituicoes ?? [];
    const sobre = outras.find((s) => s.de <= ate && de <= s.ate);
    if (sobre) return setErro(`O período se sobrepõe à substituição por ${sobre.motorista} (${fmtData(sobre.de)} a ${fmtData(sobre.ate)}).`);
    const nova = { motorista: m, de, ate };
    const substituicoes = [...outras, nova].sort((a, b) => a.de.localeCompare(b.de));
    atualizarVeiculo(v.id, { substituicoes });
    const n = acertarMotoristas({ ...v, substituicoes }, [nova]);
    aoSalvar(`${m} substitui ${v.motorista} no caminhão ${v.placa} de ${fmtData(de)} a ${fmtData(ate)}${n ? `; ${n} carga(s)/amostra(s) do período atualizada(s)` : ''}.`);
    aoFechar();
  }

  return (
    <tr className="linha-detalhe linha-substituto">
      <td colSpan={4}>
        <form className="form-substituto" onSubmit={salvar}>
          <strong>Substituto de {v.motorista} ({v.placa})</strong>
          <label>
            Motorista substituto
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do motorista" autoComplete="off" autoFocus />
          </label>
          <label>
            De
            <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
          </label>
          <label>
            Até
            <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
          </label>
          <div className="acoes">
            <button type="submit" className="primario mini">Salvar</button>
            <button type="button" className="mini" onClick={aoFechar}>Cancelar</button>
          </div>
          {erro && <p className="erro">{erro}</p>}
          <p className="dica">As cargas e amostras de colheita deste caminhão no período passam para o substituto, inclusive as já registradas.</p>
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
