"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Link2, Loader2, Paperclip, Search, ShieldOff, Unlink, X } from "lucide-react";
import { useToast } from "@/lib/toast-context";
import {
  abrirPdfNf,
  candidatoPatch,
  comprovacaoError,
  contabFetch,
  fmtData,
  fmtValor,
  nfTipoLabel,
  num,
  unwrapLancamento
} from "@/lib/contabil";
import type { ContabLancamento, ContabNfCandidata, ContabNfCandidatasResponse } from "@/types";
import { ErrorBox, inputCls, SeloBadge, ValorText } from "./shared";

export type ComprovacaoAcao = "menu" | "nf" | "dispensar";

// Corpo do PATCH que desfaz o vinculo atual (null desvincula — contrato)
export function desvincularBody(l: ContabLancamento): Record<string, unknown> {
  if (l.comprovacao === "nf") return { nf_invoice_id: null, nf_receivable_id: null };
  if (l.comprovacao === "comprovante") return { comprovante_doc_id: null };
  if (l.comprovacao === "dispensado") return { dispensa_comprovante: false, dispensa_motivo: null };
  return {};
}

// Dispensado por categoria (exige_comprovante=false) nao tem o que desvincular no lancamento
export function podeDesvincular(l: ContabLancamento): boolean {
  if (l.comprovacao === "nf") return !!(l.nf_invoice_id || l.nf_receivable_id);
  if (l.comprovacao === "comprovante") return !!l.comprovante_doc_id;
  if (l.comprovacao === "dispensado") return !!l.dispensa_comprovante;
  return false;
}

// POST multipart campo `arquivo` (<=15MB) -> {documento, lancamento}
export async function enviarComprovante(id: string, file: File): Promise<ContabLancamento | null> {
  if (file.size > 15 * 1024 * 1024) throw new Error("Arquivo maior que 15 MB.");
  const fd = new FormData();
  fd.append("arquivo", file);
  const res = await contabFetch(`/lancamentos/${id}/comprovante`, { method: "POST", body: fd });
  return unwrapLancamento(res);
}

function difLabel(c: ContabNfCandidata): string {
  const parts: string[] = [];
  if (c.dif_valor != null) parts.push(num(c.dif_valor) === 0 ? "valor exato" : `dif. ${fmtValor(c.dif_valor)}`);
  if (c.dif_dias != null) parts.push(c.dif_dias === 0 ? "mesmo dia" : `${Math.abs(c.dif_dias)} dia(s)`);
  return parts.join(" · ");
}

/**
 * Modal de comprovacao de UM lancamento: vincular NF (candidatas do backend),
 * anexar comprovante, dispensar (com motivo) ou desvincular.
 * onDone(lancamento atualizado | null) — null = backend nao devolveu, pai recarrega.
 */
export function ComprovacaoDialog({
  lancamento,
  acao: acaoInicial = "menu",
  onClose,
  onDone
}: {
  lancamento: ContabLancamento;
  acao?: ComprovacaoAcao;
  onClose: () => void;
  onDone: (l: ContabLancamento | null) => void;
}) {
  const toast = useToast();
  const [acao, setAcao] = useState<ComprovacaoAcao>(acaoInicial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const l = lancamento;

  // --- candidatas de NF ---
  const [cands, setCands] = useState<ContabNfCandidata[] | null>(null);
  const [candLoading, setCandLoading] = useState(false);
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [dias, setDias] = useState(30);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 350);
    return () => clearTimeout(t);
  }, [qInput]);

  const loadCands = useCallback(async () => {
    setCandLoading(true);
    setError("");
    try {
      const p = new URLSearchParams({ lancamento_id: l.id, dias: String(dias), limit: "20" });
      if (q) p.set("q", q);
      const res: ContabNfCandidatasResponse = await contabFetch(`/nf-candidatas?${p.toString()}`);
      const list = res?.items ?? [];
      setCands(list);
      const livres = list.filter((c) => !c.vinculada_a);
      setEscolhida(livres.length === 1 ? livres[0].id : null);
    } catch (err) {
      setCands([]);
      setError(comprovacaoError(err, "Falha ao buscar NFs candidatas."));
    } finally {
      setCandLoading(false);
    }
  }, [l.id, dias, q]);

  useEffect(() => {
    if (acao === "nf") void loadCands();
  }, [acao, loadCands]);

  // --- dispensa ---
  const [motivo, setMotivo] = useState(l.dispensa_motivo ?? "");

  const patch = async (body: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await contabFetch(`/lancamentos/${l.id}`, { method: "PATCH", body: JSON.stringify(body) });
      toast.success(okMsg);
      onDone(unwrapLancamento(res));
    } catch (err) {
      setError(comprovacaoError(err, "Falha ao salvar."));
    } finally {
      setBusy(false);
    }
  };

  const vincular = () => {
    const c = cands?.find((x) => x.id === escolhida);
    if (!c) return;
    void patch(candidatoPatch(c), `Vinculado à NF ${c.numero ?? ""}`.trim());
  };

  const dispensar = () => {
    const m = motivo.trim();
    if (!m) {
      setError("Informe o motivo da dispensa.");
      return;
    }
    void patch({ dispensa_comprovante: true, dispensa_motivo: m }, "Comprovação dispensada.");
  };

  const upload = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const upd = await enviarComprovante(l.id, file);
      toast.success("Comprovante anexado.");
      onDone(upd);
    } catch (err) {
      setError(comprovacaoError(err, "Falha ao enviar comprovante."));
    } finally {
      setBusy(false);
    }
  };

  const verPdf = async () => {
    try {
      await abrirPdfNf(l.id);
    } catch (err) {
      setError(comprovacaoError(err, "Não foi possível abrir o PDF da NF."));
    }
  };

  const btn =
    "flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground hover:border-primary/50 disabled:opacity-50";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-border bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-widest text-primary">Comprovação</p>
            <h2 className="truncate text-base font-semibold text-foreground" title={l.descricao}>
              {l.descricao}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
              {fmtData(l.data)} · {l.conta_nome} · <ValorText v={l.valor} /> · <SeloBadge l={l} />
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Estado atual */}
          {l.comprovacao === "nf" && l.nf && (
            <div className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm">
              <p className="text-foreground">
                NF {nfTipoLabel(l.nf.tipo)} <strong>{l.nf.numero ?? "s/n"}</strong>
                {l.nf.contraparte ? ` · ${l.nf.contraparte}` : ""}
                {l.nf.valor != null ? ` · ${l.nf.moeda && l.nf.moeda !== "BRL" ? `${l.nf.moeda} ` : ""}${fmtValor(l.nf.valor)}` : ""}
                {l.nf.data ? ` · ${fmtData(l.nf.data)}` : ""}
              </p>
              {l.nf.valida === false && (
                <p className="mt-1 text-xs text-warning">NF vinculada não é mais válida (apagada/cancelada).</p>
              )}
              {l.nf.tem_pdf && (
                <button
                  onClick={() => void verPdf()}
                  className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" /> Abrir PDF da NF
                </button>
              )}
            </div>
          )}
          {l.comprovacao === "dispensado" && (
            <p className="rounded-lg border border-border bg-background p-3 text-sm text-muted">
              Dispensado
              {l.dispensa_comprovante
                ? l.dispensa_motivo
                  ? `: ${l.dispensa_motivo}`
                  : ""
                : " pela categoria (não exige comprovante)"}
            </p>
          )}

          {/* Acoes */}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setAcao("nf")}
              disabled={busy}
              className={`${btn} ${acao === "nf" ? "border-primary" : ""}`}
            >
              <Link2 className="h-4 w-4 text-primary" /> Vincular NF
            </button>
            <button onClick={() => fileRef.current?.click()} disabled={busy} className={btn}>
              <Paperclip className="h-4 w-4 text-primary" /> Anexar comprovante
            </button>
            <button
              onClick={() => setAcao("dispensar")}
              disabled={busy}
              className={`${btn} ${acao === "dispensar" ? "border-primary" : ""}`}
            >
              <ShieldOff className="h-4 w-4 text-muted" /> Dispensar
            </button>
            {podeDesvincular(l) && (
              <button
                onClick={() => void patch(desvincularBody(l), "Vínculo removido.")}
                disabled={busy}
                className={`${btn} hover:border-danger/50`}
              >
                <Unlink className="h-4 w-4 text-danger" /> Desvincular
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void upload(f);
              }}
            />
            {busy && <Loader2 className="h-4 w-4 animate-spin self-center text-primary" />}
          </div>

          {error && <ErrorBox msg={error} />}

          {acao === "nf" && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    value={qInput}
                    onChange={(e) => setQInput(e.target.value)}
                    placeholder="Número ou contraparte"
                    className={`${inputCls} w-56 py-1.5 pl-8 text-xs`}
                  />
                </div>
                <select
                  value={dias}
                  onChange={(e) => setDias(parseInt(e.target.value, 10))}
                  className={`${inputCls} py-1.5 text-xs`}
                  title="Janela de datas em torno do lançamento"
                >
                  {[7, 30, 60, 120].map((d) => (
                    <option key={d} value={d}>
                      ±{d} dias
                    </option>
                  ))}
                </select>
                <span className="text-xs text-muted">NFs BRL do lado certo, ordenadas por valor mais próximo</span>
              </div>
              {candLoading ? (
                <div className="py-6 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-primary" />
                </div>
              ) : !cands || cands.length === 0 ? (
                <p className="rounded-lg border border-border bg-background p-3 text-sm text-muted">
                  Nenhuma NF candidata — tente aumentar a janela de dias ou buscar pelo número.
                </p>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {cands.map((c) => {
                    const usada = !!c.vinculada_a && c.vinculada_a !== l.id;
                    return (
                      <label
                        key={`${c.tipo}-${c.id}`}
                        className={`flex items-start gap-3 px-3 py-2.5 text-sm ${
                          usada ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-background"
                        } ${escolhida === c.id ? "bg-primary/5" : ""}`}
                        title={usada ? "Já vinculada a outro lançamento" : undefined}
                      >
                        <input
                          type="radio"
                          name="nf-cand"
                          disabled={usada}
                          checked={escolhida === c.id}
                          onChange={() => setEscolhida(c.id)}
                          className="mt-1 accent-[hsl(var(--primary))]"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-foreground">
                            NF <strong>{c.numero ?? "s/n"}</strong>
                            {c.contraparte ? ` · ${c.contraparte}` : ""}
                            <span className="ml-2 rounded border border-border px-1.5 py-px text-[10px] uppercase text-muted">
                              {nfTipoLabel(c.tipo)}
                            </span>
                            {usada && <span className="ml-2 text-[10px] uppercase text-warning">já vinculada</span>}
                          </p>
                          <p className="text-xs text-muted">
                            {c.data ? `${fmtData(c.data)} · ` : ""}
                            {c.valor != null ? fmtValor(c.valor) : "—"}
                            {c.status ? ` · ${c.status}` : ""}
                            {difLabel(c) ? ` · ${difLabel(c)}` : ""}
                            {c.tem_pdf ? " · PDF" : ""}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  onClick={vincular}
                  disabled={!escolhida || busy}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
                >
                  Vincular NF selecionada
                </button>
              </div>
            </div>
          )}

          {acao === "dispensar" && (
            <div className="space-y-2">
              <p className="text-xs text-muted">
                Use pra tarifa bancária, IOF, rendimento etc. — lançamentos que não têm documento além do extrato.
              </p>
              <textarea
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Motivo da dispensa (obrigatório)"
                rows={2}
                className={`${inputCls} w-full`}
              />
              <div className="flex justify-end">
                <button
                  onClick={dispensar}
                  disabled={!motivo.trim() || busy}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
                >
                  Dispensar comprovação
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
