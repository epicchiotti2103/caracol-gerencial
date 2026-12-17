"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search, Tags } from "lucide-react";
import { readableError } from "@/lib/api-error";
import { useToast } from "@/lib/toast-context";
import { contabFetch, fmtValor, isNotAvailable, isSeloPendente, num, periodo, SELO_LABEL, SELOS } from "@/lib/contabil";
import type {
  ContabComprovacao,
  ContabConta,
  ContabLancamento,
  ContabLancamentosResponse,
  ContabStatus
} from "@/types";
import { ComprovacaoDialog } from "./comprovacao-dialog";
import {
  CategoriaSelect,
  ErrorBox,
  inputCls,
  LancamentosTable,
  StatusSelect,
  Unavailable,
  type ContabMeta
} from "./shared";

const PAGE = 100;
const FETCH_ALL_PAGE = 500;
const FETCH_ALL_CAP = 5000;

// Pagina por `total` ate trazer tudo (A classificar precisa de OR + ordenacao
// por |valor| que o contrato nao oferece — feito no cliente).
async function fetchAll(params: URLSearchParams): Promise<ContabLancamento[]> {
  const out: ContabLancamento[] = [];
  let offset = 0;
  for (;;) {
    const p = new URLSearchParams(params);
    p.set("limit", String(FETCH_ALL_PAGE));
    p.set("offset", String(offset));
    const res: ContabLancamentosResponse = await contabFetch(`/lancamentos?${p.toString()}`);
    const items = res?.items ?? [];
    out.push(...items);
    offset += items.length;
    if (!items.length || offset >= num(res?.total) || offset >= FETCH_ALL_CAP) break;
  }
  return out;
}

export function LancamentosPanel({
  mode,
  meta,
  contas,
  initialStatus,
  initialComprovacao
}: {
  mode: "todos" | "classificar";
  meta: ContabMeta;
  contas: ContabConta[];
  initialStatus?: ContabStatus | "";
  initialComprovacao?: ContabComprovacao | "pendente" | "";
}) {
  const toast = useToast();
  const isFila = mode === "classificar";
  const now = new Date();
  const defPer = periodo(now.getFullYear(), now.getMonth() + 1);

  // Filtros (na fila, periodo vazio = tudo)
  const [de, setDe] = useState(isFila ? "" : defPer.de);
  const [ate, setAte] = useState(isFila ? "" : defPer.ate);
  const [contaId, setContaId] = useState("");
  const [dreLinha, setDreLinha] = useState("");
  const [categoriaId, setCategoriaId] = useState<string | null>(null);
  const [status, setStatus] = useState<ContabStatus | "">(initialStatus ?? "");
  const [semCategoria, setSemCategoria] = useState(false);
  // "" = todas · "pendente" = so_extrato + sem_documento · ou um selo
  const [comprovacao, setComprovacao] = useState<ContabComprovacao | "pendente" | "">(initialComprovacao ?? "");
  const [seloDe, setSeloDe] = useState<ContabLancamento | null>(null);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);

  const [items, setItems] = useState<ContabLancamento[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  const [aprender, setAprender] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loteCat, setLoteCat] = useState<string | null>(null);
  const [loteStatus, setLoteStatus] = useState<ContabStatus | "">("ok");
  const [loteSaving, setLoteSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 350);
    return () => clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    setOffset(0);
  }, [de, ate, contaId, dreLinha, categoriaId, status, semCategoria, comprovacao, q]);

  const baseParams = useCallback(() => {
    const p = new URLSearchParams();
    if (de) p.set("de", de);
    if (ate) p.set("ate", ate);
    if (contaId) p.set("conta_id", contaId);
    if (q) p.set("q", q);
    return p;
  }, [de, ate, contaId, q]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setSelected(new Set());
    try {
      if (isFila) {
        const p1 = baseParams();
        p1.set("sem_categoria", "true");
        const p2 = baseParams();
        p2.set("status", "duvida");
        const [a, b] = await Promise.all([fetchAll(p1), fetchAll(p2)]);
        const map = new Map<string, ContabLancamento>();
        for (const l of [...a, ...b]) map.set(l.id, l);
        const merged = Array.from(map.values()).sort((x, y) => Math.abs(num(y.valor)) - Math.abs(num(x.valor)));
        setItems(merged);
        setTotal(merged.length);
      } else {
        const p = baseParams();
        if (dreLinha) p.set("dre_linha", dreLinha);
        if (categoriaId) p.set("categoria_id", categoriaId);
        if (status) p.set("status", status);
        if (semCategoria) p.set("sem_categoria", "true");
        if (comprovacao) p.set("comprovacao", comprovacao);
        p.set("limit", String(PAGE));
        p.set("offset", String(offset));
        const res: ContabLancamentosResponse = await contabFetch(`/lancamentos?${p.toString()}`);
        setItems(res?.items ?? []);
        setTotal(num(res?.total));
      }
      setUnavailable(false);
    } catch (err: any) {
      if (isNotAvailable(err)) setUnavailable(true);
      else setError(readableError(err, "Falha ao carregar lançamentos."));
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [isFila, baseParams, dreLinha, categoriaId, status, semCategoria, comprovacao, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  const onPatched = (l: ContabLancamento) => {
    setItems((prev) => prev.map((x) => (x.id === l.id ? l : x)));
  };

  const somaVisivel = useMemo(() => items.reduce((s, l) => s + num(l.valor), 0), [items]);

  const aplicarLote = async () => {
    if (!loteCat || !selected.size) return;
    setLoteSaving(true);
    try {
      const body: Record<string, unknown> = { ids: Array.from(selected), categoria_id: loteCat };
      if (loteStatus) body.status = loteStatus;
      await contabFetch("/lancamentos/categorizar-lote", { method: "POST", body: JSON.stringify(body) });
      toast.success(`${selected.size} lançamento(s) categorizado(s).`);
      await load();
      void meta.reloadCategorias();
    } catch (err) {
      toast.error(readableError(err, "Falha ao categorizar em lote."));
    } finally {
      setLoteSaving(false);
    }
  };

  const linhasOrd = [...meta.linhas].sort((a, b) => a.ordem - b.ordem);

  return (
    <div className="space-y-4">
      {isFila && (
        <p className="text-sm text-muted">
          Lançamentos <strong className="text-foreground">sem categoria</strong> ou com status{" "}
          <strong className="text-foreground">dúvida</strong>, do maior pro menor valor absoluto.
        </p>
      )}

      {unavailable ? (
        <Unavailable />
      ) : (
        <div className="rounded-xl border border-border bg-surface">
          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <input type="date" value={de} onChange={(e) => setDe(e.target.value)} className={inputCls} title="De" />
            <span className="text-xs text-muted">até</span>
            <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={inputCls} title="Até" />
            <select value={contaId} onChange={(e) => setContaId(e.target.value)} className={inputCls}>
              <option value="">Todas as contas</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
            {!isFila && (
              <>
                <select value={dreLinha} onChange={(e) => setDreLinha(e.target.value)} className={inputCls}>
                  <option value="">Todas as linhas da DRE</option>
                  {linhasOrd.map((l) => (
                    <option key={l.codigo} value={l.codigo}>
                      {l.nome}
                    </option>
                  ))}
                </select>
                <CategoriaSelect
                  value={categoriaId}
                  onChange={setCategoriaId}
                  meta={meta}
                  placeholder="Todas as categorias"
                  className="max-w-[220px]"
                />
                <StatusSelect value={status} onChange={setStatus} allowEmpty="Todos os status" />
                <label className="flex items-center gap-1.5 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={semCategoria}
                    onChange={(e) => setSemCategoria(e.target.checked)}
                    className="accent-[hsl(var(--primary))]"
                  />
                  Só sem categoria
                </label>
                <select
                  value={comprovacao}
                  onChange={(e) => setComprovacao(e.target.value as ContabComprovacao | "pendente" | "")}
                  className={inputCls}
                  title="Selo de comprovação"
                >
                  <option value="">Toda comprovação</option>
                  <option value="pendente">Pendentes (só extrato / sem documento)</option>
                  {SELOS.map((s) => (
                    <option key={s} value={s}>
                      {SELO_LABEL[s]}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => setComprovacao(comprovacao === "pendente" ? "" : "pendente")}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    comprovacao === "pendente"
                      ? "border-warning/50 bg-warning/10 text-warning"
                      : "border-border bg-background text-muted hover:text-foreground"
                  }`}
                  title="Atalho: só lançamentos sem NF/comprovante"
                >
                  Pendentes
                </button>
              </>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Buscar descrição"
                className={`${inputCls} w-48 pl-8`}
              />
            </div>
            <button
              onClick={() => void load()}
              disabled={loading}
              className="ml-auto rounded-lg border border-border bg-background p-2 text-muted hover:text-foreground disabled:opacity-50"
              title="Atualizar"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* Barra de acoes */}
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-background/40 px-4 py-2.5">
            <label
              className="flex items-center gap-1.5 text-xs text-foreground"
              title="Ao trocar a categoria de um lançamento, cria uma regra e aplica aos outros lançamentos sem categoria com descrição parecida"
            >
              <input
                type="checkbox"
                checked={aprender}
                onChange={(e) => setAprender(e.target.checked)}
                className="accent-[hsl(var(--primary))]"
              />
              Aplicar a lançamentos parecidos
            </label>

            {selected.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-2 py-1.5">
                <Tags className="h-3.5 w-3.5 text-primary" />
                <span className="text-xs font-medium text-foreground">{selected.size} selecionado(s)</span>
                <CategoriaSelect
                  value={loteCat}
                  onChange={setLoteCat}
                  meta={meta}
                  placeholder="Categoria…"
                  className="py-1 text-xs"
                />
                <StatusSelect value={loteStatus} onChange={setLoteStatus} allowEmpty="(manter status)" className="py-1 text-xs" />
                <button
                  onClick={() => void aplicarLote()}
                  disabled={!loteCat || loteSaving}
                  className="rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-black hover:opacity-90 disabled:opacity-50"
                >
                  {loteSaving ? "Salvando…" : "Categorizar em lote"}
                </button>
              </div>
            )}

            <span className="ml-auto text-xs text-muted">
              {total} lançamento(s){!isFila && total > PAGE ? ` · mostrando ${offset + 1}–${offset + items.length}` : ""}
              {" · soma "}
              <span className={`font-mono ${somaVisivel < 0 ? "text-danger" : "text-foreground"}`}>
                {fmtValor(somaVisivel)}
              </span>
            </span>
          </div>

          {error && (
            <div className="p-4">
              <ErrorBox msg={error} />
            </div>
          )}

          <LancamentosTable
            items={items}
            loading={loading}
            meta={meta}
            aprender={aprender}
            selectable
            selected={selected}
            onToggle={(id) =>
              setSelected((prev) => {
                const n = new Set(prev);
                if (n.has(id)) n.delete(id);
                else n.add(id);
                return n;
              })
            }
            onToggleAll={(all) => setSelected(all ? new Set(items.map((l) => l.id)) : new Set())}
            onPatched={(l) => {
              // Na fila, item resolvido (com categoria e status != duvida) sai da lista
              if (isFila && l.categoria_id && l.status !== "duvida") {
                setItems((prev) => prev.filter((x) => x.id !== l.id));
                setTotal((t) => Math.max(0, t - 1));
              } else onPatched(l);
            }}
            onRuleApplied={() => void load()}
            onSeloClick={setSeloDe}
          />

          {!isFila && total > PAGE && (
            <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2.5">
              <button
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
                disabled={offset === 0 || loading}
                className="rounded-lg border border-border p-1.5 text-muted hover:text-foreground disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-xs text-muted">
                Página {Math.floor(offset / PAGE) + 1} de {Math.ceil(total / PAGE)}
              </span>
              <button
                onClick={() => setOffset(offset + PAGE)}
                disabled={offset + PAGE >= total || loading}
                className="rounded-lg border border-border p-1.5 text-muted hover:text-foreground disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {seloDe && (
        <ComprovacaoDialog
          lancamento={seloDe}
          onClose={() => setSeloDe(null)}
          onDone={(upd) => {
            setSeloDe(null);
            if (!upd) void load();
            else if (
              comprovacao &&
              (comprovacao === "pendente" ? !isSeloPendente(upd.comprovacao) : upd.comprovacao !== comprovacao)
            ) {
              // saiu do filtro atual
              setItems((prev) => prev.filter((x) => x.id !== upd.id));
              setTotal((t) => Math.max(0, t - 1));
            } else onPatched(upd);
          }}
        />
      )}
    </div>
  );
}
