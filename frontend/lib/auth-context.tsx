"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Me, api } from "@/lib/api";

type AuthValue = {
  // Non-null: AuthProvider withholds children until `me` has loaded (see below).
  me: Me;
  loading: boolean;
  hasPermission: (key: string) => boolean;
  refreshMe: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    const result = await api.me();
    setMe(result);
  }, []);

  useEffect(() => {
    refreshMe()
      .catch(() => router.replace("/login"))
      .finally(() => setLoading(false));
  }, [refreshMe, router]);

  const hasPermission = useCallback((key: string) => !!me && (me.is_admin || me.permissions.includes(key)), [me]);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-text-dim">Loading…</div>;
  }
  if (!me) {
    return null; // redirect to /login is in flight
  }

  return <AuthContext.Provider value={{ me, loading, hasPermission, refreshMe }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
