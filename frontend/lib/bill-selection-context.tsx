"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

export type BillItem = {
  key: string;
  kind: "EC2" | "RDS";
  identifier: string;
  accountName: string;
  region: string;
  hourlyCost: number;
  monthlyCost: number;
};

type BillSelectionValue = {
  items: BillItem[];
  isSelected: (key: string) => boolean;
  toggle: (item: BillItem) => void;
  clear: () => void;
  totalHourly: number;
  totalMonthly: number;
};

const BillSelectionContext = createContext<BillSelectionValue | null>(null);

export function BillSelectionProvider({ children }: { children: React.ReactNode }) {
  const [selected, setSelected] = useState<Map<string, BillItem>>(new Map());

  const toggle = useCallback((item: BillItem) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(item.key)) next.delete(item.key);
      else next.set(item.key, item);
      return next;
    });
  }, []);

  const isSelected = useCallback((key: string) => selected.has(key), [selected]);
  const clear = useCallback(() => setSelected(new Map()), []);

  const items = useMemo(() => Array.from(selected.values()), [selected]);
  const totalHourly = useMemo(() => items.reduce((sum, i) => sum + i.hourlyCost, 0), [items]);
  const totalMonthly = useMemo(() => items.reduce((sum, i) => sum + i.monthlyCost, 0), [items]);

  return (
    <BillSelectionContext.Provider value={{ items, isSelected, toggle, clear, totalHourly, totalMonthly }}>
      {children}
    </BillSelectionContext.Provider>
  );
}

export function useBillSelection() {
  const ctx = useContext(BillSelectionContext);
  if (!ctx) throw new Error("useBillSelection must be used within BillSelectionProvider");
  return ctx;
}
