import React, { useCallback, useEffect, useMemo, useState } from "react";
import { auth } from "../config/firebase";
import { useAuth } from "../context/AuthContext";
import {
  Activity,
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Cpu,
  Crown,
  DollarSign,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";

const API_URL = import.meta.env.VITE_API_URL || "";

interface ActiveModelInfo {
  key: string;
  id: string;
  name: string;
  role: string;
}

interface AdminUserRecord {
  uid: string;
  email: string;
  full_name: string;
  created_at: string;
  email_verified?: boolean;
  plan: "free" | "pro" | "admin";
  ai_blocked: boolean;
  trial_used_calls: number;
  trial_used_image_calls: number;
  trial_used_live_calls: number;
  month_cost_usd: number;
  custom_monthly_cost_cap_usd?: number | null;
  notes_count: number;
  projects_count: number;
}

interface UsageLogRecord {
  id: string;
  uid: string;
  user_email: string;
  timestamp: string;
  service: string;
  feature: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  quantity: number;
  cost_usd: number;
  cost_pln: number;
}

interface AiGuardConfig {
  ai_enabled: boolean;
  free_lifetime_limit: number;
  free_lifetime_image_limit: number;
  free_lifetime_live_limit: number;
  free_global_daily_limit: number;
  free_global_daily_cost_usd: number;
  require_verified_email_for_free: boolean;
  pro_daily_limit: number;
  pro_daily_image_limit: number;
  pro_daily_live_limit: number;
  pro_monthly_cost_cap_usd: number;
  global_daily_limit: number;
  global_daily_cost_usd: number;
  burst_per_minute: number;
}

interface AdminStatsPayload {
  users: AdminUserRecord[];
  usage: UsageLogRecord[];
  active_models: ActiveModelInfo[];
  ai_guard: {
    config: AiGuardConfig;
    today: string;
    month?: string;
    today_global_calls: number;
    today_global_cost_usd?: number;
    today_free_calls?: number;
    today_free_cost_usd?: number;
    today_pro_calls?: number;
    today_pro_cost_usd?: number;
  };
}

type DateFilter = "all_time" | "this_month" | "last_2_weeks" | "first_half_month" | "custom";
type SortBy = "cost_desc" | "calls_desc" | "email" | "notes_desc";

const ADMIN_EMAILS = new Set(["przemek.rakotny@gmail.com", "przemokoduje@gmail.com"]);

async function authedFetch(path: string, init: RequestInit = {}) {
  const token = await auth?.currentUser?.getIdToken();
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return fetch(`${API_URL}${path}`, { ...init, headers });
}

export const Admin: React.FC = () => {
  const { user } = useAuth();
  const [stats, setStats] = useState<AdminStatsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dateFilter, setDateFilter] = useState<DateFilter>("all_time");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>("cost_desc");

  const [guardSaving, setGuardSaving] = useState(false);
  const [guardMsg, setGuardMsg] = useState<string | null>(null);
  const [freeLifetimeLimit, setFreeLifetimeLimit] = useState(10);
  const [freeLifetimeImageLimit, setFreeLifetimeImageLimit] = useState(1);
  const [freeLifetimeLiveLimit, setFreeLifetimeLiveLimit] = useState(1);
  const [freeGlobalDailyLimit, setFreeGlobalDailyLimit] = useState(120);
  const [freeGlobalDailyCostUsd, setFreeGlobalDailyCostUsd] = useState(1.0);
  const [requireVerifiedEmail, setRequireVerifiedEmail] = useState(true);
  const [proDailyLimit, setProDailyLimit] = useState(100);
  const [proDailyImageLimit, setProDailyImageLimit] = useState(15);
  const [proDailyLiveLimit, setProDailyLiveLimit] = useState(15);
  const [proMonthlyCostCapUsd, setProMonthlyCostCapUsd] = useState(5.0);
  const [globalDailyCostUsd, setGlobalDailyCostUsd] = useState(10.0);
  const [blockingUid, setBlockingUid] = useState<string | null>(null);
  const [planUpdatingUid, setPlanUpdatingUid] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    (AdminUserRecord & { callsCount: number }) | null
  >(null);
  const [deleteUsageLogs, setDeleteUsageLogs] = useState(true);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>("");

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authedFetch("/api/v1/admin/stats");
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.detail?.message || `Błąd pobierania danych (${res.status})`);
      }
      const data = (await res.json()) as AdminStatsPayload;
      setStats(data);
      const cfg = data.ai_guard?.config;
      if (cfg) {
        setFreeLifetimeLimit(cfg.free_lifetime_limit ?? 10);
        setFreeLifetimeImageLimit(cfg.free_lifetime_image_limit ?? 1);
        setFreeLifetimeLiveLimit(cfg.free_lifetime_live_limit ?? 1);
        setFreeGlobalDailyLimit(cfg.free_global_daily_limit ?? 120);
        setFreeGlobalDailyCostUsd(cfg.free_global_daily_cost_usd ?? 1.0);
        setRequireVerifiedEmail(cfg.require_verified_email_for_free !== false);
        setProDailyLimit(cfg.pro_daily_limit ?? 100);
        setProDailyImageLimit(cfg.pro_daily_image_limit ?? 15);
        setProDailyLiveLimit(cfg.pro_daily_live_limit ?? 15);
        setProMonthlyCostCapUsd(cfg.pro_monthly_cost_cap_usd ?? 5.0);
        setGlobalDailyCostUsd(cfg.global_daily_cost_usd ?? 10.0);
      }
      setCheckedAt(
        new Date().toLocaleTimeString("pl-PL", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Nie udało się pobrać statystyk.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  const handleUpdateAiGuard = async (patch: Partial<AiGuardConfig>) => {
    setGuardSaving(true);
    setGuardMsg(null);
    try {
      const res = await authedFetch("/api/v1/admin/ai-guard", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.detail?.message || "Błąd zapisu ustawień AI Guard");
      setStats((prev) =>
        prev ? { ...prev, ai_guard: { ...prev.ai_guard, config: data.config } } : prev
      );
      setGuardMsg(
        patch.ai_enabled === false
          ? "Kill Switch włączony — funkcje AI wstrzymane dla użytkowników."
          : "Zapisano ustawienia bezpieczeństwa AI."
      );
    } catch (err: unknown) {
      setGuardMsg(`Błąd: ${err instanceof Error ? err.message : "nieznany"}`);
    } finally {
      setGuardSaving(false);
    }
  };

  const handleToggleUserBlock = async (target: AdminUserRecord) => {
    setBlockingUid(target.uid);
    try {
      const nextBlocked = !target.ai_blocked;
      const res = await authedFetch(`/api/v1/admin/users/${encodeURIComponent(target.uid)}/ai-block`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ai_blocked: nextBlocked }),
      });
      if (!res.ok) throw new Error("Nie udało się zmienić statusu blokady.");
      setStats((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) =>
                u.uid === target.uid ? { ...u, ai_blocked: nextBlocked } : u
              ),
            }
          : prev
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Błąd blokady konta");
    } finally {
      setBlockingUid(null);
    }
  };

  const handleUpdateUserPlan = async (
    target: AdminUserRecord,
    payload: { plan?: "free" | "pro"; reset_trial?: boolean }
  ) => {
    setPlanUpdatingUid(target.uid);
    setActionBanner(null);
    try {
      const res = await authedFetch(
        `/api/v1/admin/users/${encodeURIComponent(target.uid)}/plan`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.detail?.message || "Nie udało się zaktualizować planu.");
      }
      setStats((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) =>
                u.uid === target.uid
                  ? {
                      ...u,
                      plan: data.plan ?? u.plan,
                      trial_used_calls: data.trial_used_calls ?? u.trial_used_calls,
                      trial_used_image_calls:
                        data.trial_used_image_calls ?? u.trial_used_image_calls,
                      trial_used_live_calls:
                        data.trial_used_live_calls ?? u.trial_used_live_calls,
                    }
                  : u
              ),
            }
          : prev
      );
      if (payload.reset_trial) {
        setActionBanner(`Wyzerowano pakiet startowy Free Trial dla ${target.email}.`);
      } else if (payload.plan === "pro") {
        setActionBanner(
          `Aktywowano Plan PRO dla ${target.email} (niezależna pula dzienna + miesięczny budżet USD).`
        );
      } else if (payload.plan === "free") {
        setActionBanner(`Zmieniono plan ${target.email} z powrotem na Free Trial.`);
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Błąd zmiany planu");
    } finally {
      setPlanUpdatingUid(null);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteTarget) return;
    setDeletingUid(deleteTarget.uid);
    setActionBanner(null);
    try {
      const params = new URLSearchParams({
        delete_usage_logs: String(deleteUsageLogs),
      });
      if (deleteTarget.email) params.set("email", deleteTarget.email);
      const res = await authedFetch(
        `/api/v1/admin/users/${encodeURIComponent(deleteTarget.uid)}?${params.toString()}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.detail?.message || `Nie udało się usunąć użytkownika (${res.status}).`);
      }

      const deletedUid = deleteTarget.uid;
      const deletedEmail = deleteTarget.email.toLowerCase();
      setStats((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          users: prev.users.filter(
            (u) => u.uid !== deletedUid && u.email.toLowerCase() !== deletedEmail
          ),
          usage: deleteUsageLogs
            ? prev.usage.filter(
                (log) =>
                  log.uid !== deletedUid &&
                  (log.user_email || "").toLowerCase() !== deletedEmail
              )
            : prev.usage,
        };
      });
      if (selectedEmail && selectedEmail.toLowerCase() === deletedEmail) {
        setSelectedEmail(null);
      }
      setActionBanner(
        `Usunięto konto ${deleteTarget.email} (Firebase Auth: ${
          data.auth_deleted ? "tak" : "brak konta"
        }, dokumenty Firestore: ${data.firestore_docs_deleted ?? 0}, logi AI: ${
          data.usage_logs_deleted ?? 0
        }).`
      );
      setDeleteTarget(null);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Błąd podczas usuwania użytkownika");
    } finally {
      setDeletingUid(null);
    }
  };

  const filteredUsage = useMemo(() => {
    if (!stats?.usage) return [];
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    let startLimit: Date | null = null;
    let endLimit: Date | null = null;

    if (dateFilter === "this_month") startLimit = new Date(y, m, 1);
    else if (dateFilter === "last_2_weeks") startLimit = new Date(now.getTime() - 14 * 86400_000);
    else if (dateFilter === "first_half_month") {
      startLimit = new Date(y, m, 1);
      endLimit = new Date(y, m, 15, 23, 59, 59, 999);
    } else if (dateFilter === "custom") {
      if (startDate) {
        startLimit = new Date(startDate);
        startLimit.setHours(0, 0, 0, 0);
      }
      if (endDate) {
        endLimit = new Date(endDate);
        endLimit.setHours(23, 59, 59, 999);
      }
    }

    return stats.usage.filter((log) => {
      if (!log.timestamp) return true;
      const d = new Date(log.timestamp);
      if (Number.isNaN(d.getTime())) return true;
      if (startLimit && d < startLimit) return false;
      if (endLimit && d > endLimit) return false;
      return true;
    });
  }, [stats?.usage, dateFilter, startDate, endDate]);

  const { userRows, modelRows, totalCostPln, totalCostUsd, totalCalls, totalTokens } = useMemo(() => {
    const uMap: Record<
      string,
      AdminUserRecord & {
        callsCount: number;
        totalTokens: number;
        costUsd: number;
        costPln: number;
        imageCalls: number;
        liveCalls: number;
      }
    > = {};

    (stats?.users || []).forEach((u) => {
      uMap[u.email] = {
        ...u,
        callsCount: 0,
        totalTokens: 0,
        costUsd: 0,
        costPln: 0,
        imageCalls: 0,
        liveCalls: 0,
      };
    });

    const mMap: Record<
      string,
      {
        id: string;
        name: string;
        role: string;
        calls: number;
        promptTokens: number;
        completionTokens: number;
        costUsd: number;
        costPln: number;
      }
    > = {};

    (stats?.active_models || []).forEach((m) => {
      mMap[m.id] = {
        id: m.id,
        name: m.name,
        role: m.role,
        calls: 0,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        costPln: 0,
      };
    });

    filteredUsage.forEach((log) => {
      const email = log.user_email || "unknown";
      if (!uMap[email]) {
        uMap[email] = {
          uid: log.uid || email,
          email,
          full_name: "",
          created_at: "",
          email_verified: false,
          plan: ADMIN_EMAILS.has(email.toLowerCase()) ? "admin" : "free",
          ai_blocked: false,
          trial_used_calls: 0,
          trial_used_image_calls: 0,
          trial_used_live_calls: 0,
          month_cost_usd: 0,
          notes_count: 0,
          projects_count: 0,
          callsCount: 0,
          totalTokens: 0,
          costUsd: 0,
          costPln: 0,
          imageCalls: 0,
          liveCalls: 0,
        };
      }
      const u = uMap[email];
      u.callsCount += 1;
      u.totalTokens += log.total_tokens || log.prompt_tokens + log.completion_tokens;
      u.costUsd += log.cost_usd || 0;
      u.costPln += log.cost_pln || 0;
      if ((log.model || "").includes("image")) u.imageCalls += 1;
      if ((log.model || "").includes("live")) u.liveCalls += 1;

      if (selectedEmail === null || selectedEmail === email) {
        const mid = log.model || "gemini-flash-lite-latest";
        if (!mMap[mid]) {
          mMap[mid] = {
            id: mid,
            name: mid,
            role: "Google Gemini",
            calls: 0,
            promptTokens: 0,
            completionTokens: 0,
            costUsd: 0,
            costPln: 0,
          };
        }
        mMap[mid].calls += 1;
        mMap[mid].promptTokens += log.prompt_tokens || 0;
        mMap[mid].completionTokens += log.completion_tokens || 0;
        mMap[mid].costUsd += log.cost_usd || 0;
        mMap[mid].costPln += log.cost_pln || 0;
      }
    });

    const allUsers = Object.values(uMap);
    const scopeUsers = selectedEmail ? allUsers.filter((u) => u.email === selectedEmail) : allUsers;

    return {
      userRows: allUsers,
      modelRows: Object.values(mMap).sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls),
      totalCostPln: scopeUsers.reduce((acc, u) => acc + u.costPln, 0),
      totalCostUsd: scopeUsers.reduce((acc, u) => acc + u.costUsd, 0),
      totalCalls: scopeUsers.reduce((acc, u) => acc + u.callsCount, 0),
      totalTokens: scopeUsers.reduce((acc, u) => acc + u.totalTokens, 0),
    };
  }, [stats, filteredUsage, selectedEmail]);

  const filteredUsers = useMemo(() => {
    return userRows
      .filter((u) => {
        const matchesSearch = u.email.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesSel = selectedEmail ? u.email === selectedEmail : true;
        return matchesSearch && matchesSel;
      })
      .sort((a, b) => {
        if (sortBy === "cost_desc") return b.costUsd - a.costUsd || b.callsCount - a.callsCount;
        if (sortBy === "calls_desc") return b.callsCount - a.callsCount;
        if (sortBy === "notes_desc") return b.notes_count - a.notes_count;
        return a.email.localeCompare(b.email);
      });
  }, [userRows, searchQuery, selectedEmail, sortBy]);

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 gap-3 text-slate-500">
        <div className="animate-spin rounded-full h-9 w-9 border-2 border-slate-300 border-t-[#005BBF]" />
        <p className="text-sm font-medium">Ładowanie Konsoli Administratora KeepGoals...</p>
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="flex-1 p-8 max-w-2xl mx-auto">
        <div className="rounded-3xl bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-900 p-6 space-y-3">
          <h2 className="text-lg font-bold text-rose-600">Brak dostępu lub błąd ładowania</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
          <button
            type="button"
            onClick={fetchStats}
            className="px-4 py-2 rounded-full bg-[#005BBF] text-white text-xs font-semibold cursor-pointer"
          >
            Spróbuj ponownie
          </button>
        </div>
      </div>
    );
  }

  const aiEnabled = stats.ai_guard?.config?.ai_enabled !== false;

  return (
    <div className="flex-1 overflow-y-auto p-5 sm:p-8">
      <div className="max-w-6xl mx-auto space-y-6 pb-12">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-headline text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white tracking-tight">
              Konsola Administratora — KeepGoals
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Aktywne konta: <strong>{stats.users.length}</strong> • Modele w projekcie:{" "}
              <strong>{stats.active_models.length}</strong> (Google Gemini)
              {checkedAt ? ` • Odświeżono: ${checkedAt}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={fetchStats}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#005BBF] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Odśwież statystyki</span>
            </button>
            <span className="px-3.5 py-2 rounded-full bg-[#E8F0FE] text-[#003A75] text-xs font-semibold">
              AI Cost Tracker &amp; Guard
            </span>
          </div>
        </div>

        {/* AI Guard Kill Switch & Daily Limits */}
        <div
          className={`rounded-3xl bg-white dark:bg-slate-800 border p-5 sm:p-6 space-y-4 ${
            aiEnabled
              ? "border-slate-200/80 dark:border-slate-700"
              : "border-rose-400 dark:border-rose-700"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {aiEnabled ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-rose-600" />
                )}
                <h2 className="font-semibold text-base text-slate-900 dark:text-white">
                  Bezpieczeństwo AI (Kill Switch &amp; Limity dzienne)
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Status dla użytkowników:{" "}
                <strong className={aiEnabled ? "text-emerald-700" : "text-rose-600"}>
                  {aiEnabled ? "AKTYWNE" : "WSTRZYMANE (KILL SWITCH)"}
                </strong>{" "}
                • Dzisiaj ({stats.ai_guard.today}):{" "}
                <strong>Free:</strong> {stats.ai_guard.today_free_calls ?? 0} wyw. ($
                {(stats.ai_guard.today_free_cost_usd ?? 0).toFixed(3)} / $
                {stats.ai_guard.config.free_global_daily_cost_usd.toFixed(2)}) •{" "}
                <strong>Pro:</strong> {stats.ai_guard.today_pro_calls ?? 0} wyw. ($
                {(stats.ai_guard.today_pro_cost_usd ?? 0).toFixed(3)}) •{" "}
                <strong>Razem:</strong> {stats.ai_guard.today_global_calls} wyw. ($
                {(stats.ai_guard.today_global_cost_usd ?? 0).toFixed(3)} / $
                {stats.ai_guard.config.global_daily_cost_usd.toFixed(2)})
              </p>
              {guardMsg && (
                <p className="text-xs font-semibold text-[#005BBF] pt-0.5">{guardMsg}</p>
              )}
            </div>

            <button
              type="button"
              disabled={guardSaving}
              onClick={() => handleUpdateAiGuard({ ai_enabled: !aiEnabled })}
              className={`px-5 py-2.5 rounded-full text-xs font-semibold text-white transition-colors cursor-pointer ${
                aiEnabled
                  ? "bg-rose-600 hover:bg-rose-700"
                  : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {aiEnabled ? "Awaryjnie wyłącz AI" : "Przywróć AI"}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-700">
            {/* Free Trial Pool */}
            <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                  Pakiet startowy Free (jednorazowy)
                </span>
                <span className="text-[11px] text-slate-500">Osobna pula • nie blokuje Pro</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Analizy (razem)</span>
                  <input
                    type="number"
                    min={0}
                    value={freeLifetimeLimit}
                    onChange={(e) => setFreeLifetimeLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Obrazy (razem)</span>
                  <input
                    type="number"
                    min={0}
                    value={freeLifetimeImageLimit}
                    onChange={(e) => setFreeLifetimeImageLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Live (razem)</span>
                  <input
                    type="number"
                    min={0}
                    value={freeLifetimeLiveLimit}
                    onChange={(e) => setFreeLifetimeLiveLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Pula Free/dzień</span>
                  <input
                    type="number"
                    min={0}
                    value={freeGlobalDailyLimit}
                    onChange={(e) => setFreeGlobalDailyLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Budżet Free ($)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.25"
                    value={freeGlobalDailyCostUsd}
                    onChange={(e) => setFreeGlobalDailyCostUsd(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={requireVerifiedEmail}
                  onChange={(e) => setRequireVerifiedEmail(e.target.checked)}
                  className="rounded border-slate-300 text-[#005BBF]"
                />
                <span>Wymagaj potwierdzonego e-maila dla darmowego pakietu (ochrona przed multikontami)</span>
              </label>
            </div>

            {/* Plan Pro + Platform Cost Cap */}
            <div className="rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-900/60 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-[#003A75] dark:text-blue-200">
                  Plan Pro (klienci) i bezpiecznik platformy
                </span>
                <span className="text-[11px] text-[#005BBF] dark:text-blue-300">
                  Miesięczny sufit kosztowy chroni marżę
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Pro / dzień</span>
                  <input
                    type="number"
                    min={0}
                    value={proDailyLimit}
                    onChange={(e) => setProDailyLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Pro obrazy/d</span>
                  <input
                    type="number"
                    min={0}
                    value={proDailyImageLimit}
                    onChange={(e) => setProDailyImageLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Pro Live/d</span>
                  <input
                    type="number"
                    min={0}
                    value={proDailyLiveLimit}
                    onChange={(e) => setProDailyLiveLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Pro $/mies.</span>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={proMonthlyCostCapUsd}
                    onChange={(e) => setProMonthlyCostCapUsd(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                  <span className="block font-medium">Max $/dzień</span>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={globalDailyCostUsd}
                    onChange={(e) => setGlobalDailyCostUsd(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11px] text-slate-500">
                  Pro budżet ≈ {(proMonthlyCostCapUsd * 4).toFixed(0)} PLN/mies. • Bezpiecznik ≈{" "}
                  {(globalDailyCostUsd * 4).toFixed(0)} PLN/dzień
                </span>
                <button
                  type="button"
                  disabled={guardSaving}
                  onClick={() =>
                    handleUpdateAiGuard({
                      free_lifetime_limit: freeLifetimeLimit,
                      free_lifetime_image_limit: freeLifetimeImageLimit,
                      free_lifetime_live_limit: freeLifetimeLiveLimit,
                      free_global_daily_limit: freeGlobalDailyLimit,
                      free_global_daily_cost_usd: freeGlobalDailyCostUsd,
                      require_verified_email_for_free: requireVerifiedEmail,
                      pro_daily_limit: proDailyLimit,
                      pro_daily_image_limit: proDailyImageLimit,
                      pro_daily_live_limit: proDailyLiveLimit,
                      pro_monthly_cost_cap_usd: proMonthlyCostCapUsd,
                      global_daily_cost_usd: globalDailyCostUsd,
                    })
                  }
                  className="px-4 py-1.5 rounded-full bg-[#005BBF] hover:bg-[#004A99] text-white text-xs font-semibold cursor-pointer"
                >
                  Zapisz limity
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Period Filter */}
        <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <Calendar className="w-4 h-4 text-[#005BBF]" />
            <span>Okres wyświetlania kosztów i zapytań:</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["all_time", "Cały czas"],
                ["this_month", "Bieżący miesiąc"],
                ["last_2_weeks", "Ostatnie 2 tyg."],
                ["first_half_month", "Pierwsza połowa mc."],
                ["custom", "Niestandardowy..."],
              ] as [DateFilter, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setDateFilter(val)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                  dateFilter === val
                    ? "bg-[#005BBF] text-white"
                    : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {dateFilter === "custom" && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
              <label className="flex items-center gap-2">
                <span>Od:</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
                />
              </label>
              <label className="flex items-center gap-2">
                <span>Do:</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
                />
              </label>
            </div>
          )}
        </div>

        {/* 3 KPI Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-5 flex items-center gap-4">
            <span className="w-11 h-11 rounded-2xl bg-blue-50 text-[#005BBF] inline-flex items-center justify-center shrink-0">
              <DollarSign className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs text-slate-500">
                {selectedEmail ? "Koszty użytkownika (PLN)" : "Suma kosztów AI (PLN)"}
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white">
                {totalCostPln.toFixed(2)} PLN
              </div>
              <div className="text-xs text-slate-400">
                ~${totalCostUsd.toFixed(4)} USD
              </div>
            </div>
          </div>

          <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-5 flex items-center gap-4">
            <span className="w-11 h-11 rounded-2xl bg-violet-50 text-violet-600 inline-flex items-center justify-center shrink-0">
              <Activity className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs text-slate-500">
                {selectedEmail ? "Zapytania użytkownika" : "Łączna liczba zapytań AI"}
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white">
                {totalCalls} zapytań
              </div>
              <div className="text-xs text-slate-400">
                {totalTokens.toLocaleString("pl-PL")} tokenów łącznie
              </div>
            </div>
          </div>

          <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-5 flex items-center gap-4">
            <span className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 inline-flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs text-slate-500">Konta użytkowników</div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white">
                {userRows.length}
              </div>
              <div className="text-xs text-slate-400">
                {selectedEmail ? `Filtr: ${selectedEmail}` : "Firebase Auth + Firestore"}
              </div>
            </div>
          </div>
        </div>

        {/* Breakdown by Gemini Model */}
        <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#005BBF]" />
            <h3 className="font-semibold text-base text-slate-900 dark:text-white">
              Podział kosztów wg modeli Gemini{" "}
              {selectedEmail ? `(${selectedEmail})` : "(Wszyscy)"}
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-700">
            {modelRows.map((m) => (
              <div
                key={m.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                    <span>{m.name}</span>
                    <code className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                      {m.id}
                    </code>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {m.role} • <strong>{m.calls} zapytań</strong> •{" "}
                    {(m.promptTokens + m.completionTokens).toLocaleString("pl-PL")} tok.
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold text-[#005BBF]">
                    {m.costPln.toFixed(2)} PLN
                  </div>
                  <div className="text-xs text-slate-400">${m.costUsd.toFixed(4)} USD</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Users Table */}
        <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-5 sm:p-6 space-y-4">
          {actionBanner && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-4 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-200">
              <span>{actionBanner}</span>
              <button
                type="button"
                onClick={() => setActionBanner(null)}
                className="text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
                aria-label="Zamknij komunikat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold text-base text-slate-900 dark:text-white">
              Konta użytkowników i zużycie AI ({userRows.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Szukaj e-maila..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSelectedEmail(null);
                  }}
                  className="pl-9 pr-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs outline-none focus:border-[#005BBF]"
                />
              </div>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortBy)}
                className="rounded-full border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs"
              >
                <option value="cost_desc">Sortuj: Najwyższy koszt</option>
                <option value="calls_desc">Sortuj: Najwięcej zapytań</option>
                <option value="notes_desc">Sortuj: Najwięcej notatek</option>
                <option value="email">Sortuj: E-mail A→Z</option>
              </select>
            </div>
          </div>

          {/* Clickable email pills */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedEmail(null);
                setSearchQuery("");
              }}
              className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer ${
                selectedEmail === null
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                  : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"
              }`}
            >
              Wszyscy ({userRows.length})
            </button>
            {userRows.slice(0, 25).map((u) => (
              <button
                key={u.email}
                type="button"
                onClick={() =>
                  setSelectedEmail((prev) => (prev === u.email ? null : u.email))
                }
                className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer inline-flex items-center gap-1.5 ${
                  selectedEmail === u.email
                    ? "bg-[#005BBF] text-white"
                    : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-200"
                }`}
              >
                <span>{u.email.split("@")[0]}</span>
                <span className="opacity-75">{u.costPln.toFixed(2)} zł</span>
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 text-xs">
                  <th className="py-2.5 pr-3 font-semibold">Użytkownik</th>
                  <th className="py-2.5 px-3 font-semibold">Plan / Limit</th>
                  <th className="py-2.5 px-3 font-semibold">Notatki / Projekty</th>
                  <th className="py-2.5 px-3 font-semibold">Zapytania AI</th>
                  <th className="py-2.5 px-3 font-semibold">Tokeny</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Suma (PLN)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Suma (USD)</th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Akcje</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/70">
                {filteredUsers.map((u) => {
                  const isOwner =
                    ADMIN_EMAILS.has(u.email.toLowerCase()) || u.email === user?.email;
                  return (
                    <tr
                      key={u.email}
                      onClick={() =>
                        setSelectedEmail((prev) => (prev === u.email ? null : u.email))
                      }
                      className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/40 ${
                        selectedEmail === u.email ? "bg-blue-50/70 dark:bg-blue-950/30" : ""
                      }`}
                    >
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {u.email}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {u.full_name ? `${u.full_name} • ` : ""}
                          {u.created_at ? u.created_at.slice(0, 10) : "b/d"}
                          {!isOwner && u.email_verified === false && (
                            <span className="ml-1.5 text-amber-600 font-medium">
                              • niezweryfikowany e-mail
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {isOwner ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-[11px] font-bold">
                            ADMIN
                          </span>
                        ) : u.plan === "pro" ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-bold">
                              <Crown className="w-3 h-3" />
                              <span>PRO</span>
                            </span>
                            <div className="text-[10px] text-slate-400">
                              mc: ${(u.month_cost_usd ?? 0).toFixed(2)} / $
                              {(
                                u.custom_monthly_cost_cap_usd ??
                                stats.ai_guard.config.pro_monthly_cost_cap_usd
                              ).toFixed(2)}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                (u.trial_used_calls ?? 0) >=
                                stats.ai_guard.config.free_lifetime_limit
                                  ? "bg-rose-50 text-rose-700"
                                  : "bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200"
                              }`}
                            >
                              FREE ({u.trial_used_calls ?? 0}/
                              {stats.ai_guard.config.free_lifetime_limit})
                            </span>
                            <div className="text-[10px] text-slate-400">
                              obr: {u.trial_used_image_calls ?? 0}/
                              {stats.ai_guard.config.free_lifetime_image_limit} • live:{" "}
                              {u.trial_used_live_calls ?? 0}/
                              {stats.ai_guard.config.free_lifetime_live_limit}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#005BBF] text-[11px] font-semibold">
                            {u.notes_count} not.
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 text-[11px] font-semibold">
                            {u.projects_count} proj.
                          </span>
                        </span>
                      </td>
                      <td className="py-3 px-3 font-medium">{u.callsCount}</td>
                      <td className="py-3 px-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                        {u.totalTokens.toLocaleString("pl-PL")}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-[#005BBF]">
                        {u.costPln.toFixed(2)} PLN
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-slate-500">
                        ${u.costUsd.toFixed(4)}
                      </td>
                      <td
                        className="py-3 pl-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isOwner ? (
                          <span className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200">
                            ADMIN
                          </span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              disabled={planUpdatingUid === u.uid || deletingUid === u.uid}
                              onClick={() =>
                                handleUpdateUserPlan(u, {
                                  plan: u.plan === "pro" ? "free" : "pro",
                                })
                              }
                              title={
                                u.plan === "pro"
                                  ? "Przełącz użytkownika z powrotem na darmowy pakiet Free"
                                  : "Aktywuj Plan Pro (niezależna pula dzienna + budżet miesięczny)"
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                                u.plan === "pro"
                                  ? "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200"
                                  : "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                              }`}
                            >
                              <Crown className="w-3.5 h-3.5" />
                              <span>{u.plan === "pro" ? "Zmień na Free" : "Nadaj Pro"}</span>
                            </button>
                            {u.plan !== "pro" && (u.trial_used_calls ?? 0) > 0 && (
                              <button
                                type="button"
                                disabled={planUpdatingUid === u.uid || deletingUid === u.uid}
                                onClick={() => handleUpdateUserPlan(u, { reset_trial: true })}
                                title="Wyzeruj wykorzystany pakiet startowy Free Trial"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold bg-blue-50 text-[#005BBF] hover:bg-blue-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={blockingUid === u.uid || deletingUid === u.uid}
                              onClick={() => handleToggleUserBlock(u)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                                u.ai_blocked
                                  ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                  : "bg-amber-50 text-amber-800 hover:bg-amber-100"
                              }`}
                            >
                              {u.ai_blocked ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Odblokuj AI</span>
                                </>
                              ) : (
                                <>
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>Zablokuj AI</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={deletingUid === u.uid}
                              onClick={() => {
                                setDeleteUsageLogs(true);
                                setDeleteTarget(u);
                              }}
                              title="Trwale usuń użytkownika i jego dane"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Usuń</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Delete User Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => {
            if (!deletingUid) setDeleteTarget(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 inline-flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </span>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Trwale usunąć konto użytkownika?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tej operacji nie można cofnąć. Zostanie usunięte konto logowania w Firebase Auth
                  oraz wszystkie dane użytkownika w KeepGoals.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-3.5 text-xs space-y-1">
              <div className="font-semibold text-slate-900 dark:text-white break-all">
                {deleteTarget.email}
              </div>
              {deleteTarget.full_name && (
                <div className="text-slate-500">{deleteTarget.full_name}</div>
              )}
              <div className="text-slate-500 pt-1">
                Notatki: <strong>{deleteTarget.notes_count}</strong> • Projekty:{" "}
                <strong>{deleteTarget.projects_count}</strong> • Zapytania AI:{" "}
                <strong>{deleteTarget.callsCount}</strong>
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteUsageLogs}
                onChange={(e) => setDeleteUsageLogs(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
              <span>
                Usuń również historię logów kosztów AI tego użytkownika (<code>api_usage</code>),
                aby zniknął całkowicie z zestawienia.
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={Boolean(deletingUid)}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="button"
                disabled={Boolean(deletingUid)}
                onClick={handleConfirmDeleteUser}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingUid ? "Usuwanie..." : "Tak, usuń trwale konto"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
