"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, ExternalLink, Loader2, RefreshCw, Upload } from "lucide-react";
import { readableError } from "@/lib/api-error";
import { useToast } from "@/lib/toast-context";
import { MONTHS_PT_BR, buildYearOptions, formatDateTimeShort } from "@/lib/format";
import { contabFetch, downloadFile, isNotAvailable, ym } from "@/lib/contabil";
import type { ContabConta, ContabDocumento } from "@/types";
import { ErrorBox, inputCls, Unavailable } from "./shared";

function fmtBytes(n: number | null | undefined): string {
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const TIPO_LABEL: Record<string, string> = { extrato: "Extrato", fatura: "Fatura", comprovante: "Comprovante", outro: "Outro" };

export function DocumentosPanel({ contas }: { contas: ContabConta[] }) {
  const toast = useToast();
  const now = new Date();
  const [ano, setAno] = useState(now.getFullYear());
  const [mes, setMes] = useState<number | 0>(now.getMonth() + 1); // 0 = ano inteiro
  const [docs, setDocs] = useState<ContabDocumento[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [baixando, setBaixando] = useState<"" | "mes" | "ano">("");

  // Upload avulso
  const fileRef = useRef<HTMLInputElement>(null);
  const [upConta, setUpConta] = useState("");
  const [upTipo, setUpTipo] = useState<"extrato" | "fatura" | "comprovante" | "outro">("outro");
  const [upComp, setUpComp] = useState(ym(now.getFullYear(), now.getMonth() + 1));
  const [upFile, setUpFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const p = new URLSearchParams({ ano: String(ano) });
      if (mes) p.set("mes", String(mes));
      const res = await contabFetch(`/documentos?${p.toString()}`);
      setDocs(Array.isArray(res) ? res : res?.items ?? []);
      setUnavailable(false);
    } catch (err: any) {
      if (isNotAvailable(err)) setUnavailable(true);
      else setError(readableError(err, "Falha ao carregar documentos."));
      setDocs([]);
    } finally {
      setLoading(false);
    }
  }, [ano, mes]);

  useEffect(() => {
    void load();
  }, [load]);

  const contaNome = (d: ContabDocumento) =>
    d.conta_nome || contas.find((c) => c.id === d.conta_id)?.nome || (d.conta_id ? d.conta_id : "Sem conta");

  const grupos = new Map<string, ContabDocumento[]>();
  for (const d of [...docs].sort((a, b) => (b.competencia || "").localeCompare(a.competencia || ""))) {
    const k = contaNome(d);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k)!.push(d);
  }

  const abrir = async (d: ContabDocumento) => {
    try {
      const res = await contabFetch(`/documentos/${d.id}/url`);
      const url = typeof res === "string" ? res : res?.url ?? res?.signed_url;
      if (url) window.open(url, "_blank");
      else toast.error("Backend não devolveu a URL do documento.");
    } catch (err) {
      toast.error(readableError(err, "Falha ao abrir documento."));
    }
  };

  const pacote = async (escopo: "mes" | "ano") => {
    setBaixando(escopo);
    try {
      const p = new URLSearchParams({ ano: String(ano) });
      if (escopo === "mes" && mes) p.set("mes", String(mes));
      const nome = escopo === "mes" && mes ? `caracol-contabil-${ym(ano, mes)}.zip` : `caracol-contabil-${ano}.zip`;
      await downloadFile(`/pacote?${p.toString()}`, nome);
    } catch (err) {
      toast.error(readableError(err, "Falha ao gerar o pacote."));
    } finally {
      setBaixando("");
    }
  };

  const upload = async () => {
    if (!upFile) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("arquivo", upFile);
      if (upConta) fd.append("conta_id", upConta);
      fd.append("tipo", upTipo);
      if (upComp) fd.append("competencia", upComp);
      await contabFetch("/documentos", { method: "POST", body: fd });
      toast.success("Documento enviado.");
      setUpFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (err) {
      toast.error(readableError(err, "Falha ao enviar documento."));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={mes} onChange={(e) => setMes(parseInt(e.target.value, 10))} className={inputCls}>
          <option value={0}>Ano inteiro</option>
          {MONTHS_PT_BR.map((n, i) => (
            <option key={n} value={i + 1}>
              {n}
            </option>
          ))}
        </select>
        <select value={ano} onChange={(e) => setAno(parseInt(e.target.value, 10))} className={inputCls}>
          {buildYearOptions().map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="rounded-lg border border-border bg-surface p-2 text-muted hover:text-foreground disabled:opacity-50"
          title="Atualizar"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
        <div className="ml-auto flex gap-2">
          <button
            onClick={() => void pacote("mes")}
            disabled={!mes || !!baixando}
            title={!mes ? "Escolha um mês" : "DRE + lançamentos + extratos + NFs + comprovantes do mês (zip)"}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground hover:border-primary/50 disabled:opacity-50"
          >
            {baixando === "mes" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Baixar pacote do mês
          </button>
          <button
            onClick={() => void pacote("ano")}
            disabled={!!baixando}
            title="DRE + lançamentos + extratos + NFs + comprovantes do ano (zip)"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
          >
            {baixando === "ano" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Baixar pacote do ano
          </button>
        </div>
      </div>

      {unavailable && <Unavailable />}
      {error && <ErrorBox msg={error} />}

      {/* Lista */}
      <div className="rounded-xl border border-border bg-surface">
        {loading ? (
          <div className="py-12 text-center">
            <Loader2 className="mx-auto h-5 w-5 animate-spin text-primary" />
          </div>
        ) : docs.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted">Nenhum documento no período.</p>
        ) : (
          Array.from(grupos.entries()).map(([conta, lista]) => (
            <div key={conta} className="border-b border-border last:border-b-0">
              <p className="bg-background/50 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-muted">
                {conta}
              </p>
              <table className="w-full text-sm">
                <tbody>
                  {lista.map((d) => (
                    <tr key={d.id} className="border-t border-border hover:bg-background/60">
                      <td className="w-24 px-4 py-2 text-xs text-muted">{TIPO_LABEL[d.tipo] ?? d.tipo}</td>
                      <td className="w-24 px-2 py-2 font-mono text-xs text-muted">{d.competencia || "—"}</td>
                      <td className="px-2 py-2 text-foreground">{d.nome_original}</td>
                      <td className="w-20 px-2 py-2 text-right text-xs text-muted">{fmtBytes(d.tamanho_bytes)}</td>
                      <td className="w-40 px-2 py-2 text-right text-xs text-muted">
                        {formatDateTimeShort(d.uploaded_at)}
                      </td>
                      <td className="w-20 px-4 py-2 text-right">
                        <button
                          onClick={() => void abrir(d)}
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" /> Abrir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
      </div>

      {/* Upload avulso */}
      <div className="rounded-xl border border-border bg-surface p-5">
        <h3 className="text-sm font-semibold text-foreground">Enviar documento avulso</h3>
        <p className="mt-1 text-xs text-muted">
          Só guarda o arquivo (vai no pacote do contador). Pra gerar lançamentos use a aba Importar.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <select value={upConta} onChange={(e) => setUpConta(e.target.value)} className={inputCls}>
            <option value="">Sem conta</option>
            {contas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
          <select value={upTipo} onChange={(e) => setUpTipo(e.target.value as typeof upTipo)} className={inputCls}>
            <option value="extrato">Extrato</option>
            <option value="fatura">Fatura</option>
            <option value="comprovante">Comprovante</option>
            <option value="outro">Outro</option>
          </select>
          <input type="month" value={upComp} onChange={(e) => setUpComp(e.target.value)} className={inputCls} />
          <input
            ref={fileRef}
            type="file"
            onChange={(e) => setUpFile(e.target.files?.[0] ?? null)}
            className="text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-background file:px-3 file:py-2 file:text-sm file:text-foreground"
          />
          <button
            onClick={() => void upload()}
            disabled={!upFile || uploading}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Enviar
          </button>
        </div>
      </div>
    </div>
  );
}
