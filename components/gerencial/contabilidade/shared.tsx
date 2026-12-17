"use client";

import { useState } from "react";
import { AlertCircle, Loader2, Plug } from "lucide-react";
import { readableError } from "@/lib/api-error";
import { useToast } from "@/lib/toast-context";
import { contabFetch, fmtData, fmtValor, num, SELO_LABEL, STATUS_LABEL } from "@/lib/contabil";
import type {
  ContabCategoria,
  ContabComprovacao,
  ContabDreLinha,
  ContabLancamento,
  ContabPatchLancamentoResponse,
  ContabStatus
} from "@/types";

export interface ContabMeta {
  linhas: ContabDreLinha[];
  categorias: ContabCategoria[];
  reloadCategorias: () => Promise<void>;
}

export function ValorText({ v, className = "" }: { v: number | string | null | undefined; className?: string }) {
  const n = num(v);
  return (
    <span className={`font-mono tabular-nums ${n < 0 ? "text-danger" : ""} ${className}`}>{fmtValor(n)}</span>
  );
}

export function Unavailable({ detail }: { detail?: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4">
      <Plug className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" />
      <div className="text-sm">
        <p className="font-medium text-foreground">Módulo aguardando ativação no backend</p>
        <p className="mt-0.5 text-muted">
          As rotas <code>/gerencial/contabil/*</code> ainda não estão no ar (ou a migration 086 não foi aplicada).
          {detail ? ` Detalhe: ${detail}` : ""}
        </p>
      </div>
    </div>
  );
}

const SELO_TONE: Record<ContabComprovacao, string> = {
  nf: "border-success/40 bg-success/10 text-success",
  comprovante: "border-success/40 bg-success/10 text-success",
  dispensado: "border-border bg-background text-muted",
  so_extrato: "border-warning/40 bg-warning/10 text-warning",
  sem_documento: "border-danger/40 bg-danger/10 text-danger"
};

function seloTitle(l: ContabLancamento): string {
  if (l.comprovacao === "nf" && l.nf) {
    const parts = [l.nf.numero ? `NF ${l.nf.numero}` : "NF", l.nf.contraparte, l.nf.valor != null ? fmtValor(l.nf.valor) : null];
    return parts.filter(Boolean).join(" · ");
  }
  if (l.comprovacao === "dispensado") return l.dispensa_motivo ? `Dispensado: ${l.dispensa_motivo}` : "Dispensado";
  if (l.comprovacao === "so_extrato") return "Só o extrato bancário — falta NF ou comprovante";
  if (l.comprovacao === "sem_documento") return "Sem documento nenhum";
  if (l.comprovacao === "comprovante") return "Comprovante anexado";
  return "";
}

/** Selo de comprovacao. Sem `comprovacao` (backend antigo) mostra traco. */
export function SeloBadge({ l, onClick }: { l: ContabLancamento; onClick?: () => void }) {
  const s = l.comprovacao;
  if (!s) return <span className="text-xs text-muted/60">—</span>;
  const cls = `inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
    SELO_TONE[s] ?? "border-border text-muted"
  }`;
  const label = SELO_LABEL[s] ?? s;
  if (onClick)
    return (
      <button onClick={onClick} title={`${seloTitle(l)}${seloTitle(l) ? " — " : ""}clique pra gerenciar`} className={`${cls} hover:opacity-80`}>
        {label}
      </button>
    );
  return (
    <span title={seloTitle(l)} className={cls}>
      {label}
    </span>
  );
}

export function ErrorBox({ msg }: { msg: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-danger/20 bg-danger/10 p-3">
      <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-danger" />
      <p className="text-sm text-danger">{msg}</p>
    </div>
  );
}

export const inputCls =
  "rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50";

// Select de categorias agrupado por linha da DRE (optgroup). Inativas so
// aparecem se forem o valor atual.
export function CategoriaSelect({
  value,
  onChange,
  meta,
  placeholder = "— sem categoria —",
  className = "",
  disabled
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  meta: ContabMeta;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const linhasOrd = [...meta.linhas].sort((a, b) => a.ordem - b.ordem);
  return (
    <select
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
      className={`${inputCls} ${className}`}
    >
      <option value="">{placeholder}</option>
      {linhasOrd.map((l) => {
        const cats = meta.categorias
          .filter((c) => c.dre_linha_codigo === l.codigo && (c.ativo || c.id === value))
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
        if (!cats.length) return null;
        return (
          <optgroup key={l.codigo} label={l.nome}>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
                {!c.ativo ? " (inativa)" : ""}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

export function StatusSelect({
  value,
  onChange,
  allowEmpty,
  className = ""
}: {
  value: ContabStatus | "";
  onChange: (s: ContabStatus | "") => void;
  allowEmpty?: string;
  className?: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as ContabStatus | "")}
      className={`${inputCls} ${className}`}
    >
      {allowEmpty !== undefined && <option value="">{allowEmpty}</option>}
      <option value="ok">OK</option>
      <option value="contador">Contador</option>
      <option value="duvida">Dúvida</option>
    </select>
  );
}

function statusTone(s: ContabStatus): string {
  if (s === "ok") return "border-success/30 text-success";
  if (s === "contador") return "border-primary/40 text-primary";
  return "border-warning/40 text-warning";
}

/**
 * Tabela de lancamentos com edicao inline (categoria, status, observacao) e
 * selecao multipla opcional. Usada em Lancamentos, A classificar e no drawer
 * de drill-down da DRE.
 */
export function LancamentosTable({
  items,
  loading,
  meta,
  aprender,
  selectable,
  selected,
  onToggle,
  onToggleAll,
  onPatched,
  onRuleApplied,
  onSeloClick,
  showConta = true
}: {
  items: ContabLancamento[];
  loading: boolean;
  meta: ContabMeta;
  aprender: boolean;
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  onToggleAll?: (all: boolean) => void;
  onPatched: (l: ContabLancamento) => void;
  onRuleApplied?: () => void;
  onSeloClick?: (l: ContabLancamento) => void;
  showConta?: boolean;
}) {
  const toast = useToast();
  const [saving, setSaving] = useState<string | null>(null);

  const patch = async (l: ContabLancamento, body: Record<string, unknown>) => {
    setSaving(l.id);
    try {
      const res: ContabPatchLancamentoResponse | ContabLancamento = await contabFetch(`/lancamentos/${l.id}`, {
        method: "PATCH",
        body: JSON.stringify(body)
      });
      const updated = ((res as ContabPatchLancamentoResponse)?.lancamento ?? res) as ContabLancamento;
      if (updated && updated.id) onPatched(updated);
      const outros = num((res as ContabPatchLancamentoResponse)?.outros_afetados);
      if ((res as ContabPatchLancamentoResponse)?.regra_criada) {
        toast.success(
          outros > 0
            ? `Regra criada — ${outros} outro(s) lançamento(s) categorizado(s).`
            : "Regra criada (nenhum outro lançamento casou agora)."
        );
      }
      if (outros > 0) onRuleApplied?.();
      void meta.reloadCategorias();
    } catch (err) {
      toast.error(readableError(err, "Falha ao salvar lançamento."));
    } finally {
      setSaving(null);
    }
  };

  const allSelected = !!selected && items.length > 0 && items.every((l) => selected.has(l.id));

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            {selectable && (
              <th className="w-8 px-3 py-3">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={(e) => onToggleAll?.(e.target.checked)}
                  className="accent-[hsl(var(--primary))]"
                />
              </th>
            )}
            {["Data", ...(showConta ? ["Conta"] : []), "Descrição", "Valor", "Comprovação", "Categoria", "Status", "Observação"].map(
              (h) => (
                <th
                  key={h}
                  className={`whitespace-nowrap px-3 py-3 text-xs font-semibold uppercase tracking-wider text-muted ${
                    h === "Valor" ? "text-right" : "text-left"
                  }`}
                >
                  {h}
                </th>
              )
            )}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={9} className="py-12 text-center">
                <Loader2 className="mx-auto h-5 w-5 animate-spin text-primary" />
              </td>
            </tr>
          ) : items.length === 0 ? (
            <tr>
              <td colSpan={9} className="py-12 text-center text-sm text-muted">
                Nenhum lançamento.
              </td>
            </tr>
          ) : (
            items.map((l, i) => (
              <tr
                key={l.id}
                className={`align-top transition-colors hover:bg-background ${
                  i < items.length - 1 ? "border-b border-border" : ""
                } ${saving === l.id ? "opacity-60" : ""}`}
              >
                {selectable && (
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={!!selected?.has(l.id)}
                      onChange={() => onToggle?.(l.id)}
                      className="accent-[hsl(var(--primary))]"
                    />
                  </td>
                )}
                <td className="whitespace-nowrap px-3 py-2.5 text-muted">{fmtData(l.data)}</td>
                {showConta && <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">{l.conta_nome}</td>}
                <td className="min-w-[220px] px-3 py-2.5 text-foreground">{l.descricao}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  <ValorText v={l.valor} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <SeloBadge l={l} onClick={onSeloClick ? () => onSeloClick(l) : undefined} />
                </td>
                <td className="px-3 py-2">
                  <CategoriaSelect
                    value={l.categoria_id}
                    meta={meta}
                    disabled={saving === l.id}
                    className="w-56 py-1.5 text-xs"
                    onChange={(id) => {
                      if (id === l.categoria_id) return;
                      const body: Record<string, unknown> = { categoria_id: id };
                      if (aprender && id) body.aprender_regra = true;
                      void patch(l, body);
                    }}
                  />
                </td>
                <td className="px-3 py-2">
                  <select
                    value={l.status}
                    disabled={saving === l.id}
                    onChange={(e) => void patch(l, { status: e.target.value })}
                    className={`rounded-lg border bg-background px-2 py-1.5 text-xs outline-none ${statusTone(l.status)}`}
                  >
                    {(["ok", "contador", "duvida"] as ContabStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <input
                    defaultValue={l.observacao ?? ""}
                    key={`${l.id}-${l.observacao ?? ""}`}
                    placeholder="—"
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== (l.observacao ?? "")) void patch(l, { observacao: v || null });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    }}
                    className="w-48 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-xs text-foreground outline-none hover:border-border focus:border-primary/50 focus:bg-background"
                  />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
