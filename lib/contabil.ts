// Helpers do modulo Contabilidade (DRE). Endpoints em /gerencial/contabil/*
// (contrato: caracol-suite/shared/contabilidade-contrato.md).
import Cookies from "js-cookie";
import { API_BASE_URL } from "@/lib/config";
import { apiFetchStrict } from "@/lib/api-error";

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
