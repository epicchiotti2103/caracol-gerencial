"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Plus, Trash2 } from "lucide-react";
import { readableError } from "@/lib/api-error";
import { useToast } from "@/lib/toast-context";
import { contabFetch, fmtValor, isNotAvailable } from "@/lib/contabil";
import type { ContabCategoria, ContabRegra } from "@/types";
import { inputCls, type ContabMeta } from "./shared";

export function CategoriasPanel({ meta }: { meta: ContabMeta }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [mostrarInativas, setMostrarInativas] = useState(false);
  const [novoNome, setNovoNome] = useState("");
  const [novaLinha, setNovaLinha] = useState("");
  const [criando, setCriando] = useState(false);

  const linhasOrd = [...meta.linhas].sort((a, b) => a.ordem - b.ordem);
  const linhaById = new Map(meta.linhas.map((l) => [String(l.id), l]));

  const patch = async (c: ContabCategoria, body: Partial<Pick<ContabCategoria, "nome" | "dre_linha_id" | "ativo" | "exige_comprovante">>) => {
    setBusy(c.id);
    try {
      await contabFetch(`/categorias/${c.id}`, { method: "PATCH", body: JSON.stringify(body) });
      await meta.reloadCategorias();
      toast.success("Categoria atualizada.");
    } catch (err) {
      toast.error(readableError(err, "Falha ao atualizar categoria."));
    } finally {
      setBusy(null);
    }
  };

  const renomear = (c: ContabCategoria, nome: string) => {
    const n = nome.trim();
    if (!n || n === c.nome) return;
    void patch(c, { nome: n });
  };

  const mover = (c: ContabCategoria, linhaId: string) => {
    const destino = linhaById.get(linhaId);
    if (!destino || String(c.dre_linha_id) === linhaId) return;
    if (
      c.qtd_lancamentos > 0 &&
      !confirm(
        `Mover "${c.nome}" para "${destino.nome}"?\n\nIsso muda RETROATIVAMENTE ${c.qtd_lancamentos} lançamento(s) — a DRE de meses passados também muda.`
      )
    )
      return;
    void patch(c, { dre_linha_id: destino.id });
  };

  const toggleAtivo = (c: ContabCategoria) => {
    if (c.ativo && c.qtd_lancamentos > 0) {
      if (
        !confirm(
          `Desativar "${c.nome}"?\n\nOs ${c.qtd_lancamentos} lançamento(s) já categorizados continuam nela (e na DRE). Ela só some das opções pra novos lançamentos.`
        )
      )
        return;
    }
    void patch(c, { ativo: !c.ativo });
  };

  const criar = async () => {
    if (!novoNome.trim() || !novaLinha) return;
    setCriando(true);
    try {
      const linha = linhaById.get(novaLinha);
      await contabFetch("/categorias", {
        method: "POST",
        body: JSON.stringify({ nome: novoNome.trim(), dre_linha_id: linha ? linha.id : novaLinha })
      });
      setNovoNome("");
      await meta.reloadCategorias();
      toast.success("Categoria criada.");
    } catch (err) {
      toast.error(readableError(err, "Falha ao criar categoria."));
    } finally {
      setCriando(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" />
        <p className="text-foreground">
          Renomear ou mover uma categoria de linha da DRE <strong>muda retroativamente</strong> todos os lançamentos dela,
          inclusive de meses já fechados.
        </p>
      </div>

      {/* Nova categoria */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-4">
        <input
          value={novoNome}
          onChange={(e) => setNovoNome(e.target.value)}
          placeholder="Nova categoria"
          className={`${inputCls} w-64`}
        />
        <select value={novaLinha} onChange={(e) => setNovaLinha(e.target.value)} className={inputCls}>
          <option value="">Linha da DRE…</option>
          {linhasOrd.map((l) => (
            <option key={l.codigo} value={String(l.id)}>
              {l.nome}
            </option>
          ))}
        </select>
        <button
          onClick={() => void criar()}
          disabled={!novoNome.trim() || !novaLinha || criando}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
        >
          {criando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Criar
        </button>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={mostrarInativas}
            onChange={(e) => setMostrarInativas(e.target.checked)}
            className="accent-[hsl(var(--primary))]"
          />
          Mostrar inativas
        </label>
      </div>

      {/* Por linha da DRE */}
      <div className="space-y-4">
        {linhasOrd.map((l) => {
          const cats = meta.categorias
            .filter((c) => c.dre_linha_codigo === l.codigo && (mostrarInativas || c.ativo))
            .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
          if (!cats.length) return null;
          return (
            <div key={l.codigo} className="rounded-xl border border-border bg-surface">
              <div className="flex items-center justify-between border-b border-border px-4 py-2">
                <p className="text-sm font-semibold text-foreground">{l.nome}</p>
                <span className="text-[10px] uppercase tracking-wider text-muted">
                  {l.grupo === "fora_dre" ? "fora da DRE" : "DRE"}
                </span>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {cats.map((c) => (
                    <tr
                      key={c.id}
                      className={`border-b border-border last:border-b-0 ${!c.ativo ? "opacity-50" : ""} ${
                        busy === c.id ? "animate-pulse" : ""
                      }`}
                    >
                      <td className="px-4 py-2">
                        <input
                          key={`${c.id}-${c.nome}`}
                          defaultValue={c.nome}
                          onBlur={(e) => renomear(c, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                          }}
                          className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-foreground outline-none hover:border-border focus:border-primary/50 focus:bg-background"
                        />
                      </td>
                      <td className="w-72 px-2 py-2">
                        <select
                          value={String(c.dre_linha_id)}
                          onChange={(e) => mover(c, e.target.value)}
                          className={`${inputCls} w-full py-1 text-xs`}
                        >
                          {linhasOrd.map((x) => (
                            <option key={x.codigo} value={String(x.id)}>
                              {x.nome}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="w-40 px-2 py-2 text-xs">
                        {c.exige_comprovante !== undefined && (
                          <label
                            className="flex items-center gap-1.5 text-muted"
                            title="Desmarcado = lançamentos dessa categoria ficam com selo Dispensado (tarifa, IOF, transferência…)"
                          >
                            <input
                              type="checkbox"
                              checked={!!c.exige_comprovante}
                              disabled={busy === c.id}
                              onChange={(e) => void patch(c, { exige_comprovante: e.target.checked })}
                              className="accent-[hsl(var(--primary))]"
                            />
                            Exige comprovante
                          </label>
                        )}
                      </td>
                      <td className="w-32 px-2 py-2 text-right text-xs text-muted">
                        {c.qtd_lancamentos} lançamento(s)
                      </td>
                      <td className="w-28 px-4 py-2 text-right">
                        <button
                          onClick={() => toggleAtivo(c)}
                          disabled={busy === c.id}
                          className={`rounded-lg border px-2 py-1 text-xs ${
                            c.ativo
                              ? "border-border text-muted hover:border-danger/40 hover:text-danger"
                              : "border-success/40 text-success hover:bg-success/10"
                          }`}
                        >
                          {c.ativo ? "Desativar" : "Reativar"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
        {meta.categorias.length === 0 && (
          <p className="py-8 text-center text-sm text-muted">Nenhuma categoria cadastrada.</p>
        )}
      </div>

      <RegrasSection meta={meta} />
    </div>
  );
}

function RegrasSection({ meta }: { meta: ContabMeta }) {
  const toast = useToast();
  const [regras, setRegras] = useState<ContabRegra[]>([]);
  const [loading, setLoading] = useState(true);
  const [indisponivel, setIndisponivel] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await contabFetch("/regras");
      setRegras(Array.isArray(res) ? res : res?.items ?? []);
      setIndisponivel(false);
    } catch (err: any) {
      if (isNotAvailable(err)) setIndisponivel(true);
      setRegras([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const apagar = async (r: ContabRegra) => {
    if (!confirm(`Apagar a regra "${r.padrao}"? Lançamentos já categorizados não mudam.`)) return;
    try {
      await contabFetch(`/regras/${r.id}`, { method: "DELETE" });
      setRegras((prev) => prev.filter((x) => x.id !== r.id));
      toast.success("Regra apagada.");
    } catch (err) {
      toast.error(readableError(err, "Falha ao apagar regra."));
    }
  };

  const catNome = (r: ContabRegra) =>
    r.categoria_nome || meta.categorias.find((c) => c.id === r.categoria_id)?.nome || r.categoria_id;

  if (indisponivel) return null;

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-2">
        <p className="text-sm font-semibold text-foreground">Regras de categorização automática</p>
        <p className="text-xs text-muted">
          Aplicadas na importação. As “aprendidas” nascem do “aplicar a lançamentos parecidos”.
        </p>
      </div>
      {loading ? (
        <div className="py-6 text-center">
          <Loader2 className="mx-auto h-4 w-4 animate-spin text-primary" />
        </div>
      ) : regras.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">Nenhuma regra.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted">
              <th className="px-4 py-2">Padrão</th>
              <th className="px-2 py-2">Categoria</th>
              <th className="px-2 py-2 text-right">Valor exato</th>
              <th className="px-2 py-2">Origem</th>
              <th className="px-2 py-2 text-right">Prioridade</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {[...regras]
              .sort((a, b) => a.prioridade - b.prioridade)
              .map((r) => (
                <tr key={r.id} className="border-b border-border last:border-b-0">
                  <td className="px-4 py-2 font-mono text-xs text-foreground">{r.padrao}</td>
                  <td className="px-2 py-2 text-foreground">{catNome(r)}</td>
                  <td className="px-2 py-2 text-right font-mono text-xs text-muted">
                    {r.valor_exato != null ? fmtValor(r.valor_exato) : "—"}
                  </td>
                  <td className="px-2 py-2 text-xs text-muted">{r.origem}</td>
                  <td className="px-2 py-2 text-right text-xs text-muted">{r.prioridade}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      onClick={() => void apagar(r)}
                      className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger"
                      title="Apagar regra"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
