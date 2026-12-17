"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, X } from "lucide-react";
import { readableError } from "@/lib/api-error";
import { MONTHS_PT_BR, buildYearOptions } from "@/lib/format";
import {
  contabFetch,
  fmtValor,
  isNotAvailable,
  MESES_CURTO,
  num,
  pctBloco,
  periodo,
  ym
} from "@/lib/contabil";
import type {
  ContabComprovacaoResumo,
  ContabDreResponse,
  ContabDreRow,
  ContabLancamento,
  ContabLancamentosResponse
} from "@/types";
import { ComprovacaoDialog } from "./comprovacao-dialog";
import { ErrorBox, inputCls, LancamentosTable, Unavailable, type ContabMeta } from "./shared";

type Modo = "anual" | "mensal";

// Subtotal entra DEPOIS do ultimo codigo listado aqui que aparecer na tabela.
// Codigo desconhecido vai pro fim.
const SUBTOTAL_APOS: Record<string, string[]> = {
  receita_liquida: ["impostos_receita", "receita_bruta"],
  lucro_bruto: ["custo_servicos"],
  resultado_operacional: ["software_saas", "desp_comerciais", "desp_administrativas", "desp_pessoal"],
  resultado_antes_ir: ["a_classificar", "impostos_a_detalhar", "resultado_participacoes", "resultado_financeiro"],
  lucro_liquido: ["__fim__"]
};

const SUBTOTAL_ORDEM = ["receita_liquida", "lucro_bruto", "resultado_operacional", "resultado_antes_ir", "lucro_liquido"];

type Row = { kind: "linha"; row: ContabDreRow } | { kind: "subtotal"; row: ContabDreRow };

function montarLinhas(linhas: ContabDreRow[], subtotais: ContabDreRow[], ordem: Map<string, number>): Row[] {
  const sorted = [...linhas].sort((a, b) => (ordem.get(a.codigo) ?? 999) - (ordem.get(b.codigo) ?? 999));
  const out: Row[] = sorted.map((row) => ({ kind: "linha", row }));
  const subs = [...subtotais].sort(
    (a, b) =>
      (SUBTOTAL_ORDEM.indexOf(a.codigo) + 1 || 99) - (SUBTOTAL_ORDEM.indexOf(b.codigo) + 1 || 99)
  );
  for (const s of subs) {
    const ancoras = SUBTOTAL_APOS[s.codigo];
    let idx = -1;
    if (ancoras && !ancoras.includes("__fim__")) {
      for (const cod of ancoras) {
        const i = out.findIndex((r) => r.kind === "linha" && r.row.codigo === cod);
        if (i >= 0) {
          idx = i;
          break;
        }
      }
      // pula subtotais ja inseridos logo depois da ancora
      if (idx >= 0) while (idx + 1 < out.length && out[idx + 1].kind === "subtotal") idx++;
    }
    if (idx < 0) out.push({ kind: "subtotal", row: s });
    else out.splice(idx + 1, 0, { kind: "subtotal", row: s });
  }
  return out;
}

// Indicador discreto de % comprovado da linha (vem de /comprovacao/resumo)
function PctComprovado({ pct }: { pct: number | null }) {
  if (pct == null) return null;
  const tone = pct >= 95 ? "text-success" : pct >= 70 ? "text-warning" : "text-danger";
  return (
    <span className={`ml-2 text-[10px] font-medium tabular-nums opacity-80 ${tone}`} title={`${pct.toFixed(1)}% do valor comprovado (NF, comprovante ou dispensado)`}>
      {Math.floor(pct)}%
    </span>
  );
}

interface Drill {
  codigo: string;
  nome: string;
  mes: number | null; // null = ano inteiro
}

export function DrePanel({
  meta,
  onGoFila,
  onGoContador
}: {
  meta: ContabMeta;
  onGoFila: () => void;
  onGoContador: () => void;
}) {
  const now = new Date();
  const [modo, setModo] = useState<Modo>("anual");
  const [ano, setAno] = useState(now.getFullYear());
  const [mes, setMes] = useState(now.getMonth() + 1);
  const [data, setData] = useState<ContabDreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [resumo, setResumo] = useState<ContabComprovacaoResumo | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const p = new URLSearchParams({ ano: String(ano) });
      if (modo === "mensal") p.set("mes", String(mes));
      // resumo de comprovacao em paralelo; falha silenciosa (backend pode nao ter a rota ainda)
      const [res, rc] = await Promise.all([
        contabFetch(`/dre?${p.toString()}`) as Promise<ContabDreResponse>,
        contabFetch(`/comprovacao/resumo?${p.toString()}`).catch(() => null)
      ]);
      setData(res);
      setResumo((rc as ContabComprovacaoResumo | null) ?? null);
      setUnavailable(false);
    } catch (err: any) {
      if (isNotAvailable(err)) setUnavailable(true);
      else setError(readableError(err, "Falha ao carregar a DRE."));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [ano, mes, modo]);

  useEffect(() => {
    void load();
  }, [load]);

  const ordem = new Map(meta.linhas.map((l) => [l.codigo, l.ordem]));
  const pctPorLinha = new Map((resumo?.por_linha ?? []).map((r) => [r.codigo, pctBloco(r)]));
  const meses: number[] = data?.meses?.length ? data.meses : modo === "mensal" ? [mes] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const showTotal = modo === "anual";
  const dreLinhas = (data?.linhas ?? []).filter((l) => !l.grupo || l.grupo === "dre");
  const rows = data ? montarLinhas(dreLinhas, data.subtotais ?? [], ordem) : [];
  const pend = data?.pendencias;
  const temPend = !!pend && (num(pend.sem_categoria) > 0 || num(pend.duvida) > 0 || num(pend.contador) > 0);

  const cell = (row: ContabDreRow, m: number | null, opts: { clickable: boolean; bold?: boolean }) => {
    const v = m == null ? num(row.total) : num(row.valores?.[ym(ano, m)]);
    const content = (
      <span className={`font-mono tabular-nums ${v < 0 ? "text-danger" : v === 0 ? "text-muted/60" : ""}`}>
        {v === 0 ? "—" : fmtValor(v)}
      </span>
    );
    return (
      <td
        key={m ?? "total"}
        className={`whitespace-nowrap px-3 py-2 text-right ${opts.bold ? "font-semibold" : ""} ${
          m == null ? "border-l border-border bg-background/40" : ""
        }`}
      >
        {opts.clickable && v !== 0 ? (
          <button
            onClick={() => setDrill({ codigo: row.codigo, nome: row.nome, mes: m })}
            className="rounded px-1 hover:bg-primary/10 hover:underline"
            title="Ver lançamentos"
          >
            {content}
          </button>
        ) : (
          content
        )}
      </td>
    );
  };

  const header = (
    <thead>
      <tr className="border-b border-border">
        <th className="sticky left-0 z-10 min-w-[280px] bg-surface px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted">
          Linha
        </th>
        {meses.map((m) => (
          <th key={m} className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold uppercase tracking-wider text-muted">
            {modo === "mensal" ? `${MONTHS_PT_BR[m - 1]}/${ano}` : MESES_CURTO[m - 1]}
          </th>
        ))}
        {showTotal && (
          <th className="whitespace-nowrap border-l border-border bg-background/40 px-3 py-3 text-right text-xs font-semibold uppercase tracking-wider text-muted">
            Total
          </th>
        )}
      </tr>
    </thead>
  );

  return (
    <div className="space-y-4">
      {/* Controles */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-surface p-1">
          {(["mensal", "anual"] as Modo[]).map((m) => (
            <button
              key={m}
              onClick={() => setModo(m)}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                modo === m ? "bg-primary text-black" : "text-muted hover:text-foreground"
              }`}
            >
              {m === "mensal" ? "Mensal" : "Anual"}
            </button>
          ))}
        </div>
        {modo === "mensal" && (
          <select value={mes} onChange={(e) => setMes(parseInt(e.target.value, 10))} className={inputCls}>
            {MONTHS_PT_BR.map((n, i) => (
              <option key={n} value={i + 1}>
                {n}
              </option>
            ))}
          </select>
        )}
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
        <span className="ml-auto text-xs text-muted">
          {resumo && pctBloco(resumo.dre) != null && (
            <span title="% do valor das linhas da DRE com NF, comprovante ou dispensa">
              DRE comprovada <strong className="text-foreground">{Math.floor(pctBloco(resumo.dre) as number)}%</strong> ·{" "}
            </span>
          )}
          Valores em R$ · clique num valor pra ver os lançamentos
        </span>
      </div>

      {unavailable && <Unavailable />}
      {error && <ErrorBox msg={error} />}

      {temPend && pend && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm">
          <AlertTriangle className="h-4 w-4 text-warning" />
          <span className="text-foreground">Pendências:</span>
          <button onClick={onGoFila} className="text-foreground hover:underline">
            <strong>{num(pend.sem_categoria)}</strong> sem categoria
          </button>
          <button onClick={onGoFila} className="text-foreground hover:underline">
            <strong>{num(pend.duvida)}</strong> em dúvida
          </button>
          <button onClick={onGoContador} className="text-foreground hover:underline">
            <strong>{num(pend.contador)}</strong> pro contador
          </button>
          <button onClick={onGoFila} className="ml-auto text-xs font-semibold text-primary hover:underline">
            Abrir fila “A classificar” →
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="py-16 text-center">
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-primary" />
        </div>
      ) : data ? (
        <>
          <div className="overflow-x-auto rounded-xl border border-border bg-surface">
            <table className="w-full text-sm">
              {header}
              <tbody>
                {rows.map((r) =>
                  r.kind === "linha" ? (
                    <tr key={r.row.codigo} className="border-b border-border hover:bg-background/60">
                      <td
                        className={`sticky left-0 z-10 bg-surface px-4 py-2 ${
                          r.row.codigo === "a_classificar" ? "italic text-warning" : "text-foreground"
                        }`}
                      >
                        {r.row.nome}
                        <PctComprovado pct={pctPorLinha.get(r.row.codigo) ?? null} />
                      </td>
                      {meses.map((m) => cell(r.row, m, { clickable: true }))}
                      {showTotal && cell(r.row, null, { clickable: true })}
                    </tr>
                  ) : (
                    <tr
                      key={`sub-${r.row.codigo}`}
                      className={`border-b border-border bg-background/60 ${
                        r.row.codigo === "lucro_liquido" ? "border-t-2 border-t-primary/40" : ""
                      }`}
                    >
                      <td
                        className={`sticky left-0 z-10 bg-background px-4 py-2 font-semibold ${
                          r.row.codigo === "lucro_liquido" ? "text-primary" : "text-foreground"
                        }`}
                      >
                        {r.row.nome}
                      </td>
                      {meses.map((m) => cell(r.row, m, { clickable: false, bold: true }))}
                      {showTotal && cell(r.row, null, { clickable: false, bold: true })}
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>

          {/* Fora da DRE */}
          <div>
            <h3 className="mb-1 text-sm font-semibold text-foreground">Fora da DRE (controle)</h3>
            <p className="mb-2 text-xs text-muted">
              Movimentações que não são receita nem despesa da Caracol BR — não entram no resultado.
            </p>
            <div className="overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="w-full text-sm">
                {header}
                <tbody>
                  {(data.fora_dre ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={meses.length + 2} className="py-6 text-center text-sm text-muted">
                        Nada no período.
                      </td>
                    </tr>
                  ) : (
                    [...data.fora_dre]
                      .sort((a, b) => (ordem.get(a.codigo) ?? 999) - (ordem.get(b.codigo) ?? 999))
                      .map((row) => (
                        <tr key={row.codigo} className="border-b border-border last:border-b-0 hover:bg-background/60">
                          <td className="sticky left-0 z-10 bg-surface px-4 py-2 text-foreground">
                            {row.nome}
                            <PctComprovado pct={pctPorLinha.get(row.codigo) ?? null} />
                          </td>
                          {meses.map((m) => cell(row, m, { clickable: true }))}
                          {showTotal && cell(row, null, { clickable: true })}
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {drill && (
        <DrillDrawer
          drill={drill}
          ano={ano}
          meta={meta}
          onClose={() => setDrill(null)}
          onChanged={() => void load()}
        />
      )}
    </div>
  );
}

function DrillDrawer({
  drill,
  ano,
  meta,
  onClose,
  onChanged
}: {
  drill: Drill;
  ano: number;
  meta: ContabMeta;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [items, setItems] = useState<ContabLancamento[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [seloDe, setSeloDe] = useState<ContabLancamento | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const per = periodo(ano, drill.mes);
      const p = new URLSearchParams({ dre_linha: drill.codigo, de: per.de, ate: per.ate, limit: "500", offset: "0" });
      const res: ContabLancamentosResponse = await contabFetch(`/lancamentos?${p.toString()}`);
      setItems(res?.items ?? []);
      setTotal(num(res?.total));
    } catch (err) {
      setError(readableError(err, "Falha ao carregar lançamentos."));
    } finally {
      setLoading(false);
    }
  }, [ano, drill]);

  useEffect(() => {
    void load();
  }, [load]);

  const close = () => {
    if (dirty) onChanged();
    onClose();
  };

  const soma = items.reduce((s, l) => s + num(l.valor), 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={close}>
      <div
        className="flex h-full w-full max-w-5xl flex-col border-l border-border bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-primary">
              {drill.mes ? `${MONTHS_PT_BR[drill.mes - 1]}/${ano}` : `Ano ${ano}`}
            </p>
            <h2 className="text-lg font-semibold text-foreground">{drill.nome}</h2>
            <p className="mt-0.5 text-xs text-muted">
              {total} lançamento(s) · soma{" "}
              <span className={`font-mono ${soma < 0 ? "text-danger" : "text-foreground"}`}>{fmtValor(soma)}</span>
              {total > items.length ? ` (mostrando ${items.length})` : ""}
            </p>
          </div>
          <button onClick={close} className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {error && (
            <div className="p-4">
              <ErrorBox msg={error} />
            </div>
          )}
          <LancamentosTable
            items={items}
            loading={loading}
            meta={meta}
            aprender={false}
            onPatched={(l) => {
              setDirty(true);
              setItems((prev) => prev.map((x) => (x.id === l.id ? l : x)));
            }}
            onRuleApplied={() => setDirty(true)}
            onSeloClick={setSeloDe}
          />
        </div>
      </div>
      {seloDe && (
        <div onClick={(e) => e.stopPropagation()}>
          <ComprovacaoDialog
            lancamento={seloDe}
            onClose={() => setSeloDe(null)}
            onDone={(upd) => {
              setSeloDe(null);
              setDirty(true);
              if (upd) setItems((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
              else void load();
            }}
          />
        </div>
      )}
    </div>
  );
}
