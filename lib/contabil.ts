// Helpers do modulo Contabilidade (DRE). Endpoints em /gerencial/contabil/*
// (contrato: caracol-suite/shared/contabilidade-contrato.md).
import Cookies from "js-cookie";
import { API_BASE_URL } from "@/lib/config";
import { apiFetchStrict, readableError } from "@/lib/api-error";
import type { ContabComprovacao, ContabComprovacaoBloco, ContabLancamento, ContabNfCandidata } from "@/types";

export const CONTABIL = "/gerencial/contabil";

export function num(v: number | string | null | undefined): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "string" ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : 0;
}

// Valor sem prefixo R$ (tabelas largas). Negativo com sinal.
export function fmtValor(v: number | string | null | undefined): string {
  return num(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtBRL(v: number | string | null | undefined): string {
  return "R$ " + fmtValor(v);
}

// "YYYY-MM-DD" -> "DD/MM/AAAA" sem passar por Date (fuso BRT desloca 1 dia)
export function fmtData(iso: string | null | undefined): string {
  const m = (iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || "—";
}

export function ym(ano: number, mes: number): string {
  return `${ano}-${String(mes).padStart(2, "0")}`;
}

export function lastDayOfMonth(ano: number, mes: number): string {
  const d = new Date(ano, mes, 0).getDate();
  return `${ym(ano, mes)}-${String(d).padStart(2, "0")}`;
}

export function periodo(ano: number, mes?: number | null): { de: string; ate: string } {
  if (mes) return { de: `${ym(ano, mes)}-01`, ate: lastDayOfMonth(ano, mes) };
  return { de: `${ano}-01-01`, ate: `${ano}-12-31` };
}

export const MESES_CURTO = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const STATUS_LABEL: Record<string, string> = {
  ok: "OK",
  contador: "Contador",
  duvida: "Dúvida"
};

// Erro de rota inexistente (backend ainda nao publicado)
export function isNotAvailable(err: any): boolean {
  return err?.status === 404 || err?.status === 405 || err?.message === "Not Found";
}

export function contabFetch(path: string, options: RequestInit = {}) {
  return apiFetchStrict(`${CONTABIL}${path}`, options);
}

/**
 * Download binario (zip do pacote). apiFetchStrict faz JSON.parse, entao aqui
 * e um fetch proprio com o Bearer do cookie. Em 401, dispara um GET JSON via
 * apiFetchStrict (que faz refresh/re-login) e tenta de novo uma vez.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const doFetch = () => {
    const token = Cookies.get("auth_token");
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(`${API_BASE_URL}${CONTABIL}${path}`, { headers });
  };
  let res = await doFetch();
  if (res.status === 401) {
    await contabFetch("/contas"); // forca refresh do token
    res = await doFetch();
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({} as any));
    const detail = (data as any)?.detail;
    throw new Error(typeof detail === "string" ? detail : `Falha no download (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  let name = fallbackName;
  const cd = res.headers.get("Content-Disposition") || "";
  const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  if (m) name = decodeURIComponent(m[1]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ----- Comprovacao (selo por lancamento) -----

export const SELOS: ContabComprovacao[] = ["nf", "comprovante", "dispensado", "so_extrato", "sem_documento"];

export const SELO_LABEL: Record<ContabComprovacao, string> = {
  nf: "NF",
  comprovante: "Comprovante",
  dispensado: "Dispensado",
  so_extrato: "Só extrato",
  sem_documento: "Sem documento"
};

// Selo "pendente" = ainda falta documento (o que o filtro ?comprovacao=pendente traz)
export const SELOS_PENDENTES: ContabComprovacao[] = ["so_extrato", "sem_documento"];

export function isSeloPendente(s: ContabComprovacao | null | undefined): boolean {
  return !!s && SELOS_PENDENTES.includes(s);
}

// PATCH devolve o item enriquecido; POST /comprovante devolve {documento, lancamento}
export function unwrapLancamento(res: any): ContabLancamento | null {
  const l = res?.lancamento ?? res;
  return l && typeof l === "object" && l.id ? (l as ContabLancamento) : null;
}

// Candidata de NF -> corpo do PATCH (receber -> nf_receivable_id, pagar -> nf_invoice_id)
export function candidatoPatch(c: Pick<ContabNfCandidata, "tipo" | "id">): Record<string, unknown> {
  return c.tipo === "receber"
    ? { nf_receivable_id: c.id, nf_invoice_id: null }
    : { nf_invoice_id: c.id, nf_receivable_id: null };
}

export function nfTipoLabel(tipo: string | null | undefined): string {
  return tipo === "receber" ? "a receber" : "a pagar";
}

// 409 nf_ja_vinculada vem com detail objeto — readableError perderia a mensagem
export function comprovacaoError(err: any, fallback: string): string {
  const d = err?.detail;
  if (d && typeof d === "object" && !Array.isArray(d) && d.erro === "nf_ja_vinculada")
    return "Essa NF já está vinculada a outro lançamento.";
  return readableError(err, fallback);
}

// Abre o PDF da NF vinculada (signed URL de 300s)
export async function abrirPdfNf(lancamentoId: string): Promise<void> {
  const res = await contabFetch(`/lancamentos/${lancamentoId}/nf-url`);
  const url = typeof res === "string" ? res : res?.url;
  if (!url) throw new Error("PDF da NF não encontrado.");
  window.open(url, "_blank");
}

// % comprovado de um bloco do resumo (backend ja manda pct_comprovado; fallback calcula)
export function pctBloco(b: Partial<ContabComprovacaoBloco> | undefined | null): number | null {
  if (!b) return null;
  if (b.pct_comprovado != null) return num(b.pct_comprovado);
  const tot = num(b.soma_abs);
  return tot > 0 ? (num(b.comprovado_abs) / tot) * 100 : null;
}
