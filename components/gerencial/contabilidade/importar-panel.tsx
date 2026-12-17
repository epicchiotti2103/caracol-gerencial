"use client";

import { useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2, XCircle } from "lucide-react";
import { readableError } from "@/lib/api-error";
import { useToast } from "@/lib/toast-context";
import { contabFetch, fmtValor, num } from "@/lib/contabil";
import type { ContabConta, ContabImportResult } from "@/types";
import { ErrorBox, inputCls } from "./shared";

export function ImportarPanel({ contas, onGoFila }: { contas: ContabConta[]; onGoFila: () => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [contaId, setContaId] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [preview, setPreview] = useState<ContabImportResult | null>(null);
  const [result, setResult] = useState<ContabImportResult | null>(null);
  const [busy, setBusy] = useState<"" | "dry" | "real">("");
  const [error, setError] = useState("");

  const reset = () => {
    setPreview(null);
    setResult(null);
    setError("");
  };

  const send = async (dryRun: boolean): Promise<ContabImportResult> => {
    const fd = new FormData();
    fd.append("conta_id", contaId);
    fd.append("arquivo", arquivo as File);
    fd.append("dry_run", dryRun ? "true" : "false");
    return contabFetch("/importar", { method: "POST", body: fd });
  };

  const analisar = async () => {
    if (!contaId || !arquivo) return;
    reset();
    setBusy("dry");
    try {
      setPreview(await send(true));
    } catch (err) {
      setError(readableError(err, "Falha ao ler o arquivo."));
    } finally {
      setBusy("");
    }
  };

  const confirmar = async () => {
    setBusy("real");
    setError("");
    try {
      const r = await send(false);
      setResult(r);
      setPreview(null);
      toast.success(`${num(r.inseridos)} lançamento(s) importado(s).`);
    } catch (err) {
      setError(readableError(err, "Falha ao importar."));
    } finally {
      setBusy("");
    }
  };

  const novoArquivo = () => {
    reset();
    setArquivo(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div className="rounded-xl border border-border bg-surface p-5">
        <h3 className="text-sm font-semibold text-foreground">Importar extrato ou fatura</h3>
        <p className="mt-1 text-xs text-muted">
          Formatos: OFX, CSV do Inter (conta e fatura), PDF de fatura Itaú. Primeiro roda uma prévia (nada é gravado);
          lançamentos já importados são ignorados (deduplicação).
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs font-medium text-muted">Conta</span>
            <select
              value={contaId}
              onChange={(e) => {
                setContaId(e.target.value);
                reset();
              }}
              className={`${inputCls} w-full`}
            >
              <option value="">Selecione…</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-muted">Arquivo</span>
            <input
              ref={fileRef}
              type="file"
              accept=".ofx,.csv,.pdf,application/pdf,text/csv"
              onChange={(e) => {
                setArquivo(e.target.files?.[0] ?? null);
                reset();
              }}
              className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-background file:px-3 file:py-2 file:text-sm file:text-foreground"
            />
          </label>
        </div>

        <div className="mt-4 flex gap-2">
          <button
            onClick={() => void analisar()}
            disabled={!contaId || !arquivo || !!busy}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
          >
            {busy === "dry" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            Analisar (prévia)
          </button>
          {(preview || result) && (
            <button
              onClick={novoArquivo}
              className="rounded-lg border border-border px-4 py-2 text-sm text-muted hover:text-foreground"
            >
              Outro arquivo
            </button>
          )}
        </div>
      </div>

      {error && <ErrorBox msg={error} />}

      {preview && (
        <ResultCard titulo="Prévia (nada gravado ainda)" r={preview} labelNovos="Novos">
          <button
            onClick={() => void confirmar()}
            disabled={!!busy || (num(preview.inseridos) === 0 && num(preview.total_lidos) > 0)}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
          >
            {busy === "real" && <Loader2 className="h-4 w-4 animate-spin" />}
            Confirmar importação
          </button>
          {num(preview.inseridos) === 0 && num(preview.total_lidos) > 0 && (
            <span className="text-xs text-muted">Tudo já estava importado.</span>
          )}
        </ResultCard>
      )}

      {result && (
        <ResultCard titulo="Importação concluída" r={result} labelNovos="Inseridos">
          {num(result.sem_categoria) > 0 && (
            <button onClick={onGoFila} className="text-sm font-semibold text-primary hover:underline">
              Classificar os {num(result.sem_categoria)} sem categoria →
            </button>
          )}
        </ResultCard>
      )}
    </div>
  );
}

function ResultCard({
  titulo,
  r,
  labelNovos,
  children
}: {
  titulo: string;
  r: ContabImportResult;
  labelNovos: string;
  children?: React.ReactNode;
}) {
  const stats: Array<[string, React.ReactNode]> = [
    ["Lidos", num(r.total_lidos)],
    [labelNovos, num(r.inseridos)],
    ["Duplicados", num(r.duplicados)],
    ["Sem categoria", num(r.sem_categoria)],
    [
      "Soma",
      <span key="s" className={num(r.total_valor) < 0 ? "text-danger" : ""}>
        {fmtValor(r.total_valor)}
      </span>
    ]
  ];
  const ok = !!r.conferencia?.ok;
  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">{titulo}</h3>
        <span className="text-xs text-muted">Formato: {r.formato || "—"}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stats.map(([l, v]) => (
          <div key={l} className="rounded-lg border border-border bg-background px-3 py-2">
            <p className="text-[10px] uppercase tracking-wider text-muted">{l}</p>
            <p className="mt-0.5 font-mono text-base text-foreground">{v}</p>
          </div>
        ))}
      </div>
      <div
        className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
          ok ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10"
        }`}
      >
        {ok ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-success" />
        ) : (
          <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-danger" />
        )}
        <span className="text-foreground">
          Conferência {ok ? "OK" : "com divergência"}
          {r.conferencia?.detalhe ? ` — ${r.conferencia.detalhe}` : ""}
        </span>
      </div>
      {children && <div className="mt-4 flex items-center gap-3">{children}</div>}
    </div>
  );
}
