"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Account, api } from "@/lib/api";

type AccountFilterValue = {
  accounts: Account[];
  selectedAccountId: number | "all";
  setSelectedAccountId: (id: number | "all") => void;
  refreshAccounts: () => Promise<void>;
};

const AccountFilterContext = createContext<AccountFilterValue | null>(null);

export function AccountFilterProvider({ children }: { children: React.ReactNode }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<number | "all">("all");

  const refreshAccounts = useCallback(async () => {
    setAccounts(await api.listAccounts());
  }, []);

  useEffect(() => {
    refreshAccounts();
  }, [refreshAccounts]);

  return (
    <AccountFilterContext.Provider value={{ accounts, selectedAccountId, setSelectedAccountId, refreshAccounts }}>
      {children}
    </AccountFilterContext.Provider>
  );
}

export function useAccountFilter() {
  const ctx = useContext(AccountFilterContext);
  if (!ctx) throw new Error("useAccountFilter must be used within AccountFilterProvider");
  return ctx;
}
