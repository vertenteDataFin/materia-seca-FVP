import { useState } from 'react';
import { atualizarAmostraColheita, atualizarAmostraMilho, useDados } from './dados';
import { normalizarPlaca } from './colheita';
import { CampoNumero } from './components';
import { SILOS } from './silos';
import { motoristaNaData, veiculoDaPlaca } from './veiculos';
import type { AmostraColheita, AmostraMilho } from './tipos';

/**
 * Edição dos dados de identificação de uma amostra já gravada (para quem pode editar amostragens):
 * data e hora, talhão, silo, caminhão e motorista, responsável, código, subamostra úmida e observações.
 * Os pesos (peneiras, seco, FDN) seguem editáveis para todos, na própria amostra.
 */

/** Texto que grava ao sair do campo (só se mudou). */
function Texto({ valor, aoSalvar, ...resto }: { valor: string; aoSalvar: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [v, setV] = useState(valor);
  const [antes, setAntes] = useState(valor);
  if (valor !== antes) { setAntes(valor); setV(valor); }
  return <input {...resto} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== valor && aoSalvar(v.trim())} />;
}

/** Data e hora local "AAAA-MM-DDTHH:mm" (só grava se for válida). */
function DataHora({ valor, aoSalvar }: { valor: string; aoSalvar: (v: string) => void }) {
  return (
    <input
      type="datetime-local"
      value={valor.slice(0, 16)}
      onChange={(e) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.target.value) && aoSalvar(e.target.value)}
    />
  );
}

const opcoesSilo = (atual: string) => [...SILOS, ...(atual && !SILOS.includes(atual) ? [atual] : [])];

export function EdicaoDadosColheita({ a }: { a: AmostraColheita }) {
  const dados = useDados();
  if (!dados) return null;
  const salvar = (campos: Partial<AmostraColheita>) => atualizarAmostraColheita(a.id, campos);
  const veiculos = [...dados.veiculos].sort((x, y) => (x.numero ?? 999) - (y.numero ?? 999));
  const placaNoCadastro = !!veiculoDaPlaca(dados.veiculos, a.placa);
  return (
    <div className="grade-form edicao-dados edicao-dados-amostra">
      <label>
        Data e hora
        <DataHora valor={a.coletadaEm} aoSalvar={(v) => salvar({ coletadaEm: v })} />
      </label>
      <label>
        Talhão
        <select value={a.talhaoId} onChange={(e) => salvar({ talhaoId: e.target.value })}>
          {!dados.talhoes.some((t) => t.id === a.talhaoId) && <option value={a.talhaoId}>talhão removido</option>}
          {dados.talhoes.map((t) => (
            <option key={t.id} value={t.id}>{t.nome}</option>
          ))}
        </select>
      </label>
      <label>
        Silo
        <select value={a.silo} onChange={(e) => salvar({ silo: e.target.value })}>
          {opcoesSilo(a.silo).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <label>
        Caminhão
        <select
          value={normalizarPlaca(a.placa)}
          onChange={(e) => {
            const v = veiculoDaPlaca(dados.veiculos, e.target.value);
            // o motorista acompanha o caminhão (titular ou substituto do dia)
            salvar({ placa: e.target.value, ...(v ? { motorista: motoristaNaData(v, a.coletadaEm) } : {}) });
          }}
        >
          {!placaNoCadastro && <option value={normalizarPlaca(a.placa)}>{a.placa} (fora do cadastro)</option>}
          {veiculos.map((v) => (
            <option key={v.id} value={normalizarPlaca(v.placa)}>{v.numero != null ? `${v.numero} – ` : ''}{v.placa} · {v.motorista}</option>
          ))}
        </select>
      </label>
      <label>
        Motorista
        <Texto valor={a.motorista ?? ''} aoSalvar={(v) => salvar({ motorista: v })} autoComplete="off" />
      </label>
      <label>
        Responsável
        <Texto valor={a.responsavel ?? ''} aoSalvar={(v) => salvar({ responsavel: v })} autoComplete="off" />
      </label>
      <label>
        Código da etiqueta
        <Texto valor={a.codigo ?? ''} aoSalvar={(v) => salvar({ codigo: v })} autoComplete="off" />
      </label>
      <label>
        Subamostra úmida (g)
        <CampoNumero valor={a.pesoUmidoG} ariaLabel="Subamostra úmida" aoSalvar={(v) => salvar({ pesoUmidoG: v })} />
      </label>
      <label className="largo">
        Observações
        <Texto valor={a.observacoes ?? ''} aoSalvar={(v) => salvar({ observacoes: v })} />
      </label>
    </div>
  );
}

export function EdicaoDadosMilho({ a }: { a: AmostraMilho }) {
  const salvar = (campos: Partial<AmostraMilho>) => atualizarAmostraMilho(a.id, campos);
  return (
    <div className="grade-form edicao-dados edicao-dados-amostra">
      <label>
        Data e hora
        <DataHora valor={a.coletadaEm} aoSalvar={(v) => salvar({ coletadaEm: v })} />
      </label>
      <label>
        Silo
        <Texto valor={a.silo} aoSalvar={(v) => v && salvar({ silo: v })} list="silos-edicao-milho" autoComplete="off" />
        <datalist id="silos-edicao-milho">
          {SILOS.map((s) => <option key={s} value={s} />)}
        </datalist>
      </label>
      <label>
        Responsável
        <Texto valor={a.responsavel ?? ''} aoSalvar={(v) => salvar({ responsavel: v })} autoComplete="off" />
      </label>
      <label>
        Código da etiqueta
        <Texto valor={a.codigo ?? ''} aoSalvar={(v) => salvar({ codigo: v })} autoComplete="off" />
      </label>
      <label>
        Subamostra úmida (g)
        <CampoNumero valor={a.pesoUmidoG} ariaLabel="Subamostra úmida" aoSalvar={(v) => salvar({ pesoUmidoG: v })} />
      </label>
      <label className="largo">
        Observações
        <Texto valor={a.observacoes ?? ''} aoSalvar={(v) => salvar({ observacoes: v })} />
      </label>
    </div>
  );
}
