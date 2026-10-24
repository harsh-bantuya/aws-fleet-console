"use client";

import Sidebar from "@/components/Sidebar";
import { AuthProvider } from "@/lib/auth-context";
import { AccountFilterProvider } from "@/lib/account-context";
import { BillSelectionProvider } from "@/lib/bill-selection-context";
import BillReportBar from "@/components/BillReportBar";
import ThemeToggle from "@/components/ThemeToggle";
import { useAccountFilter } from "@/lib/account-context";
import { SearchProvider } from "@/lib/search-context";
import UniversalSearch, { SearchTrigger } from "@/components/UniversalSearch";

function ScopeLabel() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const name = selectedAccountId === "all" ? "All accounts" : accounts.find((a) => a.id === selectedAccountId)?.name;
  return (
    <p className="text-xs text-text-dim truncate">
      Viewing <span className="text-text-secondary">{name ?? "…"}</span>
    </p>
  );
}

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <AccountFilterProvider>
        <BillSelectionProvider>
          <SearchProvider>
            <div className="lg:flex">
              <Sidebar />
              <div className="flex-1 min-w-0">
                {/* Desktop top bar — on smaller screens these controls live in Sidebar's mobile header */}
                <div className="hidden lg:flex sticky top-0 z-30 h-14 items-center justify-between gap-3 px-6 border-b border-border bg-bg/90 backdrop-blur">
                  <ScopeLabel />
                  <div className="flex items-center gap-3">
                    <SearchTrigger />
                    <ThemeToggle />
                  </div>
                </div>
                <main className="p-4 sm:p-6 pb-20">{children}</main>
              </div>
            </div>
            <BillReportBar />
            <UniversalSearch />
          </SearchProvider>
        </BillSelectionProvider>
      </AccountFilterProvider>
    </AuthProvider>
  );
}
