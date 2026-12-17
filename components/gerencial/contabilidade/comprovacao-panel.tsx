"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link2, Loader2, Paperclip, RefreshCw, ShieldOff, Sparkles, Unlink, X } from "lucide-react";
import { useToast } from "@/lib/toast-context";
import { MONTHS_PT_BR, buildYearOptions } from "@/lib/format";
import {
  candidatoPatch,
  comprovacaoError,
  contabFetch,
  fmtData,
  fmtValor,
  isNotAvailable,
  isSeloPendente,
  nfTipoLabel,
  num,
  pctBloco,
  periodo,
  SELO_LABEL,
  SELOS,
  unwrapLancamento
} from "@/lib/contabil";
import type {
  ContabComprovacao,
  ContabComprovacaoResumo,
  ContabLancamento,
  ContabLancamentosResponse,
  ContabSugerirResponse
} from "@/types";
import { ErrorBox, inputCls, SeloBadge, Unavailable, ValorText, type ContabMeta } from "./shared";
import {
  ComprovacaoDialog,
  desvincularBody,
  enviarComprovante,
  podeDesvincular,
  type ComprovacaoAcao
} from "./comprovacao-dialog";

const LIST_LIMIT = 500;

type Filtro = ContabComprovacao | "pendente" | "comprovado" | "";

const CARD_TONE: Record<ContabComprovacao, string> = {
  nf: "border-success/30",
  comprovante: "border-success/30",
  dispensado: "border-border",
  so_extrato: "border-warning/40",
  sem_documento: "border-danger/40"
};

const CARD_TEXT: Record<ContabComprovacao, string> = {
  nf: "text-success",
  comprovante: "text-success",
  dispensado: "text-muted",
  so_extrato: "text-warning",
  sem_documento: "text-danger"
};

function pctTone(pct: number | null, kind: "bg" | "text"): string {
  if (pct == null) return kind === "bg" ? "bg-border" : "text-muted";
  const c = pct >= 95 ? "success" : pct >= 70 ? "warning" : "danger";
  return `${kind}-${c}`;
}

function saiDoFiltro(filtro: Filtro, s: ContabComprovacao | null | undefined): boolean {
  if (!filtro) return false;
  if (filtro === "pendente") return !isSeloPendente(s);
  if (filtro === "comprovado") return isSeloPendente(s);
  return s !== filtro;
}

export function ComprovacaoPanel({ meta }: { meta: ContabMeta }) {
  const toast = useToast();
  const now = new Date();
  const [ano, setAno] = useState(now.getFullYear());
  const [mes, setMes] = useState<number>(now.getMonth() + 1); // 0 = ano inteiro
  const [filtro, setFiltro] = useState<Filtro>("pendente");

  const [resumo, setResumo] = useState<ContabComprovacaoResumo | null>(null);
  const [items, setItems] = useState<ContabLancamento[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  const [dialog, setDialog] = useState<{ l: ContabLancamento; acao: ComprovacaoAcao } | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadFor = useRef<string | null>(null);

  const [sugestao, setSugestao] = useState<ContabSugerirResponse | null>(null);
  const [sugerindo, setSugerindo] = useState(false);

  const qs = useMemo(() => {
    const p = new URLSearchParams({ ano: String(ano) });
    if (mes) p.set("mes", String(mes));
    return p.toString();
  }, [ano, mes]);

  const reloadResumo = useCallback(() => {
    contabFetch(`/comprovacao/resumo?${qs}`)
      .then((rc) => setResumo(rc))
      .catch(() => {});
  }, [qs]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const per = periodo(ano, mes || null);
      const p = new URLSearchParams({ de: per.de, ate: per.ate, limit: String(LIST_LIMIT), offset: "0" });
      if (filtro) p.set("comprovacao", filtro);
      const [rc, rl] = await Promise.all([
        contabFetch(`/comprovacao/resumo?${qs}`) as Promise<ContabComprovacaoResumo>,
        contabFetch(`/lancamentos?${p.toString()}`) as Promise<ContabLancamentosResponse>
      ]);
      setResumo(rc);
      const list = [...(rl?.items ?? [])].sort((a, b) => Math.abs(num(b.valor)) - Math.abs(num(a.valor)));
      setItems(list);
      setTotal(num(rl?.total));
      setUnavailable(false);
    } catch (err: any) {
      if (isNotAvailable(err)) setUnavailable(true);
      else setError(comprovacaoError(err, "Falha ao carregar a comprovação."));
      setResumo(null);
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [ano, mes, filtro, qs]);

  useEffect(() => {
    void load();
  }, [load]);

  // Atualiza a linha (ou tira da lista se saiu do filtro) e refaz o resumo
  const applyUpdate = (upd: ContabLancamento | null) => {
    if (!upd) {
      void load();
      return;
    }
    if (saiDoFiltro(filtro, upd.comprovacao)) {
      setItems((prev) => prev.filter((x) => x.id !== upd.id));
      setTotal((t) => Math.max(0, t - 1));
    } else setItems((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
    reloadResumo();
  };

  const desvincular = async (l: ContabLancamento) => {
    setRowBusy(l.id);
    try {
      const res = await contabFetch(`/lancamentos/${l.id}`, {
        method: "PATCH",
        body: JSON.stringify(desvincularBody(l))
      });
      toast.success("Vínculo removido.");
      applyUpdate(unwrapLancamento(res));
    } catch (err) {
      toast.error(comprovacaoError(err, "Falha ao desvincular."));
    } finally {
      setRowBusy(null);
    }
  };

  const onFile = async (file: File) => {
    const id = uploadFor.current;
    uploadFor.current = null;
    if (!id) return;
    setRowBusy(id);
    try {
      const upd = await enviarComprovante(id, file);
      toast.success("Comprovante anexado.");
      applyUpdate(upd);
    } catch (err) {
      toast.error(comprovacaoError(err, "Falha ao enviar comprovante."));
    } finally {
      setRowBusy(null);
    }
  };

  // Previa: aplicar=false. So grava no clique de confirmacao do modal.
  const sugerir = async () => {
    setSugerindo(true);
    try {
      const res: ContabSugerirResponse = await contabFetch(`/comprovacao/sugerir?${qs}`, {
        method: "POST",
        body: JSON.stringify({ aplicar: false })
      });
      setSugestao(res);
    } catch (err) {
      toast.error(comprovacaoError(err, "Falha ao sugerir vínculos."));
    } finally {
      setSugerindo(false);
    }
  };

  const porSelo = resumo?.total?.por_selo ?? {};
  const totalQtd = num(resumo?.total?.qtd);
  const pctDre = pctBloco(resumo?.dre);
  const pctTotal = pctBloco(resumo?.total);
  const ordem = new Map(meta.linhas.map((l) => [l.codigo, l.ordem]));
  const porLinha = [...(resumo?.por_linha ?? [])]
    .filter((r) => num(r.qtd) > 0)
    .sort((a, b) => (ordem.get(a.codigo) ?? 999) - (ordem.get(b.codigo) ?? 999));

  return (
    <div className="space-y-4">
      {/* Controles */}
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
        <button
          onClick={() => void sugerir()}
          disabled={sugerindo || unavailable}
          className="ml-auto flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
          title="Procura NFs pagas/recebidas (BRL, valor ±R$0,05, data ±7 dias) que casam com os pendentes. Mostra a prévia antes de gravar."
        >
          {sugerindo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Sugerir vínculos com NF
        </button>
      </div>

      {unavailable && <Unavailable detail="rotas de comprovação ainda não publicadas (migration 087)" />}
      {error && <ErrorBox msg={error} />}

      {resumo && (
        <>
          {/* Headline */}
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-xl border border-border bg-surface px-4 py-3">
            <span className="text-sm text-muted">
              DRE comprovada:{" "}
              <strong className={`text-lg ${pctTone(pctDre, "text")}`}>
                {pctDre == null ? "—" : `${pctDre.toFixed(1).replace(".", ",")}%`}
              </strong>
            </span>
            <span className="text-sm text-muted">
              Total (com fora da DRE):{" "}
              <strong className="text-foreground">
                {pctTotal == null ? "—" : `${pctTotal.toFixed(1).replace(".", ",")}%`}
              </strong>
            </span>
            <span className="text-xs text-muted">
              {num(resumo.total?.pendente_qtd)} pendente(s) de {totalQtd} · percentual por valor absoluto
            </span>
          </div>

          {/* Cards por selo */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {SELOS.map((k) => {
              const r = porSelo[k];
              const active = filtro === k;
              return (
                <button
                  key={k}
                  onClick={() => setFiltro(active ? "pendente" : k)}
                  className={`rounded-xl border bg-surface p-3 text-left transition-colors hover:bg-background ${
                    CARD_TONE[k]
                  } ${active ? "ring-1 ring-primary" : ""}`}
                  title="Filtrar a lista por esse selo"
                >
                  <p className={`text-xs font-semibold uppercase tracking-wider ${CARD_TEXT[k]}`}>{SELO_LABEL[k]}</p>
                  <p className="mt-1 text-xl font-semibold text-foreground">{num(r?.qtd)}</p>
                  <p className="text-xs text-muted">
                    R$ <ValorText v={r?.soma_abs ?? 0} />
                  </p>
                </button>
              );
            })}
          </div>

          {/* % comprovado por linha da DRE */}
          {porLinha.length > 0 && (
            <div className="rounded-xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-semibold text-foreground">% comprovado por linha (por valor)</h3>
              <div className="space-y-2">
                {porLinha.map((r) => {
                  const pct = pctBloco(r);
                  const pendente = Math.max(0, num(r.soma_abs) - num(r.comprovado_abs));
                  return (
                    <div
                      key={r.codigo}
                      className="grid grid-cols-[minmax(160px,260px)_1fr_auto] items-center gap-3 text-sm"
                    >
                      <span className={`truncate ${r.grupo === "fora_dre" ? "text-muted" : "text-foreground"}`} title={r.nome}>
                        {r.nome}
                        {r.grupo === "fora_dre" ? " (fora da DRE)" : ""}
                      </span>
                      <div className="h-2 overflow-hidden rounded-full bg-background">
                        <div className={`h-full ${pctTone(pct, "bg")}`} style={{ width: `${pct ?? 0}%` }} />
                      </div>
                      <span className="whitespace-nowrap text-right text-xs text-muted">
                        <span className={`font-semibold ${pctTone(pct, "text")}`}>
                          {pct == null ? "—" : `${Math.floor(pct)}%`}
                        </span>
                        {num(r.pendente_qtd) > 0 && (
                          <>
                            {" · "}
                            {num(r.pendente_qtd)} pendente(s) · R$ {fmtValor(pendente)}
                          </>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Lista */}
      {!unavailable && (
        <div className="rounded-xl border border-border bg-surface">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <span className="text-sm font-semibold text-foreground">Lançamentos</span>
            <select
              value={filtro}
              onChange={(e) => setFiltro(e.target.value as Filtro)}
              className={`${inputCls} py-1.5 text-xs`}
            >
              <option value="pendente">Pendentes (só extrato / sem documento)</option>
              <option value="comprovado">Comprovados (NF / comprovante / dispensado)</option>
              <option value="">Todos</option>
              {SELOS.map((s) => (
                <option key={s} value={s}>
                  {SELO_LABEL[s]}
                </option>
              ))}
            </select>
            <span className="ml-auto text-xs text-muted">
              {total} lançamento(s){total > items.length ? ` · mostrando ${items.length}` : ""} · maior valor primeiro
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  {["Data", "Conta", "Descrição", "Valor", "Categoria", "Comprovação", "Ações"].map((h) => (
                    <th
                      key={h}
                      className={`whitespace-nowrap px-3 py-3 text-xs font-semibold uppercase tracking-wider text-muted ${
                        h === "Valor" ? "text-right" : "text-left"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center">
                      <Loader2 className="mx-auto h-5 w-5 animate-spin text-primary" />
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-sm text-muted">
                      {filtro === "pendente" ? "Nada pendente no período." : "Nenhum lançamento."}
                    </td>
                  </tr>
                ) : (
                  items.map((l) => {
                    const busy = rowBusy === l.id;
                    const act =
                      "rounded-md border border-border p-1.5 text-muted hover:border-primary/50 hover:text-foreground disabled:opacity-40";
                    return (
                      <tr
                        key={l.id}
                        className={`border-b border-border last:border-b-0 hover:bg-background ${busy ? "opacity-60" : ""}`}
                      >
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">{fmtData(l.data)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">{l.conta_nome}</td>
                        <td className="min-w-[220px] px-3 py-2.5 text-foreground">{l.descricao}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <ValorText v={l.valor} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">{l.categoria_nome ?? "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <SeloBadge l={l} onClick={() => setDialog({ l, acao: "menu" })} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <div className="flex items-center gap-1">
                            <button
                              disabled={busy}
                              onClick={() => setDialog({ l, acao: "nf" })}
                              className={act}
                              title="Vincular NF"
                            >
                              <Link2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => {
                                uploadFor.current = l.id;
                                fileRef.current?.click();
                              }}
                              className={act}
                              title="Anexar comprovante (PDF/imagem, até 15 MB)"
                            >
                              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => setDialog({ l, acao: "dispensar" })}
                              className={act}
                              title="Dispensar (pede motivo)"
                            >
                              <ShieldOff className="h-3.5 w-3.5" />
                            </button>
                            {podeDesvincular(l) && (
                              <button
                                disabled={busy}
                                onClick={() => void desvincular(l)}
                                className={`${act} hover:border-danger/50 hover:text-danger`}
                                title="Desvincular (volta pra pendente)"
                              >
                                <Unlink className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void onFile(f);
              else uploadFor.current = null;
            }}
          />
        </div>
      )}

      {dialog && (
        <ComprovacaoDialog
          lancamento={dialog.l}
          acao={dialog.acao}
          onClose={() => setDialog(null)}
          onDone={(upd) => {
            setDialog(null);
            applyUpdate(upd);
          }}
        />
      )}

      {sugestao && (
        <SugestaoModal
          data={sugestao}
          qs={qs}
          onClose={() => setSugestao(null)}
          onApplied={() => {
            setSugestao(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function SugestaoModal({
  data,
  qs,
  onClose,
  onApplied
}: {
  data: ContabSugerirResponse;
  qs: string;
  onClose: () => void;
  onApplied: () => void;
}) {
  const toast = useToast();
  const [escolhas, setEscolhas] = useState<Record<string, string>>({}); // lancamento_id -> `${tipo}:${id}`
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const itens = data.itens ?? [];
  const unicos = itens.filter((i) => i.unico && !i.conflito);
  const ambiguos = itens.filter((i) => !i.unico && (i.candidatos?.length ?? 0) > 0);
  const nEscolhas = Object.keys(escolhas).length;

  const confirmar = async () => {
    setBusy(true);
    setError("");
    try {
      let auto = 0;
      let conflitos = 0;
      if (unicos.length > 0) {
        const res: ContabSugerirResponse = await contabFetch(`/comprovacao/sugerir?${qs}`, {
          method: "POST",
          body: JSON.stringify({ aplicar: true })
        });
        auto = num(res?.aplicados);
        conflitos = num(res?.conflitos);
      }
      // Escolhas manuais dos ambiguos -> PATCH um a um
      let manual = 0;
      const falhas: string[] = [];
      for (const it of ambiguos) {
        const key = escolhas[it.lancamento.id];
        const c = it.candidatos.find((x) => `${x.tipo}:${x.id}` === key);
        if (!c) continue;
        try {
          await contabFetch(`/lancamentos/${it.lancamento.id}`, {
            method: "PATCH",
            body: JSON.stringify(candidatoPatch(c))
          });
          manual++;
        } catch (err) {
          falhas.push(`${it.lancamento.descricao}: ${comprovacaoError(err, "falhou")}`);
        }
      }
      toast.success(
        `${auto + manual} lançamento(s) vinculado(s) a NF${conflitos ? ` · ${conflitos} conflito(s) ignorado(s)` : ""}.`
      );
      if (falhas.length) setError(`Não vinculados: ${falhas.join(" · ")}`);
      else onApplied();
    } catch (err) {
      setError(comprovacaoError(err, "Falha ao aplicar vínculos."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-border bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-primary">Prévia — nada foi gravado ainda</p>
            <h2 className="text-lg font-semibold text-foreground">Sugestão de vínculos com NF</h2>
            <p className="mt-0.5 text-xs text-muted">
              {num(data.analisados)} pendente(s) analisado(s) · {num(data.com_candidato)} com candidata ·{" "}
              {num(data.unicos)} único(s) · {num(data.ambiguos)} ambíguo(s)
              {num(data.conflitos) ? ` · ${num(data.conflitos)} conflito(s)` : ""}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {unicos.length === 0 && ambiguos.length === 0 && (
            <p className="text-sm text-muted">Nenhuma NF casou com os lançamentos pendentes do período.</p>
          )}

          {unicos.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-foreground">
                {unicos.length} vínculo(s) automático(s){" "}
                <span className="font-normal text-muted">— uma única NF casa</span>
              </h3>
              <div className="divide-y divide-border rounded-lg border border-border text-sm">
                {unicos.map((it) => {
                  const c = it.candidatos?.[0];
                  return (
                    <div key={it.lancamento.id} className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-x-3">
                        <span className="text-muted">{fmtData(it.lancamento.data)}</span>
                        <span className="min-w-0 flex-1 truncate text-foreground">{it.lancamento.descricao}</span>
                        <ValorText v={it.lancamento.valor} />
                      </div>
                      {c && (
                        <p className="text-xs text-success">
                          → NF {nfTipoLabel(c.tipo)} {c.numero ?? "s/n"}
                          {c.contraparte ? ` · ${c.contraparte}` : ""}
                          {c.valor != null ? ` · ${fmtValor(c.valor)}` : ""}
                          {c.data ? ` · ${fmtData(c.data)}` : ""}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {ambiguos.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-foreground">
                {ambiguos.length} com mais de uma candidata{" "}
                <span className="font-normal text-muted">— escolha (opcional) ou deixe em branco</span>
              </h3>
              <div className="space-y-3">
                {ambiguos.map((it) => (
                  <div key={it.lancamento.id} className="rounded-lg border border-border">
                    <div className="flex flex-wrap items-center gap-3 border-b border-border bg-background/40 px-3 py-2 text-sm">
                      <span className="text-muted">{fmtData(it.lancamento.data)}</span>
                      <span className="min-w-0 flex-1 truncate text-foreground">{it.lancamento.descricao}</span>
                      <ValorText v={it.lancamento.valor} />
                    </div>
                    <div className="divide-y divide-border">
                      {it.candidatos.map((c) => {
                        const key = `${c.tipo}:${c.id}`;
                        return (
                          <label
                            key={key}
                            className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-xs hover:bg-background"
                          >
                            <input
                              type="radio"
                              name={`sug-${it.lancamento.id}`}
                              checked={escolhas[it.lancamento.id] === key}
                              onChange={() => setEscolhas((p) => ({ ...p, [it.lancamento.id]: key }))}
                              className="accent-[hsl(var(--primary))]"
                            />
                            <span className="text-foreground">
                              NF {c.numero ?? "s/n"}
                              {c.contraparte ? ` · ${c.contraparte}` : ""}
                            </span>
                            <span className="text-muted">({nfTipoLabel(c.tipo)})</span>
                            {c.data && <span className="text-muted">{fmtData(c.data)}</span>}
                            {c.dif_dias != null && <span className="text-muted">{Math.abs(c.dif_dias)}d</span>}
                            <span className="ml-auto font-mono text-muted">
                              {c.valor != null ? fmtValor(c.valor) : "—"}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {escolhas[it.lancamento.id] && (
                      <button
                        onClick={() =>
                          setEscolhas((p) => {
                            const n = { ...p };
                            delete n[it.lancamento.id];
                            return n;
                          })
                        }
                        className="px-3 py-1 text-[11px] text-muted hover:text-foreground"
                      >
                        limpar escolha
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <ErrorBox msg={error} />}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-border px-4 py-2 text-sm text-muted hover:text-foreground"
          >
            Cancelar
          </button>
          <button
            onClick={() => void confirmar()}
            disabled={busy || (unicos.length === 0 && nEscolhas === 0)}
            className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Confirmar e aplicar {unicos.length + nEscolhas} vínculo(s)
          </button>
        </div>
      </div>
    </div>
  );
}
