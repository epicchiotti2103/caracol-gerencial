"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { readableError } from "@/lib/api-error";
import { contabFetch, isNotAvailable } from "@/lib/contabil";
import type { ContabCategoria, ContabComprovacao, ContabConta, ContabDreLinha, ContabStatus } from "@/types";
import { ErrorBox, Unavailable, type ContabMeta } from "./shared";
import { DrePanel } from "./dre-panel";
import { LancamentosPanel } from "./lancamentos-panel";
import { ImportarPanel } from "./importar-panel";
import { DocumentosPanel } from "./documentos-panel";
import { CategoriasPanel } from "./categorias-panel";
import { ComprovacaoPanel } from "./comprovacao-panel";

type Tab = "dre" | "lancamentos" | "classificar" | "comprovacao" | "importar" | "documentos" | "categorias";

const TABS: Array<{ v: Tab; l: string }> = [
  { v: "dre", l: "DRE" },
  { v: "lancamentos", l: "Lançamentos" },
  { v: "classificar", l: "A classificar" },
  { v: "comprovacao", l: "Comprovação" },
  { v: "importar", l: "Importar" },
  { v: "documentos", l: "Documentos" },
  { v: "categorias", l: "Categorias" }
];

export function ContabilidadeView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams?.get("tab") as Tab | null;
  const tab: Tab = TABS.some((t) => t.v === tabParam) ? (tabParam as Tab) : "dre";
  const statusParam = (searchParams?.get("status") || "") as ContabStatus | "";
  const comprovParam = (searchParams?.get("comprovacao") || "") as ContabComprovacao | "pendente" | "";

  const [linhas, setLinhas] = useState<ContabDreLinha[]>([]);
  const [categorias, setCategorias] = useState<ContabCategoria[]>([]);
  const [contas, setContas] = useState<ContabConta[]>([]);
  const [metaError, setMetaError] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  const reloadCategorias = useCallback(async () => {
    try {
      const res = await contabFetch("/categorias");
      setCategorias(Array.isArray(res) ? res : res?.items ?? []);
    } catch {
      /* silencioso: mantem a lista anterior */
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [l, c, k] = await Promise.all([
          contabFetch("/dre-linhas"),
          contabFetch("/categorias"),
          contabFetch("/contas")
        ]);
        setLinhas(Array.isArray(l) ? l : l?.items ?? []);
        setCategorias(Array.isArray(c) ? c : c?.items ?? []);
        setContas(Array.isArray(k) ? k : k?.items ?? []);
      } catch (err: any) {
        if (isNotAvailable(err)) setUnavailable(true);
        else setMetaError(readableError(err, "Falha ao carregar categorias/contas."));
      }
    })();
  }, []);

  const meta: ContabMeta = { linhas, categorias, reloadCategorias };

  const go = (t: Tab, extra?: Record<string, string>) => {
    const p = new URLSearchParams({ view: "contabilidade" });
    if (t !== "dre") p.set("tab", t);
    for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v);
    router.push(`/?${p.toString()}`);
  };

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-8">
      <div className="mb-6">
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-widest text-primary">Caracol Gerencial</h4>
        <h1 className="text-2xl font-semibold text-foreground">Contabilidade</h1>
        <p className="mt-1 text-sm text-muted">
          DRE gerencial da Caracol BR a partir de extratos e faturas. Competência = data do lançamento.
        </p>
      </div>

      <div className="mb-5 flex items-center gap-1 overflow-x-auto border-b border-border">
        {TABS.map((opt) => (
          <button
            key={opt.v}
            onClick={() => go(opt.v)}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === opt.v ? "border-primary text-foreground" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {opt.l}
          </button>
        ))}
      </div>

      {unavailable && (
        <div className="mb-4">
          <Unavailable />
        </div>
      )}
      {metaError && (
        <div className="mb-4">
          <ErrorBox msg={metaError} />
        </div>
      )}

      {tab === "dre" && (
        <DrePanel
          meta={meta}
          onGoFila={() => go("classificar")}
          onGoContador={() => go("lancamentos", { status: "contador" })}
        />
      )}
      {tab === "lancamentos" && (
        <LancamentosPanel
          key={`l-${statusParam}-${comprovParam}`}
          mode="todos"
          meta={meta}
          contas={contas}
          initialStatus={statusParam}
          initialComprovacao={comprovParam}
        />
      )}
      {tab === "classificar" && <LancamentosPanel key="fila" mode="classificar" meta={meta} contas={contas} />}
      {tab === "comprovacao" && <ComprovacaoPanel meta={meta} />}
      {tab === "importar" && <ImportarPanel contas={contas} onGoFila={() => go("classificar")} />}
      {tab === "documentos" && <DocumentosPanel contas={contas} />}
      {tab === "categorias" && <CategoriasPanel meta={meta} />}
    </div>
  );
}
