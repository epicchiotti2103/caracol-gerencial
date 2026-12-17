"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Navbar } from "@/components/gerencial/navbar";
import { DashboardView } from "@/components/gerencial/dashboard-view";
import { TransactionsView } from "@/components/gerencial/transactions-view";
import { ContabilidadeView } from "@/components/gerencial/contabilidade/contabilidade-view";

function HomeInner() {
  const searchParams = useSearchParams();
  const raw = searchParams?.get("view");
  const view = raw === "transacoes" || raw === "contabilidade" ? raw : "dashboard";

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Navbar view={view} />
      {view === "dashboard" ? (
        <DashboardView />
      ) : view === "transacoes" ? (
        <TransactionsView />
      ) : (
        <ContabilidadeView />
      )}
    </main>
  );
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <HomeInner />
    </Suspense>
  );
}
