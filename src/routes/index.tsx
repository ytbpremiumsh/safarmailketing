import { restoreCloudSession } from "@/lib/auth-session";
import type { Session as SupabaseSession } from "@supabase/supabase-js";
import { getCreditBalance } from "../../supabase/functions/_shared/mailketing-credit.ts";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  History,
  ImageIcon,
  KeyRound,
  LayoutTemplate,
  Loader2,
  LogOut,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Settings,
  Trash2,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { compressUpload, IMMUTABLE_CACHE_SECONDS } from "@/lib/media-upload";
import { canSubmitCredentials, normalizeLoginEmail } from "@/lib/auth-input";
import { supabase } from "@/integrations/supabase/client";

// Backend Lovable Cloud — diambil dari env yang dibuat otomatis, jangan hardcode.
const SB_URL = import.meta.env["VITE_SUPABASE_URL"] as string;
const SB_KEY = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string;
const headers = (token?: string) => ({
  apikey: SB_KEY,
  "Content-Type": "application/json",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

// Kuota backend proyek terlampaui -> Supabase membalas dengan pesan teknis
// "Service for this project is restricted ... exceed_cached_egress_quota".
// Terjemahkan ke pesan ramah sebelum ditampilkan ke pengguna.
const SERVICE_RESTRICTED_RE =
  /service for this project is restricted|exceed_cached_egress_quota|exceed.{0,20}quota/i;

export function friendlyError(e: unknown, fallback = "Terjadi kesalahan."): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (SERVICE_RESTRICTED_RE.test(raw)) {
    return "Layanan aplikasi sedang tidak tersedia karena kuota pemakaian telah terlampaui. Silakan coba lagi nanti, atau hubungi admin untuk menaikkan paket layanan.";
  }
  if (/invalid login credentials|invalid_credentials/i.test(raw)) return "Email atau password tidak cocok. Periksa kembali, atau gunakan Lupa password.";
  if (/email not confirmed/i.test(raw)) return "Email belum dikonfirmasi. Periksa tautan konfirmasi di email Anda.";
  return raw || fallback;
}
const getVerifiedSenders = (provider: any): string[] => {
  const preferred = provider?.verified_senders;
  const source = Array.isArray(preferred) && preferred.length ? preferred : provider?.senders;
  const emails = new Set<string>();
  const visit = (value: any, depth = 0) => {
    if (depth > 6 || value === null || value === undefined) return;
    if (typeof value === "string") {
      const email = value.trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) emails.add(email);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1));
      return;
    }
    if (typeof value === "object") Object.values(value).forEach((item) => visit(item, depth + 1));
  };
  visit(source);
  return Array.from(emails);
};

const getSenderDefaultName = (email: string, fallback = "") => {
  const normalized = String(email ?? "")
    .trim()
    .toLowerCase();
  const knownNames: Record<string, string> = {
    "admin@safariman.id": "Safar Iman",
    "noreply@ayopintar.com": "Ayo Pintar",
    "noreply@prestasikita.com": "Prestasi Kita",
  };
  if (knownNames[normalized]) return knownNames[normalized];
  if (fallback.trim()) return fallback.trim();
  const domainName = normalized.split("@")[1]?.split(".")[0] ?? "";
  return domainName
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
};

type Notice = { success: boolean; message: string };
type Session = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user: { id: string; email: string };
};
type Contact = {
  id: string;
  email: string;
  registration_code?: string;
  full_name?: string;
  first_name?: string;
  last_name?: string;
  mobile?: string;
  category?: string;
  status?: string;
  unsubscribed_at?: string;
  bounce_count?: number;
  custom_fields?: Record<string, string>;
  workspace_sender?: string;
};
type Template = {
  id: string;
  name: string;
  subject: string;
  html_content: string;
  category?: string;
};
type Campaign = {
  id: string;
  name: string;
  subject: string;
  status: string;
  total_count: number;
  sent_count: number;
  failed_count: number;
  opened_count?: number;
  clicked_count?: number;
  scheduled_at?: string;
  created_at: string;
  updated_at?: string;
  completed_at?: string;
  audience_summary?: string;
};
type DailyEmailStat = {
  day: string;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  rejected: number;
  failed: number;
};

type View = "dashboard" | "compose" | "contacts" | "templates" | "media" | "history" | "settings";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Safar Mail — Email Marketing" },
      {
        name: "description",
        content: "Dashboard email marketing Mailketing untuk Safar Iman.",
      },
      { property: "og:title", content: "Safar Mail — Email Marketing" },
      { property: "og:description", content: "Kelola kontak, template, dan kampanye email Safar Iman." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: App,
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let refreshAccessTokenHandler: (() => Promise<string | null>) | null = null;
let currentAccessToken: string | null = null;

function tokenExpiresAt(token: string) {
  try {
    const value = (token.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    return Number(JSON.parse(atob(value)).exp) * 1000;
  } catch {
    return 0;
  }
}

function tokenIssuedAt(token: string) {
  try {
    const value = (token.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    return Number(JSON.parse(atob(value)).iat) * 1000;
  } catch {
    return 0;
  }
}
async function api(path: string, token: string, init?: RequestInit, retry = true) {
  const requestToken = currentAccessToken ?? token;
  if (path.includes("/functions/")) {
    const age = Date.now() - tokenIssuedAt(requestToken);
    if (age < 2000) await pause(Math.min(2500, 2000 - age));
  }
  const response = await fetch(`${SB_URL}${path}`, {
    ...init,
    headers: { ...headers(requestToken), ...(init?.headers ?? {}) },
  });
  const data = await response.json().catch(() => null);
  const message = String(
    data?.message || data?.msg || data?.error_description || data?.error || "",
  );
  if (!response.ok && retry && /issued at.*future|not valid yet|jwt.*future/i.test(message)) {
    await pause(2500);
    return api(path, requestToken, init, false);
  }
  if (
    !response.ok &&
    retry &&
    response.status === 401 &&
    /jwt expired|token.*expired|invalid jwt/i.test(message) &&
    refreshAccessTokenHandler
  ) {
    const freshToken = await refreshAccessTokenHandler();
    if (freshToken) return api(path, freshToken, init, false);
  }
  if (!response.ok) {
    if (path.startsWith("/rest/v1/contacts")) {
      if (data?.code === "PGRST204" || data?.code === "42P10") {
        throw new Error(
          "Skema kontak belum diperbarui. Terapkan migrasi contact_workspace_storage di Supabase, lalu coba simpan kembali.",
        );
      }
      if (data?.code === "23505") {
        throw new Error(
          "Email sudah terdaftar. Edit kontak yang ada atau periksa kunci unik workspace dan email di database.",
        );
      }
    }
    throw new Error(message || `HTTP ${response.status}`);
  }
  return data;
}

async function apiAll(path: string, token: string, pageSize = 1000) {
  const allRows: any[] = [];
  let offset = 0;
  while (true) {
    const separator = path.includes("?") ? "&" : "?";
    const page = await api(`${path}${separator}limit=${pageSize}&offset=${offset}`, token);
    if (!Array.isArray(page)) throw new Error("Respons daftar data tidak valid.");
    allRows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return allRows;
}

function fromAuthSession(value: SupabaseSession | null): Session | null {
  return value ? { ...value, user: { id: value.user.id, email: value.user.email ?? "" } } : null;
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const saveSession = useCallback((next: Session | null) => {
    currentAccessToken = next?.access_token ?? null;
    setSession(next);
  }, []);

  useEffect(() => {
    // Preserve the recovery proof before the SDK consumes the fragment.
    if (new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery") {
      window.location.replace(`/reset-password${window.location.hash}`);
      return;
    }
    let cancelled = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (cancelled) return;
      if (event === "PASSWORD_RECOVERY" && next) {
        const recovery = new URLSearchParams({ type: "recovery", access_token: next.access_token, refresh_token: next.refresh_token });
        window.location.replace(`/reset-password#${recovery}`);
        return;
      }
      saveSession(fromAuthSession(next));
    });
    const refresh = async (): Promise<string | null> => {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) return null;
      if (!cancelled) saveSession(fromAuthSession(data.session));
      return data.session?.access_token ?? null;
    };
    refreshAccessTokenHandler = refresh;
    const restore = async () => {
      try {
        const next = await restoreCloudSession(supabase.auth, localStorage.getItem("safar-session"));
        if (!cancelled) saveSession(fromAuthSession(next));
      } catch {
        if (!cancelled) saveSession(null);
      } finally {
        localStorage.removeItem("safar-session");
        if (!cancelled) setReady(true);
      }
    };
    void restore();
    return () => {
      cancelled = true;
      subscription.unsubscribe();
      if (refreshAccessTokenHandler === refresh) refreshAccessTokenHandler = null;
    };
  }, [saveSession]);
  if (!ready) return <Center><Loader2 className="animate-spin text-emerald-600" /></Center>;
  if (!session) return <Auth onSession={saveSession} />;
  return <Dashboard session={session} onLogout={() => {
    void supabase.auth.signOut({ scope: "local" }).then(({ error }) => {
      if (!error) saveSession(null);
    });
  }} />;
}

function Auth({ onSession }: { onSession: (s: Session) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [showPassword, setShowPassword] = useState(false),
    [name, setName] = useState(""),
    [loading, setLoading] = useState(false),
    [notice, setNotice] = useState<Notice | null>(null);
  const submit = async () => {
    if (loading || !canSubmitCredentials(email, password, mode === "register")) return;
    setLoading(true);
    setNotice(null);
    try {
      const credentials = { email: normalizeLoginEmail(email), password };
      const { data, error } = mode === "login"
        ? await supabase.auth.signInWithPassword(credentials)
        : await supabase.auth.signUp({ ...credentials, options: {
            data: { full_name: name }, emailRedirectTo: window.location.origin,
          } });
      if (error) throw error;
      if (!data.session) {
        setNotice({
          success: true,
          message: "Pendaftaran diterima. Konfirmasikan email Anda melalui tautan yang dikirim. Akses data tetap menunggu aktivasi administrator.",
        });
        return;
      }
      onSession(fromAuthSession(data.session)!);
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Terjadi kesalahan."),
      });
    } finally {
      setLoading(false);
    }
  };

  const recoverPassword = async () => {
    if (loading) return;
    if (!canSubmitCredentials(email, "placeholder")) {
      setNotice({ success: false, message: "Masukkan email terlebih dahulu." });
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizeLoginEmail(email), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      setNotice({
        success: true,
        message: "Jika email terdaftar, tautan pengaturan ulang password akan dikirim. Periksa juga folder spam.",
      });
    } catch (e) {
      setNotice({ success: false, message: "Permintaan pemulihan belum berhasil. Tunggu sebentar lalu coba lagi." });
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-50">
      <div className="pointer-events-none absolute -left-32 -top-32 size-96 rounded-full bg-emerald-200/50 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -right-24 size-[30rem] rounded-full bg-teal-200/40 blur-3xl" />

      <div className="relative grid min-h-screen lg:grid-cols-[1.08fr_0.92fr]">
        <section className="relative hidden overflow-hidden bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-950 px-12 py-10 text-white lg:flex lg:flex-col lg:justify-between xl:px-16">
          <div className="pointer-events-none absolute inset-0 opacity-20 [background-image:radial-gradient(circle_at_center,white_1px,transparent_1px)] [background-size:28px_28px]" />
          <div className="pointer-events-none absolute -right-28 top-1/4 size-80 rounded-full border border-white/10 bg-white/5" />
          <div className="pointer-events-none absolute -right-10 top-1/3 size-48 rounded-full border border-white/10" />

          <div className="relative flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl border border-white/20 bg-white/10 shadow-lg backdrop-blur">
              <Mail size={23} />
            </span>
            <div>
              <p className="text-lg font-bold tracking-tight">Safar Mail</p>
              <p className="text-xs text-emerald-200">Email Marketing Management</p>
            </div>
          </div>

          <div className="relative max-w-xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-300/30 bg-emerald-400/10 px-3 py-1.5 text-xs font-semibold text-emerald-100 backdrop-blur">
              <ShieldCheck size={15} />
              Portal Administrasi Terproteksi
            </span>
            <h1 className="mt-6 text-4xl font-bold leading-tight tracking-tight xl:text-5xl">
              Kelola kampanye email dengan lebih mudah dan terukur.
            </h1>
            <p className="mt-5 max-w-lg text-base leading-7 text-emerald-100/80">
              Pantau pengiriman, engagement, kontak, template, serta laporan Mailketing dari satu
              dashboard yang terintegrasi.
            </p>

            <div className="mt-9 grid max-w-lg grid-cols-3 gap-3">
              {[
                ["Kampanye", "Terjadwal"],
                ["Tracking", "Realtime"],
                ["Data", "Terpusat"],
              ].map(([title, value]) => (
                <div
                  key={title}
                  className="rounded-2xl border border-white/10 bg-white/[0.07] p-4 backdrop-blur-sm"
                >
                  <p className="text-xs text-emerald-200">{title}</p>
                  <p className="mt-1 text-sm font-semibold">{value}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="relative flex items-center justify-between text-xs text-emerald-200/80">
            <span>Safar Iman Email Marketing</span>
            <span>Secure Admin Access</span>
          </div>
        </section>

        <main className="flex min-h-screen items-center justify-center px-4 py-8 sm:px-8 lg:px-12">
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center justify-center gap-3 lg:hidden">
              <span className="grid size-11 place-items-center rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-800 text-white shadow-lg shadow-emerald-200">
                <Mail size={21} />
              </span>
              <div>
                <p className="font-bold text-slate-900">Safar Mail</p>
                <p className="text-xs text-slate-500">Email Marketing Management</p>
              </div>
            </div>

            <Card className="overflow-hidden rounded-[28px] border border-white/80 bg-white/95 shadow-2xl shadow-slate-900/[0.08] backdrop-blur-xl">
              <CardHeader className="space-y-3 px-6 pb-3 pt-7 sm:px-8 sm:pt-8">
                <span className="w-fit rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
                  Administrator
                </span>
                <div>
                  <CardTitle className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                    {mode === "login" ? "Selamat datang kembali" : "Daftar akun Safar Mail"}
                  </CardTitle>
                  <p className="mt-2 text-sm leading-6 text-slate-500">
                    {mode === "login" ? "Masuk menggunakan akun admin untuk mengelola Safar Mail." : "Konfirmasikan email Anda; akses data memerlukan persetujuan administrator."}
                  </p>
                </div>
              </CardHeader>

              <CardContent className="space-y-5 px-6 pb-7 sm:px-8 sm:pb-8">
                {notice && <NoticeBox notice={notice} />}

                {mode === "register" && (
                  <Field label="Nama lengkap">
                    <Input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Masukkan nama lengkap"
                      autoComplete="name"
                      className="h-12 rounded-xl border-slate-200 bg-slate-50/70 px-4 transition focus:bg-white"
                    />
                  </Field>
                )}

                <Field label="Alamat email">
                  <div className="relative">
                    <Mail
                      size={18}
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <Input
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void submit();
                      }}
                      placeholder="contoh: admin@email.com"
                      autoComplete="email"
                      inputMode="email"
                      className="h-12 rounded-xl border-slate-200 bg-slate-50/70 pl-11 pr-4 transition focus:bg-white"
                    />
                  </div>
                </Field>

                <Field label="Password">
                  <div className="relative">
                    <KeyRound
                      size={18}
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <Input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void submit();
                      }}
                      placeholder="Masukkan password"
                      minLength={mode === "register" ? 8 : 1}
                      autoComplete="current-password"
                      className="h-12 rounded-xl border-slate-200 bg-slate-50/70 pl-11 pr-12 transition focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-slate-400 transition-colors hover:bg-emerald-50 hover:text-emerald-700 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-500"
                      aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                      title={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                    >
                      {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                    </button>
                  </div>
                </Field>

                <div className="flex items-center justify-end">
                  <Button
                    type="button"
                    variant="link"
                    disabled={loading}
                    onClick={recoverPassword}
                  >
                    Lupa password?
                  </Button>
                </div>

                <Button
                  className="h-12 w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 font-semibold shadow-lg shadow-emerald-200 transition hover:from-emerald-700 hover:to-teal-800"
                  disabled={loading || !canSubmitCredentials(email, password, mode === "register")}
                  onClick={submit}
                >
                  {loading ? <Loader2 className="animate-spin" /> : <KeyRound />}
                  {loading ? "Memverifikasi..." : mode === "login" ? "Masuk ke Dashboard" : "Daftar akun"}
                </Button>

                <Button variant="link" className="w-full" disabled={loading} onClick={() => {
                  setMode(mode === "login" ? "register" : "login");
                  setPassword("");
                  setNotice(null);
                }}>{mode === "login" ? "Belum punya akun? Daftar" : "Sudah punya akun? Masuk"}</Button>

                <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs leading-5 text-slate-500">
                  <ShieldCheck size={17} className="mt-0.5 shrink-0 text-emerald-600" />
                  <p>Akses dibatasi untuk akun yang telah diaktifkan oleh administrator.</p>
                </div>
              </CardContent>
            </Card>

            <p className="mt-6 text-center text-xs text-slate-400">
              Dengan masuk, Anda menyetujui kebijakan keamanan Safar Mail.
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}

function Dashboard({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const token = session.access_token;
  const [view, setView] = useState<View>("dashboard"),
    [loading, setLoading] = useState(false),
    [notice, setNotice] = useState<Notice | null>(null),
    [profile, setProfile] = useState<any>(null),
    [contacts, setContacts] = useState<Contact[]>([]),
    [templates, setTemplates] = useState<Template[]>([]),
    [campaigns, setCampaigns] = useState<Campaign[]>([]),
    [dailyStats, setDailyStats] = useState<DailyEmailStat[]>([]),
    [dailyRange, setDailyRange] = useState(14),
    [dailyStatsLoading, setDailyStatsLoading] = useState(false),
    [provider, setProvider] = useState<any>(null),
    [profileLoaded, setProfileLoaded] = useState(false),
    [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      const [p, roles] = await Promise.all([
        api(`/rest/v1/profiles?id=eq.${session.user.id}&select=id,email,full_name,active`, token),
        api(`/rest/v1/user_roles?user_id=eq.${session.user.id}&select=role,verified_at`, token),
      ]);
      const account = p[0];
      const role = roles[0];
      setProfile(account ? { ...account, role: role?.role === "admin" && role?.verified_at ? "admin" : "operator" } : null);
      setProfileLoaded(true);
      if (!account?.active || !role) return;
      const [c, t, h] = await Promise.all([
        apiAll("/rest/v1/contacts?select=*&order=created_at.desc,id.asc", token),
        api("/rest/v1/templates?select=*&order=updated_at.desc", token),
        api("/rest/v1/campaigns?select=*&order=created_at.desc&limit=100", token),
      ]);
      setContacts(c);
      setTemplates(t);
      setCampaigns(h);
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal memuat data."),
      });
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
    try {
      setSidebarCollapsed(localStorage.getItem("safar-sidebar-collapsed") === "true");
    } catch {}
  }, []);
  const toggleSidebar = () => {
    setSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      try {
        localStorage.setItem("safar-sidebar-collapsed", String(next));
      } catch {}
      return next;
    });
  };
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timeout);
      timeout = setTimeout(onLogout, 30 * 60 * 1000);
    };
    const events = ["pointerdown", "keydown", "scroll"];
    events.forEach((event) => window.addEventListener(event, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timeout);
      events.forEach((event) => window.removeEventListener(event, reset));
    };
  }, [onLogout]);
  const invoke = async (body: any) =>
    api("/functions/v1/mailketing", token, {
      method: "POST",
      body: JSON.stringify(body),
    });
  useEffect(() => {
    if (view !== "dashboard") return;
    let active = true;
    let refreshing = false;
    const refreshDailyStats = async () => {
      if (refreshing || document.visibilityState !== "visible") return;
      refreshing = true;
      setDailyStatsLoading(true);
      try {
        const rows = await api("/rest/v1/rpc/get_daily_email_stats", token, {
          method: "POST",
          body: JSON.stringify({ p_days: dailyRange }),
        });
        if (active) setDailyStats(Array.isArray(rows) ? rows : []);
      } catch (error) {
        // Statistik adalah informasi pendukung. Pertahankan data terakhir dan
        // jangan menutupi dashboard dengan error global jika refresh sementara gagal.
        console.warn("Statistik harian gagal diperbarui; data terakhir dipertahankan.", error);
      } finally {
        refreshing = false;
        if (active) setDailyStatsLoading(false);
      }
    };
    refreshDailyStats();
    const interval = window.setInterval(refreshDailyStats, 300000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [token, view, dailyRange]);
  // Pengiriman berjalan mandiri melalui Supabase Cron.
  // Dashboard hanya memantau progres agar antrean tidak bergantung pada browser.
  const hasRunningCampaign = campaigns.some((campaign) =>
    ["processing", "scheduled"].includes(campaign.status),
  );
  const shouldRefreshCampaignStats =
    hasRunningCampaign || view === "history" || view === "dashboard";
  useEffect(() => {
    if (!shouldRefreshCampaignStats) return;
    let refreshing = false;
    const refreshProgress = async () => {
      if (refreshing || document.visibilityState !== "visible") return;
      refreshing = true;
      try {
        const rows = await api(
          "/rest/v1/campaigns?select=*&order=created_at.desc&limit=100",
          token,
        );
        setCampaigns(Array.isArray(rows) ? rows : []);
      } catch {
        // Pertahankan data terakhir; percobaan berikutnya berjalan otomatis.
      } finally {
        refreshing = false;
      }
    };
    const interval = window.setInterval(refreshProgress, 30000);
    window.addEventListener("focus", refreshProgress);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshProgress);
    };
  }, [token, shouldRefreshCampaignStats]);

  const syncInFlight = useRef(false);
  const sync = async (options: { silent?: boolean } = {}) => {
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    if (!options.silent) setLoading(true);
    try {
      const d = await invoke({ action: "sync" });
      if (d.code === "ACCOUNT_INACTIVE") {
        setProvider(null);
        setProfile((current: any) => (current ? { ...current, active: false } : current));
        setProfileLoaded(true);
        if (!options.silent) {
          setNotice({
            success: false,
            message: "Akun Anda belum aktif. Hubungi admin untuk mengaktifkannya.",
          });
        }
        return;
      }
      setProvider(d);
      if (!options.silent) {
        setNotice({ success: d.success, message: friendlyError(new Error(String(d.message ?? "")), d.message) });
      }
    } catch (e) {
      const message = friendlyError(e, "Koneksi gagal.");
      setProvider({ success: false, credit_balance: null, token_configured: /token mailketing belum/i.test(message) ? false : undefined, message });
      if (!options.silent) {
        setNotice({
          success: false,
          message: friendlyError(e, "Koneksi gagal."),
        });
      }
    } finally {
      syncInFlight.current = false;
      if (!options.silent) setLoading(false);
    }
  };
  useEffect(() => {
    const refreshCredits = () => {
      if (document.visibilityState === "visible") sync({ silent: true });
    };
    refreshCredits();
    const interval = window.setInterval(refreshCredits, 30000);
    window.addEventListener("focus", refreshCredits);
    document.addEventListener("visibilitychange", refreshCredits);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshCredits);
      document.removeEventListener("visibilitychange", refreshCredits);
    };
  }, [token]);
  const totalRecipients = campaigns.reduce((n, c) => n + c.total_count, 0);
  const sentCount = campaigns.reduce((n, c) => n + c.sent_count, 0);
  const failedCount = campaigns.reduce((n, c) => n + c.failed_count, 0);
  const attemptedCount = sentCount + failedCount;
  const stats = {
    campaigns: campaigns.length,
    total: totalRecipients,
    sent: sentCount,
    failed: failedCount,
    opened: campaigns.reduce((n, c) => n + (c.opened_count ?? 0), 0),
    clicked: campaigns.reduce((n, c) => n + (c.clicked_count ?? 0), 0),
    queued: Math.max(totalRecipients - attemptedCount, 0),
    scheduled: campaigns.filter((c) => c.status === "scheduled").length,
    successRate: attemptedCount ? Math.round((sentCount / attemptedCount) * 100) : 0,
  };
  const nav = [
    { id: "dashboard" as View, label: "Ringkasan", icon: BarChart3 },
    { id: "compose" as View, label: "Kampanye", icon: Send },
    { id: "contacts" as View, label: "Kontak", icon: Users },
    { id: "templates" as View, label: "Template", icon: LayoutTemplate },
    { id: "media" as View, label: "Media", icon: FolderOpen },
    { id: "history" as View, label: "Riwayat", icon: History },
    { id: "settings" as View, label: "Pengaturan", icon: Settings },
  ];
  if (profileLoaded && !profile?.active)
    return (
      <Center>
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Akun belum aktif</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-slate-600">
            <p>
              Akun <b>{session.user.email}</b>{" "}
              {profile ? "berstatus nonaktif." : "belum memiliki profil di sistem."} Minta admin
              mengaktifkan akun Anda, lalu masuk kembali.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => load()}>
                Coba lagi
              </Button>
              <Button onClick={onLogout}>
                <LogOut /> Keluar
              </Button>
            </div>
          </CardContent>
        </Card>
      </Center>
    );
  const activeNav = nav.find((item) => item.id === view);
  const content = (
    <>
      {notice && <NoticeBox notice={notice} />}
      {view === "dashboard" && (
        <Overview
          campaigns={campaigns}
          contacts={contacts.length}
          stats={stats}
          provider={provider}
          dailyStats={dailyStats}
          dailyRange={dailyRange}
          setDailyRange={setDailyRange}
          dailyStatsLoading={dailyStatsLoading}
        />
      )}
      {view === "contacts" && (
        <Contacts
          contacts={contacts}
          provider={provider}
          token={token}
          userId={session.user.id}
          reload={load}
          setNotice={setNotice}
        />
      )}
      {view === "templates" && (
        <Templates
          templates={templates}
          contacts={contacts}
          token={token}
          userId={session.user.id}
          reload={load}
          setNotice={setNotice}
        />
      )}
      {view === "compose" && (
        <Compose
          contacts={contacts}
          templates={templates}
          provider={provider}
          testRecipient={session.user.email ?? ""}
          invoke={invoke}
          reload={load}
          sync={sync}
          setNotice={setNotice}
        />
      )}
      {view === "media" && (
        <MediaView token={token} userId={session.user.id} setNotice={setNotice} />
      )}
      {view === "history" && (
        <HistoryView
          campaigns={campaigns}
          token={token}
          invoke={invoke}
          reload={load}
          setNotice={setNotice}
        />
      )}
      {view === "settings" && (
        <SettingsView
          invoke={invoke}
          sync={sync}
          provider={provider}
          token={token}
          admin={profile?.role === "admin"}
          setNotice={setNotice}
        />
      )}
    </>
  );
  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,_#ecfdf5_0,_#f8fafc_38%,_#f8fafc_100%)] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-white/70 bg-white/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white shadow-lg shadow-emerald-200">
              <Mail size={20} />
            </span>
            <div className="min-w-0">
              <b className="block truncate text-sm sm:text-base">Safar Mail</b>
              <p className="truncate text-xs text-slate-500">
                {activeNav?.label} · {session.user.email}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {loading && <Loader2 size={18} className="animate-spin text-emerald-600" />}
            <span className="hidden rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold capitalize text-emerald-700 sm:inline">
              {profile?.role || "Memuat"}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={onLogout}
              aria-label="Keluar"
              className="rounded-xl"
            >
              <LogOut size={16} />
              <span className="hidden sm:inline">Keluar</span>
            </Button>
          </div>
        </div>
      </header>

      <div
        className={`mx-auto grid max-w-[1440px] gap-5 px-3 py-4 transition-[grid-template-columns] duration-300 sm:px-6 sm:py-7 lg:gap-7 ${sidebarCollapsed ? "lg:grid-cols-[88px_minmax(0,1fr)]" : "lg:grid-cols-[250px_minmax(0,1fr)]"}`}
      >
        <aside className="sticky top-24 hidden h-fit overflow-hidden rounded-3xl border border-white/80 bg-white/90 p-3 shadow-xl shadow-slate-200/50 backdrop-blur transition-all duration-300 lg:block">
          <button
            type="button"
            onClick={toggleSidebar}
            className={`mb-3 flex w-full items-center rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-800 text-white transition-all hover:shadow-lg ${sidebarCollapsed ? "justify-center p-3" : "justify-between p-4"}`}
            title={sidebarCollapsed ? "Tampilkan sidebar" : "Sembunyikan sidebar"}
            aria-label={sidebarCollapsed ? "Tampilkan sidebar" : "Sembunyikan sidebar"}
          >
            {!sidebarCollapsed && (
              <span className="text-left">
                <span className="block text-xs font-medium text-emerald-100">Email Marketing</span>
                <span className="mt-1 block text-sm font-semibold">Menu Utama</span>
              </span>
            )}
            {sidebarCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
          </button>
          <nav className="grid gap-1.5">
            {nav.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => {
                  setView(id);
                  setNotice(null);
                }}
                className={`group flex w-full items-center rounded-2xl py-3 text-left text-sm font-medium transition-all ${sidebarCollapsed ? "justify-center px-2" : "gap-3 px-3.5"} ${view === id ? "bg-emerald-50 text-emerald-700 shadow-sm" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`}
                title={sidebarCollapsed ? label : undefined}
                aria-label={label}
              >
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-xl transition-colors ${view === id ? "bg-emerald-600 text-white" : "bg-slate-100 group-hover:bg-white"}`}
                >
                  <Icon size={17} />
                </span>
                {!sidebarCollapsed && <span>{label}</span>}
              </button>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 space-y-5 pb-24 lg:pb-8">{content}</main>
      </div>

      <nav className="fixed inset-x-2 bottom-2 z-40 grid grid-cols-7 rounded-2xl border border-white/80 bg-white/95 p-1.5 shadow-2xl shadow-slate-400/30 backdrop-blur-xl lg:hidden">
        {nav.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => {
              setView(id);
              setNotice(null);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className={`flex min-w-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-medium transition ${view === id ? "bg-emerald-600 text-white" : "text-slate-500"}`}
          >
            <Icon size={18} />
            <span className="w-full truncate">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function Overview({
  campaigns,
  contacts,
  stats,
  provider,
  dailyStats,
  dailyRange,
  setDailyRange,
  dailyStatsLoading,
}: any) {
  const creditBalance = getCreditBalance(provider);
  const [showDailyTable, setShowDailyTable] = useState(false);
  const dailyChartData = (dailyStats as DailyEmailStat[]).map((row) => ({
    ...row,
    label: new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
    }).format(new Date(`${row.day}T00:00:00+07:00`)),
  }));
  const dailyTotals = (dailyStats as DailyEmailStat[]).reduce(
    (total, row) => ({
      sent: total.sent + Number(row.sent || 0),
      delivered: total.delivered + Number(row.delivered || 0),
      opened: total.opened + Number(row.opened || 0),
      clicked: total.clicked + Number(row.clicked || 0),
      bounced: total.bounced + Number(row.bounced || 0),
      rejected: total.rejected + Number(row.rejected || 0),
      failed: total.failed + Number(row.failed || 0),
    }),
    {
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      bounced: 0,
      rejected: 0,
      failed: 0,
    },
  );
  return (
    <>
      <PageHeading
        title="Ringkasan"
        description="Aktivitas email marketing terbaru."
        icon={<BarChart3 />}
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Kredit Mailketing" value={creditBalance ?? "—"} icon={<Mail />} />
        <Stat label="Total kontak" value={contacts} icon={<Users />} />
        <Stat label="Total penerima" value={stats.total} icon={<Send />} />
        <Stat label="Berhasil terkirim" value={stats.sent} icon={<CheckCircle2 />} />
        <Stat label="Gagal terkirim" value={stats.failed} icon={<AlertCircle />} />
        <Stat label="Antre / terjadwal" value={stats.queued} icon={<Clock3 />} />
        <Stat label="Email dibuka" value={stats.opened} icon={<Mail />} />
        <Stat label="Tautan diklik" value={stats.clicked} icon={<BarChart3 />} />
      </div>
      {provider?.message && creditBalance === undefined && (
        <NoticeBox notice={{ success: false, message: provider.message }} />
      )}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Statistik Pengiriman</CardTitle>
              <p className="mt-1 text-sm text-slate-500">
                Ringkasan dari {stats.campaigns} kampanye yang tersimpan.
              </p>
            </div>
            <span className="w-fit rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-bold text-emerald-700">
              {stats.successRate}% berhasil
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="h-3 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 transition-all duration-700"
              style={{ width: `${stats.successRate}%` }}
            />
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
            <div className="rounded-2xl bg-emerald-50 p-3">
              <p className="text-emerald-700">Terkirim</p>
              <b className="mt-1 block text-xl text-emerald-900">{stats.sent}</b>
            </div>
            <div className="rounded-2xl bg-red-50 p-3">
              <p className="text-red-700">Gagal</p>
              <b className="mt-1 block text-xl text-red-900">{stats.failed}</b>
            </div>
            <div className="rounded-2xl bg-amber-50 p-3">
              <p className="text-amber-700">Dalam antrean</p>
              <b className="mt-1 block text-xl text-amber-900">{stats.queued}</b>
            </div>
            <div className="rounded-2xl bg-sky-50 p-3">
              <p className="text-sky-700">Dibuka</p>
              <b className="mt-1 block text-xl text-sky-900">
                {stats.opened} ({stats.sent ? Math.round((stats.opened / stats.sent) * 100) : 0}%)
              </b>
            </div>
            <div className="rounded-2xl bg-violet-50 p-3">
              <p className="text-violet-700">Klik</p>
              <b className="mt-1 block text-xl text-violet-900">
                {stats.clicked} ({stats.sent ? Math.round((stats.clicked / stats.sent) * 100) : 0}%)
              </b>
            </div>
          </div>
        </CardContent>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle>Statistik Pengiriman Email Harian</CardTitle>
              <p className="mt-1 text-sm text-slate-500">
                Aktivitas berdasarkan WIB, diperbarui otomatis setiap 5 menit.
              </p>
            </div>
            <div className="flex w-fit rounded-xl bg-slate-100 p-1">
              {[7, 14, 30].map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setDailyRange(days)}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition sm:text-sm ${
                    dailyRange === days
                      ? "bg-white text-emerald-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {days} hari
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
            {[
              ["Terkirim", dailyTotals.sent, "bg-emerald-50 text-emerald-800"],
              ["Delivered", dailyTotals.delivered, "bg-teal-50 text-teal-800"],
              ["Dibuka", dailyTotals.opened, "bg-sky-50 text-sky-800"],
              ["Diklik", dailyTotals.clicked, "bg-violet-50 text-violet-800"],
              ["Bounce", dailyTotals.bounced, "bg-rose-50 text-rose-800"],
              ["Rejected", dailyTotals.rejected, "bg-orange-50 text-orange-800"],
              ["Gagal", dailyTotals.failed, "bg-red-50 text-red-800"],
            ].map(([label, value, color]) => (
              <div key={String(label)} className={`rounded-2xl p-3 ${color}`}>
                <p className="text-xs font-medium opacity-80">{label}</p>
                <b className="mt-1 block text-xl">{value}</b>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white p-2 sm:p-4">
            <div className="h-80 min-w-[680px]">
              {dailyStatsLoading && !dailyChartData.length ? (
                <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 size={18} className="animate-spin text-emerald-600" />
                  Memuat statistik harian...
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <RechartsBarChart
                    data={dailyChartData}
                    margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} stroke="#94a3b8" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} stroke="#94a3b8" />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 14,
                        border: "1px solid #e2e8f0",
                        boxShadow: "0 12px 30px rgba(15,23,42,.12)",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12, paddingTop: 12 }} />
                    <Bar dataKey="sent" name="Terkirim" fill="#10b981" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="opened" name="Dibuka" fill="#0ea5e9" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="clicked" name="Diklik" fill="#8b5cf6" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="bounced" name="Bounce" fill="#f43f5e" radius={[5, 5, 0, 0]} />
                  </RechartsBarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="flex justify-center sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowDailyTable((visible) => !visible)}
              className="w-full rounded-xl sm:w-auto"
              aria-expanded={showDailyTable}
            >
              {showDailyTable ? <EyeOff size={17} /> : <Eye size={17} />}
              {showDailyTable ? "Sembunyikan detail harian" : "Tampilkan detail harian"}
            </Button>
          </div>

          {showDailyTable && (
            <div className="overflow-x-auto rounded-2xl border border-slate-100">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <Th>Tanggal</Th>
                    <Th>Terkirim</Th>
                    <Th>Delivered</Th>
                    <Th>Open</Th>
                    <Th>Klik</Th>
                    <Th>Bounce</Th>
                    <Th>Rejected</Th>
                    <Th>Gagal</Th>
                  </tr>
                </thead>
                <tbody>
                  {[...dailyStats].reverse().map((row: DailyEmailStat) => (
                    <tr key={row.day} className="border-t border-slate-100 hover:bg-slate-50/70">
                      <Td>
                        {new Intl.DateTimeFormat("id-ID", {
                          weekday: "short",
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        }).format(new Date(`${row.day}T00:00:00+07:00`))}
                      </Td>
                      <Td>{row.sent}</Td>
                      <Td>{row.delivered}</Td>
                      <Td>{row.opened}</Td>
                      <Td>{row.clicked}</Td>
                      <Td>{row.bounced}</Td>
                      <Td>{row.rejected}</Td>
                      <Td>{row.failed}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kampanye Terbaru</CardTitle>
        </CardHeader>
        <CardContent>
          <CampaignTable campaigns={campaigns.slice(0, 5)} />
        </CardContent>
      </Card>
    </>
  );
}

const PAGE_SIZES = [10, 25, 50, 100];

function useListPage<T>(rows: T[], filterKey = "") {
  const [pageSize, setPageSize] = useState(25);
  const [selection, setSelection] = useState({ page: 1, filterKey });
  if (selection.filterKey !== filterKey) setSelection({ page: 1, filterKey });
  const lastPage = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = selection.filterKey === filterKey ? Math.min(selection.page, lastPage) : 1;
  const start = (page - 1) * pageSize;
  return {
    rows: rows.slice(start, start + pageSize),
    page,
    pageSize,
    onPageChange: (nextPage: number) => setSelection({ page: nextPage, filterKey }),
    onPageSizeChange: (size: number) => {
      setPageSize(size);
      setSelection({ page: 1, filterKey });
    },
  };
}

function ListPagination({
  label, total, page, pageSize, onPageChange, onPageSizeChange,
}: {
  label: string;
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
}) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const pages = Array.from(new Set([1, page - 1, page, page + 1, lastPage]))
    .filter((number) => number >= 1 && number <= lastPage)
    .sort((a, b) => a - b);
  const first = total ? (page - 1) * pageSize + 1 : 0;
  const last = Math.min(page * pageSize, total);
  return (
    <nav aria-label={`Halaman ${label}`} className="flex flex-wrap items-center justify-between gap-3 border-t bg-slate-50/60 px-4 py-3">
      <p className="text-xs text-slate-600" aria-live="polite">{first}–{last} dari {total}</p>
      {onPageSizeChange && (
        <select aria-label={`Jumlah ${label} per halaman`} className="rounded-xl border bg-white px-3 py-2 text-sm" value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}>
          {PAGE_SIZES.map((size) => <option key={size} value={size}>{size} per halaman</option>)}
        </select>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" variant="outline" size="sm" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Sebelumnya</Button>
        {pages.map((number, index) => {
          const previousPage = index > 0 ? pages[index - 1] : undefined;
          return (
            <span key={number} className="inline-flex items-center gap-1">
              {previousPage !== undefined && number - previousPage > 1 && <span aria-hidden="true">…</span>}
              <Button type="button" size="sm" variant={number === page ? "default" : "outline"} aria-label={`Halaman ${number}`} aria-current={number === page ? "page" : undefined} onClick={() => onPageChange(number)}>{number}</Button>
            </span>
          );
        })}
        <Button type="button" variant="outline" size="sm" disabled={page === lastPage} onClick={() => onPageChange(page + 1)}>Berikutnya</Button>
      </div>
    </nav>
  );
}

function Contacts({ contacts: allContacts, provider, token, userId, reload, setNotice }: any) {
  const emptyForm = {
    registration_code: "",
    full_name: "",
    email: "",
    mobile: "",
    category: "Umum",
    nis: "",
    no: "",
    level: "",
    kelas: "",
    jurusan: "",
    username: "",
    password: "",
  };
  const [form, setForm] = useState(emptyForm);
  const workspaceOptions = Array.from(
    new Set(["admin@safariman.id", "noreply@ayopintar.com", ...getVerifiedSenders(provider)]),
  );
  const [contactWorkspace, setContactWorkspace] = useState(
    String(provider?.active_sender ?? "admin@safariman.id").toLowerCase(),
  );
  const isAyoPintar = contactWorkspace === "noreply@ayopintar.com";
  const workspaceContacts = allContacts.filter(
    (contact: Contact) =>
      String(contact.workspace_sender ?? "admin@safariman.id").toLowerCase() === contactWorkspace,
  );
  const [importCategory, setImportCategory] = useState("Umum");
  const [bulkText, setBulkText] = useState("");
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [deleteCategory, setDeleteCategory] = useState("");
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [moveCategory, setMoveCategory] = useState("");
  const [contactQuery, setContactQuery] = useState("");
  const [contactCategoryFilter, setContactCategoryFilter] = useState("all");
  const [contactSystemFilter, setContactSystemFilter] = useState("all");
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [contactPage, setContactPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const systemCategoryNames = ["Blacklist", "Email Tidak Valid", "Inbox Penuh", "Unsubscribe"];
  const contactCategories = Array.from(
    new Set(workspaceContacts.map((contact: Contact) => contact.category || "Umum")),
  ).sort() as string[];
  const originalContactCategories = contactCategories.filter(
    (category) => !systemCategoryNames.includes(category),
  );
  const systemContactCategories = systemCategoryNames.filter((category) =>
    workspaceContacts.some((contact: Contact) => (contact.category || "Umum") === category),
  );
  const normalizedQuery = contactQuery.trim().toLowerCase();
  const filteredContacts = workspaceContacts.filter((contact: Contact) => {
    const category = contact.category || "Umum";
    const isSystemContact = systemCategoryNames.includes(category);
    const matchesCategory = contactCategoryFilter === "all" || category === contactCategoryFilter;
    const matchesSystemFilter =
      contactSystemFilter === "all" ||
      (contactSystemFilter === "original" ? !isSystemContact : category === contactSystemFilter);
    const searchable = [
      contact.registration_code,
      contact.full_name,
      contact.first_name,
      contact.last_name,
      contact.email,
      contact.mobile,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return (
      matchesCategory &&
      matchesSystemFilter &&
      (!normalizedQuery || searchable.includes(normalizedQuery))
    );
  });
  const totalContactPages = Math.max(1, Math.ceil(filteredContacts.length / rowsPerPage));
  const safeContactPage = Math.min(contactPage, totalContactPages);
  const visibleContactRows = filteredContacts.slice(
    (safeContactPage - 1) * rowsPerPage,
    safeContactPage * rowsPerPage,
  );
  useEffect(() => {
    setContactPage(1);
  }, [contactWorkspace, contactQuery, contactCategoryFilter, contactSystemFilter, rowsPerPage]);

  const save = async () => {
    if (busy) return;
    const email = form.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setNotice({ success: false, message: "Masukkan alamat email yang valid." });
      return;
    }
    setBusy(true);
    try {
      const saved = await api(
        editingContactId
          ? `/rest/v1/contacts?id=eq.${editingContactId}`
          : "/rest/v1/contacts?on_conflict=workspace_sender,email",
        token,
        {
          method: editingContactId ? "PATCH" : "POST",
          headers: {
            Prefer: editingContactId
              ? "return=representation"
              : "resolution=merge-duplicates,return=representation",
          },
          body: JSON.stringify({
            registration_code: isAyoPintar ? form.nis : form.registration_code,
            full_name: form.full_name,
            first_name: form.full_name,
            email,
            mobile: isAyoPintar ? null : form.mobile,
            category: form.category,
            workspace_sender: contactWorkspace,
            custom_fields: isAyoPintar
              ? {
                  nis: form.nis,
                  no: form.no,
                  level: form.level,
                  kelas: form.kelas,
                  jurusan: form.jurusan,
                  username: form.username,
                  password: form.password,
                }
              : {},
            ...(editingContactId ? {} : { created_by: userId }),
          }),
        },
      );
      if (!Array.isArray(saved) || saved.length !== 1) {
        throw new Error(
          "Kontak belum tersimpan. Periksa izin akses kontak atau muat ulang daftar kontak.",
        );
      }
      const wasEditing = Boolean(editingContactId);
      setEditingContactId(null);
      setForm(emptyForm);
      await reload();
      setNotice({
        success: true,
        message: wasEditing ? "Kontak diperbarui." : "Kontak ditambahkan.",
      });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal."),
      });
    } finally {
      setBusy(false);
    }
  };

  const normalizeHeader = (value: unknown) =>
    String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ");

  const parseCsv = (text: string) => {
    const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
    const separators = [",", ";", "\t"] as const;
    const separator = separators.reduce((best, candidate) =>
      firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best,
    );
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"') {
        if (quoted && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = !quoted;
      } else if (char === separator && !quoted) {
        row.push(cell.trim());
        cell = "";
      } else if ((char === "\n" || char === "\r") && !quoted) {
        if (char === "\r" && text[i + 1] === "\n") i++;
        row.push(cell.trim());
        if (row.some(Boolean)) rows.push(row);
        row = [];
        cell = "";
      } else cell += char;
    }
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
    return rows;
  };

  const readXlsx = async (file: File): Promise<unknown[][]> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer);
    let eocd = bytes.length - 22;
    while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
    if (eocd < 0) throw new Error("File Excel tidak valid.");

    const entries = new Map<string, Uint8Array>();
    const total = view.getUint16(eocd + 10, true);
    let pointer = view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    for (let index = 0; index < total; index++) {
      if (view.getUint32(pointer, true) !== 0x02014b50) break;
      const method = view.getUint16(pointer + 10, true);
      const compressedSize = view.getUint32(pointer + 20, true);
      const nameLength = view.getUint16(pointer + 28, true);
      const extraLength = view.getUint16(pointer + 30, true);
      const commentLength = view.getUint16(pointer + 32, true);
      const localOffset = view.getUint32(pointer + 42, true);
      const name = decoder.decode(bytes.slice(pointer + 46, pointer + 46 + nameLength));
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      let content: Uint8Array;
      if (method === 0) content = compressed;
      else if (method === 8) {
        const stream = new Blob([compressed])
          .stream()
          .pipeThrough(new DecompressionStream("deflate-raw"));
        content = new Uint8Array(await new Response(stream).arrayBuffer());
      } else throw new Error("Format kompresi Excel tidak didukung.");
      entries.set(name, content);
      pointer += 46 + nameLength + extraLength + commentLength;
    }

    const parseXml = (path: string) => {
      const content = entries.get(path);
      if (!content) return null;
      return new DOMParser().parseFromString(decoder.decode(content), "text/xml");
    };
    const sharedXml = parseXml("xl/sharedStrings.xml");
    const shared = sharedXml
      ? Array.from(sharedXml.getElementsByTagName("si")).map((node) => node.textContent ?? "")
      : [];
    const sheetPath = Array.from(entries.keys())
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort()[0];
    if (!sheetPath) throw new Error("Sheet Excel tidak ditemukan.");
    const xml = parseXml(sheetPath);
    if (!xml) throw new Error("Sheet Excel tidak dapat dibaca.");

    return Array.from(xml.getElementsByTagName("row")).map((row) => {
      const values: unknown[] = [];
      Array.from(row.getElementsByTagName("c")).forEach((cell) => {
        const reference = cell.getAttribute("r") ?? "";
        const letters = reference.match(/[A-Z]+/)?.[0] ?? "A";
        let column = 0;
        for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
        column--;
        const type = cell.getAttribute("t");
        const raw =
          cell.getElementsByTagName("v")[0]?.textContent ??
          cell.getElementsByTagName("t")[0]?.textContent ??
          "";
        values[column] = type === "s" ? (shared[Number(raw)] ?? "") : raw;
      });
      return values;
    });
  };

  const importContacts = async (file: File) => {
    setBusy(true);
    try {
      const sheet = file.name.toLowerCase().endsWith(".xlsx")
        ? await readXlsx(file)
        : parseCsv(await file.text());

      const headers = (sheet[0] ?? []).map(normalizeHeader);
      const aliases: Record<string, string> = {
        kode: "registration_code",
        "kode pendaftaran": "registration_code",
        nama: "full_name",
        "daftar nama": "full_name",
        email: "email",
        whatsapp: "mobile",
        "no whatsapp": "mobile",
        wa: "mobile",
      };
      const required = isAyoPintar
        ? ["nis", "no", "nama", "email", "level", "kelas", "jurusan", "username", "password"]
        : ["kode", "daftar nama", "email", "whatsapp"];
      const missing = required.filter((name) => !headers.includes(name));
      if (missing.length) {
        throw new Error(
          `Header Excel belum sesuai. Gunakan: ${isAyoPintar ? "NIS | No | Nama | Email | Level | Kelas | Jurusan | Username | Password" : "Kode | Daftar Nama | Email | WhatsApp"}. Kolom tidak ditemukan: ${missing.join(", ")}.`,
        );
      }

      const rows = sheet
        .slice(1)
        .map((values) => {
          const valueFor = (header: string) => String(values[headers.indexOf(header)] ?? "").trim();
          const contact: Record<string, unknown> = {
            created_by: userId,
            source: file.name.toLowerCase().endsWith(".xlsx") ? "excel" : "csv",
            category: importCategory.trim() || "Umum",
            workspace_sender: contactWorkspace,
          };
          if (isAyoPintar) {
            contact["registration_code"] = valueFor("nis");
            contact["full_name"] = valueFor("nama");
            contact["email"] = valueFor("email").toLowerCase();
            contact["first_name"] = contact["full_name"];
            contact["custom_fields"] = {
              nis: valueFor("nis"),
              no: valueFor("no"),
              level: valueFor("level"),
              kelas: valueFor("kelas"),
              jurusan: valueFor("jurusan"),
              username: valueFor("username"),
              password: valueFor("password"),
            };
          } else {
            headers.forEach((header, index) => {
              const field = aliases[header];
              if (field) contact[field] = String(values[index] ?? "").trim();
            });
            contact["first_name"] = contact["full_name"];
          }
          return contact;
        })
        .filter((contact) => contact["email"]);

      if (!rows.length) throw new Error("Tidak ada baris kontak dengan email yang valid.");
      const uniqueRows = Array.from(
        new Map(
          rows.map((row) => [
            String(row["email"]).trim().toLowerCase(),
            { ...row, email: String(row["email"]).trim().toLowerCase() },
          ]),
        ).values(),
      );
      for (let i = 0; i < uniqueRows.length; i += 250) {
        await api("/rest/v1/contacts?on_conflict=workspace_sender,email", token, {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify(uniqueRows.slice(i, i + 250)),
        });
      }
      await reload();
      setNotice({
        success: true,
        message: `${uniqueRows.length} kontak dari ${file.name} berhasil diproses.`,
      });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Import gagal."),
      });
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    const csv = isAyoPintar
      ? "\uFEFFNIS,No,Nama,Email,Level,Kelas,Jurusan,Username,Password\n12345,1,Nama Peserta,nama@email.com,SMA,12,IPA,user.cbt,password123\n"
      : "\uFEFFKode,Daftar Nama,Email,WhatsApp\nHXP-001,Nama Lengkap,nama@email.com,081234567890\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = isAyoPintar
      ? "template-kontak-ayo-pintar.csv"
      : "template-kontak-safar-iman.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const saveBulkContacts = async () => {
    setBusy(true);
    try {
      const parsed = parseCsv(bulkText);
      const firstIsHeader = isAyoPintar
        ? ["nis", "email"].includes(normalizeHeader(parsed[0]?.[0]))
        : normalizeHeader(parsed[0]?.[0]) === "kode" && normalizeHeader(parsed[0]?.[2]) === "email";
      const dataRows = firstIsHeader ? parsed.slice(1) : parsed;
      const invalidLines: number[] = [];
      const seen = new Set<string>();
      const rows = dataRows
        .map((values, index) => {
          const lineNumber = index + (firstIsHeader ? 2 : 1);
          if (isAyoPintar) {
            const cells = values.map((value) => String(value ?? "").trim());
            const startsWithEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
              cells[0]?.toLowerCase() ?? "",
            );
            let nis = "";
            let no = "";
            let fullName = "";
            let email = "";
            let mobile = "";
            let level = "";
            let kelas = "";
            let jurusan = "";
            let username = "";
            let password = "";

            if (startsWithEmail && cells.length >= 8) {
              email = cells[0] ?? "";
              mobile = cells[1] ?? "";
              fullName = cells[2] ?? "";
              jurusan = cells[3] ?? "";
              level = cells[4] ?? "";
              kelas = cells[5] ?? "";
              username = cells[6] ?? "";
              password = cells[7] ?? "";
              email = email.toLowerCase();
              nis = username;
            } else {
              nis = cells[0] ?? "";
              no = cells[1] ?? "";
              fullName = cells[2] ?? "";
              email = cells[3] ?? "";
              level = cells[4] ?? "";
              kelas = cells[5] ?? "";
              jurusan = cells[6] ?? "";
              username = cells[7] ?? "";
              password = cells[8] ?? "";
              email = email.toLowerCase();
            }

            if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !username || !password) {
              invalidLines.push(lineNumber);
              return null;
            }
            if (seen.has(email)) return null;
            seen.add(email);
            return {
              registration_code: nis || username,
              full_name: fullName,
              first_name: fullName,
              email,
              mobile: mobile || null,
              category: importCategory.trim() || "Umum",
              workspace_sender: contactWorkspace,
              custom_fields: {
                nis,
                no,
                level,
                kelas,
                jurusan,
                username,
                password,
                whatsapp: mobile,
              },
              source: "bulk",
              created_by: userId,
            };
          }
          const registrationCode = String(values[0] ?? "").trim();
          const mobile = String(values.at(-1) ?? "").trim();
          const email = String(values.at(-2) ?? "")
            .trim()
            .toLowerCase();
          const fullName = values.slice(1, -2).join(", ").trim();
          if (
            values.length < 4 ||
            !registrationCode ||
            !fullName ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            !mobile
          ) {
            invalidLines.push(lineNumber);
            return null;
          }
          if (seen.has(email)) return null;
          seen.add(email);
          return {
            registration_code: registrationCode,
            full_name: fullName,
            first_name: fullName,
            email,
            mobile,
            category: importCategory.trim() || "Umum",
            workspace_sender: contactWorkspace,
            source: "bulk",
            created_by: userId,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (!rows.length)
        throw new Error(
          invalidLines.length
            ? `Tidak ada data valid. Periksa baris ${invalidLines.slice(0, 10).join(", ")}.`
            : "Belum ada kontak valid untuk disimpan.",
        );

      const uniqueRows = Array.from(
        new Map(rows.map((row) => [String(row.email).trim().toLowerCase(), row])).values(),
      );
      const batchSize = 200;
      for (let i = 0; i < uniqueRows.length; i += batchSize)
        await api("/rest/v1/contacts?on_conflict=workspace_sender,email", token, {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify(uniqueRows.slice(i, i + batchSize)),
        });
      setBulkText("");
      await reload();
      setNotice({
        success: true,
        message: invalidLines.length
          ? `${uniqueRows.length} kontak disimpan. ${invalidLines.length} baris dilewati: ${invalidLines.slice(0, 10).join(", ")}${invalidLines.length > 10 ? " dan lainnya" : ""}.`
          : `${uniqueRows.length} kontak berhasil dimasukkan ke kategori “${importCategory.trim() || "Umum"}”.`,
      });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Input massal gagal."),
      });
    } finally {
      setBusy(false);
    }
  };

  const deleteContacts = async (ids: string[]) => {
    if (
      !ids.length ||
      !window.confirm(
        `Hapus ${ids.length} kontak yang dipilih? Tindakan ini tidak dapat dibatalkan.`,
      )
    )
      return;
    setBusy(true);
    try {
      for (let i = 0; i < ids.length; i += 100)
        await api(`/rest/v1/contacts?id=in.(${ids.slice(i, i + 100).join(",")})`, token, {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        });
      setSelectedContactIds([]);
      await reload();
      setNotice({ success: true, message: `${ids.length} kontak berhasil dihapus.` });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Kontak gagal dihapus."),
      });
    } finally {
      setBusy(false);
    }
  };

  const deleteWholeCategory = async () => {
    if (!deleteCategory) return;
    const count = workspaceContacts.filter(
      (contact: Contact) => (contact.category || "Umum") === deleteCategory,
    ).length;
    if (
      !window.confirm(
        `Hapus kategori “${deleteCategory}” beserta ${count} kontak di dalamnya? Tindakan ini tidak dapat dibatalkan.`,
      )
    )
      return;
    setBusy(true);
    try {
      const removedCategory = deleteCategory;
      await api(
        `/rest/v1/contacts?category=eq.${encodeURIComponent(removedCategory)}&workspace_sender=eq.${encodeURIComponent(contactWorkspace)}`,
        token,
        { method: "DELETE", headers: { Prefer: "return=minimal" } },
      );
      setDeleteCategory("");
      setSelectedContactIds([]);
      await reload();
      setNotice({
        success: true,
        message: `Kategori “${removedCategory}” dan seluruh kontaknya berhasil dihapus.`,
      });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Kategori gagal dihapus."),
      });
    } finally {
      setBusy(false);
    }
  };

  const editContact = (contact: Contact) => {
    setEditingContactId(contact.id);
    setForm({
      registration_code: contact.registration_code ?? "",
      full_name:
        contact.full_name ?? [contact.first_name, contact.last_name].filter(Boolean).join(" "),
      email: contact.email,
      mobile: contact.mobile ?? "",
      category: contact.category ?? "Umum",
      nis: contact.custom_fields?.["nis"] ?? contact.registration_code ?? "",
      no: contact.custom_fields?.["no"] ?? "",
      level: contact.custom_fields?.["level"] ?? "",
      kelas: contact.custom_fields?.["kelas"] ?? "",
      jurusan: contact.custom_fields?.["jurusan"] ?? "",
      username: contact.custom_fields?.["username"] ?? "",
      password: contact.custom_fields?.["password"] ?? "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const copyContact = async (contact: Contact) => {
    const fields =
      String(contact.workspace_sender ?? "admin@safariman.id").toLowerCase() ===
      "noreply@ayopintar.com"
        ? [
            ["NIS", contact.custom_fields?.["nis"] ?? contact.registration_code],
            ["No", contact.custom_fields?.["no"]],
            ["Nama", contact.full_name ?? contact.first_name],
            ["Email", contact.email],
            ["Level", contact.custom_fields?.["level"]],
            ["Kelas", contact.custom_fields?.["kelas"]],
            ["Jurusan", contact.custom_fields?.["jurusan"]],
            ["Username CBT", contact.custom_fields?.["username"]],
            ["Password CBT", contact.custom_fields?.["password"]],
            ["Kategori", contact.category ?? "Umum"],
          ]
        : [
            ["Kode Pendaftaran", contact.registration_code],
            ["Nama", contact.full_name ?? contact.first_name],
            ["Email", contact.email],
            ["WhatsApp", contact.mobile],
            ["Kategori", contact.category ?? "Umum"],
          ];
    const copiedText = fields
      .map(([label, value]) => `${label}: ${String(value ?? "—")}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(copiedText);
      setNotice({
        success: true,
        message: `Data ${contact.full_name ?? contact.first_name ?? contact.email} berhasil disalin.`,
      });
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = copiedText;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      textArea.remove();
      setNotice({ success: true, message: "Data kontak berhasil disalin." });
    }
  };

  const moveSelectedContacts = async () => {
    if (!selectedContactIds.length || !moveCategory.trim()) return;
    setBusy(true);
    try {
      for (let i = 0; i < selectedContactIds.length; i += 100)
        await api(
          `/rest/v1/contacts?id=in.(${selectedContactIds.slice(i, i + 100).join(",")})`,
          token,
          {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({ category: moveCategory.trim() }),
          },
        );
      const count = selectedContactIds.length;
      setSelectedContactIds([]);
      setMoveCategory("");
      await reload();
      setNotice({ success: true, message: `${count} kontak berhasil dipindahkan kategori.` });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal memindahkan kontak."),
      });
    } finally {
      setBusy(false);
    }
  };

  const toggleSuppression = async (contact: Contact) => {
    setBusy(true);
    try {
      const isBlocked = (contact.status ?? "active") !== "active";
      if (isBlocked) {
        await api(`/rest/v1/suppressions?email=eq.${encodeURIComponent(contact.email)}`, token, {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        });
        await api(`/rest/v1/contacts?id=eq.${contact.id}`, token, {
          method: "PATCH",
          body: JSON.stringify({ status: "active", unsubscribed_at: null }),
        });
      } else {
        await api("/rest/v1/suppressions?on_conflict=email", token, {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({
            email: contact.email,
            contact_id: contact.id,
            reason: "manual",
            source: "dashboard",
            created_by: userId,
          }),
        });
        await api(`/rest/v1/contacts?id=eq.${contact.id}`, token, {
          method: "PATCH",
          body: JSON.stringify({
            status: "suppressed",
            unsubscribed_at: new Date().toISOString(),
          }),
        });
      }
      await reload();
      setNotice({
        success: true,
        message: isBlocked ? "Kontak diaktifkan kembali." : "Kontak dimasukkan ke blacklist.",
      });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Status kontak gagal diubah."),
      });
    } finally {
      setBusy(false);
    }
  };

  const exportContacts = () => {
    const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Kode", "Daftar Nama", "Email", "WhatsApp", "Kategori", "Status"],
      ...filteredContacts.map((contact: Contact) => [
        contact.registration_code,
        contact.full_name ?? contact.first_name,
        contact.email,
        contact.mobile,
        contact.category ?? "Umum",
        contact.status ?? "active",
      ]),
    ];
    const csv = "\uFEFF" + rows.map((row) => row.map(escape).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `kontak-${contactCategoryFilter === "all" ? "semua" : contactCategoryFilter}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeading
        title="Kontak"
        description="Kelola penerima, kategori, dan data personalisasi."
        icon={<Users />}
      />
      <Card className="border-emerald-200 bg-emerald-50/40">
        <CardContent className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-end sm:p-5">
          <Field label="Workspace kontak aktif">
            <select
              className="h-11 w-full rounded-xl border border-emerald-200 bg-white px-3.5 text-sm shadow-sm"
              value={contactWorkspace}
              onChange={(event) => {
                setContactWorkspace(event.target.value);
                setForm(emptyForm);
                setSelectedContactIds([]);
                setContactCategoryFilter("all");
              }}
            >
              {workspaceOptions.map((email) => (
                <option key={email} value={email}>
                  {getSenderDefaultName(email)} — {email}
                </option>
              ))}
            </select>
          </Field>
          <div className="rounded-xl bg-white px-4 py-3 text-sm text-emerald-800 shadow-sm">
            <b>{workspaceContacts.length}</b> kontak di workspace{" "}
            {getSenderDefaultName(contactWorkspace)}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-6">
          {isAyoPintar ? (
            <>
              <Input
                placeholder="NIS"
                value={form.nis}
                onChange={(e) => setForm({ ...form, nis: e.target.value })}
              />
              <Input
                placeholder="No"
                value={form.no}
                onChange={(e) => setForm({ ...form, no: e.target.value })}
              />
            </>
          ) : (
            <Input
              placeholder="Kode Pendaftaran"
              value={form.registration_code}
              onChange={(e) => setForm({ ...form, registration_code: e.target.value })}
            />
          )}
          <Input
            placeholder="Daftar Nama"
            value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          />
          <Input
            type="email"
            placeholder="Email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          {isAyoPintar ? (
            <>
              <Input
                placeholder="Level"
                value={form.level}
                onChange={(e) => setForm({ ...form, level: e.target.value })}
              />
              <Input
                placeholder="Kelas"
                value={form.kelas}
                onChange={(e) => setForm({ ...form, kelas: e.target.value })}
              />
              <Input
                placeholder="Jurusan"
                value={form.jurusan}
                onChange={(e) => setForm({ ...form, jurusan: e.target.value })}
              />
              <Input
                placeholder="Username CBT"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
              <Input
                placeholder="Password CBT"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </>
          ) : (
            <Input
              placeholder="WhatsApp"
              value={form.mobile}
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            />
          )}
          <Input
            placeholder="Kategori"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          />
          <Button onClick={save} disabled={busy || !form.email}>
            {editingContactId ? <Pencil /> : <Users />}
            {editingContactId ? "Simpan" : "Tambah"}
          </Button>
          {editingContactId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEditingContactId(null);
                setForm(emptyForm);
              }}
            >
              Batal Edit
            </Button>
          )}
          <Input
            placeholder="Kategori import dan input massal"
            value={importCategory}
            onChange={(e) => setImportCategory(e.target.value)}
          />
          <label className="flex cursor-pointer sm:col-span-2 xl:col-span-4 items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-sm text-slate-600 hover:bg-slate-50">
            <Upload size={18} /> Import Excel/CSV:{" "}
            {isAyoPintar
              ? "NIS | No | Nama | Email | Level | Kelas | Jurusan | Username | Password"
              : "Kode | Daftar Nama | Email | WhatsApp"}
            <input
              hidden
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(e) => e.target.files?.[0] && importContacts(e.target.files[0])}
            />
          </label>
          <Button type="button" variant="outline" onClick={downloadTemplate}>
            <FileSpreadsheet size={18} /> Unduh Contoh
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Input Kontak Massal</CardTitle>
          <p className="text-sm text-slate-500">
            Tempel beberapa kontak. Gunakan satu baris untuk satu kontak tanpa header.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-3 text-xs text-emerald-800">
            Format:{" "}
            <code>
              {isAyoPintar
                ? "NIS,No,Nama,Email,Level,Kelas,Jurusan,Username,Password"
                : "Kode,Nama,Email,WhatsApp"}
            </code>
            <br />
            Contoh:{" "}
            <code>
              {isAyoPintar
                ? "Juga didukung: Email,WhatsApp,Nama,Jurusan,Level,Kelas,Username,Password"
                : "HXP-EFE8A860,tria Nurul kamilah,tnurulkamilah@gmail.com,085800685672"}
            </code>
          </div>
          <Textarea
            rows={8}
            className="font-mono text-sm"
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={
              isAyoPintar
                ? "nama@email.com,081234567890,Nama Peserta,Ekonomi,Pelajar,Beasiswa,user.cbt,password123"
                : "HXP-EFE8A860,tria Nurul kamilah,tnurulkamilah@gmail.com,085800685672\nHXP-ABC123,Nama Kedua,emailkedua@gmail.com,081234567890"
            }
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Masukkan ke kategori">
              <Input
                value={importCategory}
                onChange={(e) => setImportCategory(e.target.value)}
                placeholder="Contoh: Peserta Essay"
              />
            </Field>
            <Button
              type="button"
              onClick={saveBulkContacts}
              disabled={busy || !bulkText.trim() || !importCategory.trim()}
              className="sm:mb-0.5"
            >
              {busy ? <Loader2 className="animate-spin" /> : <Users />}
              Simpan Kontak Massal
            </Button>
          </div>
        </CardContent>
      </Card>{" "}
      <Card>
        <CardHeader>
          <CardTitle>Kelola dan Hapus Kontak</CardTitle>
          <p className="text-sm text-slate-500">
            Pilih kontak dari tabel untuk menghapus beberapa data sekaligus, atau hapus seluruh
            kontak berdasarkan kategori.
          </p>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <select
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm shadow-sm"
            value={deleteCategory}
            onChange={(e) => setDeleteCategory(e.target.value)}
          >
            <option value="">Pilih kategori yang akan dihapus</option>
            {originalContactCategories.map((category) => (
              <option key={category} value={category}>
                {category} (
                {
                  workspaceContacts.filter(
                    (contact: Contact) => (contact.category || "Umum") === category,
                  ).length
                }{" "}
                kontak)
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !deleteCategory}
            onClick={deleteWholeCategory}
          >
            <Trash2 /> Hapus Kategori & Kontak
          </Button>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-amber-950">Filter Otomatis Sistem</p>
                <p className="mt-1 text-sm text-amber-800">
                  Dipisahkan dari kategori asli dan tidak dapat dihapus melalui menu kategori.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {systemContactCategories.length ? (
                  systemContactCategories.map((category) => (
                    <button
                      key={category}
                      type="button"
                      className="rounded-full border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-amber-900 transition hover:bg-amber-100"
                      onClick={() => {
                        setContactCategoryFilter("all");
                        setContactSystemFilter(category);
                      }}
                    >
                      {category} (
                      {
                        workspaceContacts.filter(
                          (contact: Contact) => (contact.category || "Umum") === category,
                        ).length
                      }
                      )
                    </button>
                  ))
                ) : (
                  <span className="text-sm text-amber-700">
                    Belum ada kontak yang difilter sistem.
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button
              type="button"
              variant="outline"
              disabled={!workspaceContacts.length}
              onClick={() =>
                setSelectedContactIds(
                  selectedContactIds.length === workspaceContacts.length
                    ? []
                    : workspaceContacts.map((contact: Contact) => contact.id),
                )
              }
            >
              {selectedContactIds.length === workspaceContacts.length && workspaceContacts.length
                ? "Batalkan Semua"
                : "Pilih Semua Kontak"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || !selectedContactIds.length}
              onClick={() => deleteContacts(selectedContactIds)}
            >
              <Trash2 /> Hapus Terpilih ({selectedContactIds.length})
            </Button>
            <Input
              className="max-w-xs"
              value={moveCategory}
              onChange={(e) => setMoveCategory(e.target.value)}
              placeholder="Kategori tujuan"
            />
            <Button
              type="button"
              variant="outline"
              disabled={busy || !selectedContactIds.length || !moveCategory.trim()}
              onClick={moveSelectedContacts}
            >
              Pindahkan Kategori
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="gap-4">
          <div>
            <CardTitle>Daftar Kontak</CardTitle>
            <p className="mt-1 text-sm text-slate-500">
              {filteredContacts.length} dari {workspaceContacts.length} kontak cocok dengan filter.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(240px,1fr)_190px_190px_130px_auto]">
            <label className="relative">
              <Search
                size={17}
                className="pointer-events-none absolute left-3.5 top-3 text-slate-400"
              />
              <Input
                className="pl-10"
                value={contactQuery}
                onChange={(e) => setContactQuery(e.target.value)}
                placeholder="Cari kode, nama, email, atau WhatsApp"
              />
            </label>
            <select
              aria-label="Filter kategori asli"
              className="h-11 rounded-xl border border-slate-200 bg-white px-3.5 text-sm shadow-sm"
              value={contactCategoryFilter}
              onChange={(e) => {
                setContactCategoryFilter(e.target.value);
                if (e.target.value !== "all") setContactSystemFilter("all");
              }}
            >
              <option value="all">Semua kategori asli</option>
              {originalContactCategories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter otomatis sistem"
              className="h-11 rounded-xl border border-amber-200 bg-amber-50 px-3.5 text-sm text-amber-950 shadow-sm"
              value={contactSystemFilter}
              onChange={(e) => {
                setContactSystemFilter(e.target.value);
                if (e.target.value !== "all") setContactCategoryFilter("all");
              }}
            >
              <option value="all">Semua filter sistem</option>
              <option value="original">Hanya kategori asli</option>
              {systemContactCategories.map((category) => (
                <option key={category} value={category}>
                  {category} (
                  {
                    workspaceContacts.filter(
                      (contact: Contact) => (contact.category || "Umum") === category,
                    ).length
                  }
                  )
                </option>
              ))}
            </select>
            <select
              className="h-11 rounded-xl border border-slate-200 bg-white px-3.5 text-sm shadow-sm"
              aria-label="Jumlah kontak per halaman"
              value={rowsPerPage}
              onChange={(e) => setRowsPerPage(Number(e.target.value))}
            >
              {PAGE_SIZES.map((amount) => (
                <option key={amount} value={amount}>
                  {amount} baris
                </option>
              ))}
            </select>
            <Button type="button" variant="outline" onClick={exportContacts}>
              <FileSpreadsheet /> Export
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-[860px] w-full text-sm">
              <thead>
                <tr className="border-y bg-slate-50/80 text-left">
                  <Th>
                    <input
                      type="checkbox"
                      aria-label="Pilih kontak pada halaman ini"
                      checked={
                        visibleContactRows.length > 0 &&
                        visibleContactRows.every((contact: Contact) =>
                          selectedContactIds.includes(contact.id),
                        )
                      }
                      onChange={(e) => {
                        const pageIds = visibleContactRows.map((contact: Contact) => contact.id);
                        setSelectedContactIds(
                          e.target.checked
                            ? Array.from(new Set([...selectedContactIds, ...pageIds]))
                            : selectedContactIds.filter((id) => !pageIds.includes(id)),
                        );
                      }}
                    />
                  </Th>
                  <Th>{isAyoPintar ? "NIS" : "Kode"}</Th>
                  <Th>Daftar Nama</Th>
                  <Th>Email</Th>
                  <Th>{isAyoPintar ? "Data CBT" : "WhatsApp"}</Th>
                  <Th>Kategori</Th>
                  <Th>Aksi</Th>
                </tr>
              </thead>
              <tbody>
                {visibleContactRows.length ? (
                  visibleContactRows.map((c: Contact) => (
                    <tr
                      key={c.id}
                      className={`border-b transition-colors ${selectedContactIds.includes(c.id) ? "bg-emerald-50/70" : "hover:bg-slate-50"}`}
                    >
                      <Td>
                        <input
                          type="checkbox"
                          aria-label={`Pilih ${c.email}`}
                          checked={selectedContactIds.includes(c.id)}
                          onChange={(e) =>
                            setSelectedContactIds(
                              e.target.checked
                                ? [...selectedContactIds, c.id]
                                : selectedContactIds.filter((id) => id !== c.id),
                            )
                          }
                        />
                      </Td>
                      <Td>{c.registration_code || "—"}</Td>
                      <Td>
                        {c.full_name ||
                          [c.first_name, c.last_name].filter(Boolean).join(" ") ||
                          "—"}
                      </Td>
                      <Td>{c.email}</Td>
                      <Td>
                        {isAyoPintar ? (
                          <div className="space-y-1 text-xs">
                            <div>
                              {c.custom_fields?.["level"] || "—"} · Kelas{" "}
                              {c.custom_fields?.["kelas"] || "—"} ·{" "}
                              {c.custom_fields?.["jurusan"] || "—"}
                            </div>
                            <div className="font-medium">
                              {c.custom_fields?.["username"] || "—"} /{" "}
                              {c.custom_fields?.["password"] || "—"}
                            </div>
                          </div>
                        ) : (
                          c.mobile || "—"
                        )}
                      </Td>
                      <Td>
                        <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">
                          {c.category || "Umum"}
                        </span>
                      </Td>
                      <Td>
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => copyContact(c)}
                          >
                            <Copy /> Salin
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => editContact(c)}
                          >
                            <Pencil /> Edit
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => toggleSuppression(c)}
                          >
                            {(c.status ?? "active") === "active" ? "Blacklist" : "Aktifkan"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => deleteContacts([c.id])}
                          >
                            <Trash2 /> Hapus
                          </Button>
                        </div>
                      </Td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      Kontak tidak ditemukan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="divide-y md:hidden">
            {visibleContactRows.length ? (
              visibleContactRows.map((c: Contact) => (
                <article
                  key={c.id}
                  className={`space-y-3 p-4 transition-colors ${selectedContactIds.includes(c.id) ? "bg-emerald-50/70" : ""}`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1 size-4"
                      aria-label={`Pilih ${c.email}`}
                      checked={selectedContactIds.includes(c.id)}
                      onChange={(e) =>
                        setSelectedContactIds(
                          e.target.checked
                            ? [...selectedContactIds, c.id]
                            : selectedContactIds.filter((id) => id !== c.id),
                        )
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-slate-900">
                          {c.full_name || c.first_name || "Tanpa nama"}
                        </h3>
                        <span className="rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">
                          {c.category || "Umum"}
                        </span>
                      </div>
                      <p className="mt-1 break-all text-sm text-slate-600">{c.email}</p>
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-50 p-3 text-xs">
                    <div>
                      <dt className="text-slate-400">{isAyoPintar ? "NIS" : "Kode"}</dt>
                      <dd className="mt-1 font-medium text-slate-700">
                        {c.registration_code || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">
                        {isAyoPintar ? "Username CBT" : "WhatsApp"}
                      </dt>
                      <dd className="mt-1 font-medium text-slate-700">
                        {isAyoPintar ? c.custom_fields?.["username"] || "—" : c.mobile || "—"}
                      </dd>
                    </div>
                  </dl>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => copyContact(c)}
                    >
                      <Copy /> Salin
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => editContact(c)}
                    >
                      <Pencil /> Edit
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => toggleSuppression(c)}
                    >
                      {(c.status ?? "active") === "active" ? "Blokir" : "Aktif"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => deleteContacts([c.id])}
                    >
                      <Trash2 /> Hapus
                    </Button>
                  </div>
                </article>
              ))
            ) : (
              <p className="px-4 py-10 text-center text-sm text-slate-500">
                Kontak tidak ditemukan.
              </p>
            )}
          </div>

          <ListPagination
            label="Kontak"
            total={filteredContacts.length}
            page={safeContactPage}
            pageSize={rowsPerPage}
            onPageChange={setContactPage}
          />
        </CardContent>
      </Card>
    </>
  );
}

function Templates({ templates, contacts, token, userId, reload, setNotice }: any) {
  const [f, setF] = useState({
    name: "",
    subject: "",
    html_content: "<h2>Halo {{nama}}</h2><p>Tulis isi email.</p>",
    category: "Umum",
  });
  const [preview, setPreview] = useState(true);
  const [savedPreview, setSavedPreview] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateCategory, setTemplateCategory] = useState("all");
  const [versions, setVersions] = useState<Record<string, any[]>>({});
  const templateCategories = Array.from(
    new Set(templates.map((template: Template) => template.category || "Umum")),
  ).sort() as string[];
  const filteredTemplates = templates.filter((template: Template) => {
    const matchesCategory =
      templateCategory === "all" || (template.category || "Umum") === templateCategory;
    const query = templateSearch.trim().toLowerCase();
    return (
      matchesCategory &&
      (!query || `${template.name} ${template.subject}`.toLowerCase().includes(query))
    );
  });
  const canonicalKeywords = [
    { key: "kode", label: "Kode Pendaftaran" },
    { key: "nama", label: "Nama Lengkap" },
    { key: "email", label: "Email" },
    { key: "whatsapp", label: "WhatsApp" },
    { key: "kategori", label: "Kategori" },
  ];
  const legacyAliases = new Set([
    "kode_pendaftaran",
    "registration_code",
    "daftar_nama",
    "full_name",
    "first_name",
    "last_name",
    "mobile",
    "category",
  ]);
  const customKeywords = Array.from(
    new Set<string>(
      contacts.flatMap((contact: Contact) => Object.keys(contact.custom_fields ?? {})),
    ),
  ).filter((keyword) => !legacyAliases.has(keyword));
  const keywords = [
    ...canonicalKeywords,
    ...customKeywords.map((key) => ({ key, label: "Field tambahan" })),
  ];
  const sample = contacts[0] as Contact | undefined;
  const sampleVariables: Record<string, string> = {
    kode: sample?.registration_code || "HXP-001",
    nama:
      sample?.full_name ||
      [sample?.first_name, sample?.last_name].filter(Boolean).join(" ") ||
      "Nama Penerima",
    email: sample?.email || "penerima@email.com",
    whatsapp: sample?.mobile || "081234567890",
    kategori: sample?.category || "Umum",
    ...(sample?.custom_fields ?? {}),
  };
  const renderPreview = (value: string) =>
    value.replace(/{{\s*([^{}]+)\s*}}/g, (_, key) => sampleVariables[key] ?? `{{${key}}}`);

  const insertKeyword = (keyword: string, target: "subject" | "html_content") => {
    const value = `{{${keyword}}}`;
    setF((current) => ({
      ...current,
      [target]: `${current[target]}${current[target] ? " " : ""}${value}`,
    }));
  };
  const resetEditor = () => {
    setEditingId(null);
    setF({
      name: "",
      subject: "",
      html_content: "<h2>Halo {{nama}}</h2><p>Tulis isi email.</p>",
      category: "Umum",
    });
  };
  const editTemplate = (template: Template) => {
    setEditingId(template.id);
    setF({
      name: template.name,
      subject: template.subject,
      html_content: template.html_content,
      category: template.category || "Umum",
    });
    setPreview(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const save = async () => {
    setSaving(true);
    try {
      if (editingId) {
        const current = templates.find((template: Template) => template.id === editingId);
        if (current) {
          const existing = await api(
            `/rest/v1/template_versions?template_id=eq.${editingId}&select=id`,
            token,
          );
          await api("/rest/v1/template_versions", token, {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              template_id: editingId,
              name: current.name,
              subject: current.subject,
              html_content: current.html_content,
              version_number: existing.length + 1,
              created_by: userId,
            }),
          });
        }
      }
      await api(editingId ? `/rest/v1/templates?id=eq.${editingId}` : "/rest/v1/templates", token, {
        method: editingId ? "PATCH" : "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(editingId ? f : { ...f, created_by: userId }),
      });
      const wasEditing = Boolean(editingId);
      await reload();
      resetEditor();
      setNotice({
        success: true,
        message: wasEditing
          ? "Perubahan template berhasil disimpan."
          : "Template baru berhasil disimpan.",
      });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal menyimpan template."),
      });
    } finally {
      setSaving(false);
    }
  };
  const duplicateTemplate = async (template: Template) => {
    setSaving(true);
    try {
      await api("/rest/v1/templates", token, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          name: `${template.name} (Salinan)`,
          subject: template.subject,
          html_content: template.html_content,
          category: template.category || "Umum",
          created_by: userId,
        }),
      });
      await reload();
      setNotice({ success: true, message: "Template berhasil diduplikat." });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal menduplikat template."),
      });
    } finally {
      setSaving(false);
    }
  };

  const deleteTemplate = async (template: Template) => {
    if (!window.confirm(`Hapus template “${template.name}”?`)) return;
    try {
      await api(`/rest/v1/templates?id=eq.${template.id}`, token, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
      await reload();
      setNotice({ success: true, message: "Template berhasil dihapus." });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal menghapus template."),
      });
    }
  };

  const toggleVersions = async (templateId: string) => {
    if (versions[templateId]) {
      setVersions((current) => {
        const next = { ...current };
        delete next[templateId];
        return next;
      });
      return;
    }
    try {
      const rows = await api(
        `/rest/v1/template_versions?template_id=eq.${templateId}&select=*&order=version_number.desc`,
        token,
      );
      setVersions((current) => ({ ...current, [templateId]: rows }));
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Riwayat versi gagal dimuat."),
      });
    }
  };

  return (
    <>
      <PageHeading
        title="Template Email"
        description="Buat desain HTML dan lihat hasil personalisasi secara langsung."
        icon={<LayoutTemplate />}
      />
      <Card>
        <CardHeader className="border-b border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{editingId ? "Edit Template" : "Buat Template Baru"}</CardTitle>
              <p className="mt-1 text-sm text-slate-500">
                {editingId
                  ? "Ubah isi template lalu simpan perubahan."
                  : "Susun template yang dapat digunakan pada kampanye."}
              </p>
            </div>
            {editingId && (
              <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
                Mode edit
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-5">
          <Field label="Nama template">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Kategori template">
              <Input
                value={f.category}
                onChange={(e) => setF({ ...f, category: e.target.value })}
                placeholder="Contoh: Reminder"
              />
            </Field>
          </div>
          <Field label="Subjek">
            <Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
          </Field>
          <div className="space-y-2">
            <Label>Keyword data kontak</Label>
            <div className="flex flex-wrap gap-2">
              {keywords.map(({ key: keyword, label }) => (
                <div
                  key={keyword}
                  className="flex overflow-hidden rounded-lg border bg-white text-xs"
                >
                  <span className="px-2 py-1.5">
                    <b className="block font-medium text-slate-700">{label}</b>
                    <code className="text-[11px] text-emerald-700">{`{{${keyword}}}`}</code>
                  </span>
                  <button
                    type="button"
                    className="border-l px-2 hover:bg-slate-50"
                    onClick={() => insertKeyword(keyword, "subject")}
                  >
                    + Subjek
                  </button>
                  <button
                    type="button"
                    className="border-l px-2 hover:bg-slate-50"
                    onClick={() => insertKeyword(keyword, "html_content")}
                  >
                    + Isi
                  </button>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              Pilihan utama mengikuti field kontak. Keyword lama tetap didukung di template yang
              sudah tersimpan.
            </p>
          </div>
          <Field label="HTML">
            <Textarea
              rows={10}
              className="font-mono"
              value={f.html_content}
              onChange={(e) => setF({ ...f, html_content: e.target.value })}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} disabled={saving || !f.name || !f.subject || !f.html_content}>
              {saving ? (
                <Loader2 className="animate-spin" />
              ) : editingId ? (
                <Pencil />
              ) : (
                <LayoutTemplate />
              )}
              {editingId ? "Simpan Perubahan" : "Simpan Template"}
            </Button>
            {editingId && (
              <Button type="button" variant="outline" onClick={resetEditor}>
                Batal Edit
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setPreview(!preview)}>
              {preview ? "Sembunyikan Preview" : "Tampilkan Preview"}
            </Button>
          </div>
          {preview && (
            <div className="overflow-hidden rounded-xl border bg-slate-100">
              <div className="border-b bg-white px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Preview Email
                </p>
                <p className="mt-1 font-semibold">{renderPreview(f.subject) || "Tanpa subjek"}</p>
              </div>
              <iframe
                title="Preview template"
                sandbox=""
                srcDoc={renderPreview(f.html_content)}
                className="h-96 w-full bg-white"
              />
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2">
          <Input
            value={templateSearch}
            onChange={(e) => setTemplateSearch(e.target.value)}
            placeholder="Cari nama atau subjek template"
          />
          <select
            className="h-11 rounded-xl border border-slate-200 bg-white px-3.5 text-sm"
            value={templateCategory}
            onChange={(e) => setTemplateCategory(e.target.value)}
          >
            <option value="all">Semua kategori template</option>
            {templateCategories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {filteredTemplates.map((t: Template) => (
          <Card key={t.id}>
            <CardHeader>
              <CardTitle className="text-base">{t.name}</CardTitle>
              <p className="truncate text-sm text-slate-500">{t.subject}</p>
              <span className="w-fit rounded-full bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600">
                {t.category || "Umum"}
              </span>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => editTemplate(t)}>
                  <Pencil /> Edit Template
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => duplicateTemplate(t)}
                >
                  Duplikat
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => toggleVersions(t.id)}
                >
                  {versions[t.id] ? "Tutup Versi" : "Riwayat Versi"}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => deleteTemplate(t)}>
                  <Trash2 /> Hapus
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSavedPreview(savedPreview === t.id ? null : t.id)}
                >
                  {savedPreview === t.id ? "Tutup Preview" : "Lihat Preview"}
                </Button>
              </div>
              {versions[t.id] && (
                <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                  {(versions[t.id] ?? []).length
                    ? (versions[t.id] ?? []).map((version: any) => (
                        <button
                          type="button"
                          key={version.id}
                          className="block w-full rounded-lg px-2 py-2 text-left hover:bg-white"
                          onClick={() =>
                            setF({
                              name: version.name,
                              subject: version.subject,
                              html_content: version.html_content,
                              category: t.category || "Umum",
                            })
                          }
                        >
                          Versi {version.version_number} ·{" "}
                          {new Date(version.created_at).toLocaleString("id-ID")}
                        </button>
                      ))
                    : "Belum ada versi sebelumnya."}
                </div>
              )}
              {savedPreview === t.id && (
                <div className="mt-3 overflow-hidden rounded-lg border">
                  <div className="border-b bg-slate-50 px-3 py-2 text-sm font-medium">
                    {t.subject}
                  </div>
                  <iframe
                    title={`Preview ${t.name}`}
                    sandbox=""
                    srcDoc={renderPreview(t.html_content)}
                    className="h-80 w-full bg-white"
                  />
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}

function Compose({ contacts, templates, provider, testRecipient, invoke, reload, sync, setNotice }: any) {
  const [f, setF] = useState({
      name: "",
      from_name: "Safar Iman",
      from_email: "",
      subject: "",
      html_content: "",
      scheduled_at: "",
      attachments: ["", "", ""],
    }),
    [selected, setSelected] = useState<string[]>([]),
    [categoryFilter, setCategoryFilter] = useState("all"),
    [composeMode, setComposeMode] = useState<"bulk" | "manual">("bulk"),
    [busy, setBusy] = useState(false),
    [syncingSenders, setSyncingSenders] = useState(false),
    [preview, setPreview] = useState(true),
    [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop"),
    [manualMessage, setManualMessage] = useState({
      recipient_contact_id: "",
      subject: "",
      html_content: "",
    }),
    [manualPreviewDevice, setManualPreviewDevice] = useState<"desktop" | "mobile">("desktop"),
    [manualSending, setManualSending] = useState(false);
  const createIdempotencyKey = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  const [idempotencyKey, setIdempotencyKey] = useState(createIdempotencyKey);
  const senders = getVerifiedSenders(provider);
  const activeSender = String(provider?.active_sender ?? "")
    .trim()
    .toLowerCase();
  const workspaceContacts = contacts.filter(
    (contact: Contact) =>
      String(contact.workspace_sender ?? "admin@safariman.id").toLowerCase() ===
        String(f.from_email || activeSender || "admin@safariman.id").toLowerCase() &&
      (contact.status ?? "active") === "active",
  );
  const manualRecipient = workspaceContacts.find(
    (contact: Contact) =>
      contact.id === manualMessage.recipient_contact_id &&
      (contact.status ?? "active") === "active",
  );
  const manualRecipientName = manualRecipient?.full_name ||
    [manualRecipient?.first_name, manualRecipient?.last_name].filter(Boolean).join(" ");
  const manualRecipientEmail = manualRecipient?.email ?? "";
  const categories = Array.from(
    new Set(workspaceContacts.map((contact: Contact) => contact.category || "Umum")),
  ).sort() as string[];
  const visibleContacts =
    categoryFilter === "all"
      ? workspaceContacts
      : workspaceContacts.filter(
          (contact: Contact) => (contact.category || "Umum") === categoryFilter,
        );
  const recipientPage = useListPage<Contact>(visibleContacts, JSON.stringify([f.from_email, activeSender, categoryFilter]));
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const refreshSenders = async () => {
    setSyncingSenders(true);
    try {
      await sync({ silent: true });
    } finally {
      setSyncingSenders(false);
    }
  };
  useEffect(() => {
    refreshSenders();
  }, []);
  useEffect(() => {
    const preferred = activeSender && senders.includes(activeSender) ? activeSender : senders[0];
    if (preferred && (!f.from_email || !senders.includes(f.from_email))) {
      setF((current) => ({
        ...current,
        from_email: preferred,
        from_name: getSenderDefaultName(preferred, current.from_name),
      }));
    }
  }, [senders.join("|"), activeSender]);
  useEffect(() => {
    setSelected([]);
    setCategoryFilter("all");
  }, [f.from_email]);

  const recipients = useMemo(() => {
    const picked: Array<{ contact_id: string; email: string; variables: Record<string, string> }> = workspaceContacts
      .filter((c: Contact) => selectedIds.has(c.id) && (c.status ?? "active") === "active")
      .map((c: Contact) => ({
        contact_id: c.id,
        email: c.email,
        variables: {
          email: c.email,
          registration_code: c.registration_code ?? "",
          kode_pendaftaran: c.registration_code ?? "",
          kode: c.registration_code ?? "",
          full_name: c.full_name ?? [c.first_name, c.last_name].filter(Boolean).join(" "),
          nama: c.full_name ?? [c.first_name, c.last_name].filter(Boolean).join(" "),
          daftar_nama: c.full_name ?? [c.first_name, c.last_name].filter(Boolean).join(" "),
          whatsapp: c.mobile ?? "",
          first_name: c.first_name ?? c.full_name ?? "",
          last_name: c.last_name ?? "",
          mobile: c.mobile ?? "",
          category: c.category ?? "Umum",
          kategori: c.category ?? "Umum",
          ...(c.custom_fields ?? {}),
        },
      }));
    const seenEmails = new Set<string>();
    return picked.filter((recipient) => {
      const email = recipient.email.toLowerCase();
      if (seenEmails.has(email)) return false;
      seenEmails.add(email);
      return true;
    });
  }, [selectedIds, workspaceContacts]);
  const previewContact =
    workspaceContacts.find((contact: Contact) => selected.includes(contact.id)) ??
    workspaceContacts[0];
  const previewVariables: Record<string, string> = {
    kode: previewContact?.registration_code || "HXP-001",
    kode_pendaftaran: previewContact?.registration_code || "HXP-001",
    registration_code: previewContact?.registration_code || "HXP-001",
    nama:
      previewContact?.full_name ||
      [previewContact?.first_name, previewContact?.last_name].filter(Boolean).join(" ") ||
      "Nama Penerima",
    daftar_nama:
      previewContact?.full_name ||
      [previewContact?.first_name, previewContact?.last_name].filter(Boolean).join(" ") ||
      "Nama Penerima",
    full_name:
      previewContact?.full_name ||
      [previewContact?.first_name, previewContact?.last_name].filter(Boolean).join(" ") ||
      "Nama Penerima",
    first_name: previewContact?.first_name || previewContact?.full_name || "Nama Penerima",
    last_name: previewContact?.last_name || "",
    email: previewContact?.email || "penerima@email.com",
    whatsapp: previewContact?.mobile || "081234567890",
    mobile: previewContact?.mobile || "081234567890",
    kategori: previewContact?.category || "Umum",
    category: previewContact?.category || "Umum",
    ...(previewContact?.custom_fields ?? {}),
  };
  const renderCampaignPreview = (value: string) =>
    value.replace(
      /{{\s*([^{}]+)\s*}}/g,
      (_, key: string) => previewVariables[key.trim()] ?? `{{${key}}}`,
    );
  const renderManualPreview = (value: string) =>
    value.replace(/{{\s*(nama|email)\s*}}/gi, (_, key: string) =>
      key.toLowerCase() === "nama"
        ? manualRecipientName || "Nama Penerima"
        : manualRecipientEmail || "penerima@email.com",
    );
  const sendManualMessage = async () => {
    const recipient = manualRecipient;
    const email = manualRecipientEmail.trim().toLowerCase();
    const recipientName = manualRecipientName.trim();
    if (!f.from_email) {
      setNotice({ success: false, message: "Pilih sender terverifikasi terlebih dahulu." });
      return;
    }
    if (!recipient || !recipientName || !email) {
      setNotice({ success: false, message: "Pilih kontak aktif yang tersimpan sebagai penerima." });
      return;
    }
    if (!manualMessage.subject.trim() || !manualMessage.html_content.trim()) {
      setNotice({ success: false, message: "Subjek dan body email wajib diisi." });
      return;
    }
    if (
      !window.confirm(
        `Kirim email dari ${f.from_email} kepada ${recipientName} <${email}>?`,
      )
    )
      return;

    setManualSending(true);
    try {
      const result = await invoke({
        action: "create-campaign",
        idempotency_key: createIdempotencyKey(),
        campaign: {
          name: `Manual — ${recipientName} — ${new Date().toLocaleString("id-ID")}`,
          from_name: f.from_name,
          from_email: f.from_email,
          subject: renderManualPreview(manualMessage.subject),
          html_content: renderManualPreview(manualMessage.html_content),
          scheduled_at: null,
          attachments: [],
          audience_summary: `${recipientName} <${email}>`,
        },
        recipients: [
          {
            contact_id: recipient.id,
            email,
            variables: {
              nama: recipientName,
              full_name: recipientName,
              first_name: recipientName,
              email,
            },
          },
        ],
      });
      if (result.success) {
        await invoke({ action: "process-queue" });
        await reload();
      }
      setNotice({
        success: result.success,
        message: result.success
          ? `Email manual kepada ${recipientName} sudah masuk antrean dan tercatat di Riwayat Kampanye.`
          : result.message || "Email manual gagal dikirim.",
      });
      if (result.success) {
        setManualMessage({
          recipient_contact_id: "",
          subject: "",
          html_content: "",
        });
        await sync({ silent: true });
      }
    } catch (error) {
      setNotice({
        success: false,
        message: error instanceof Error ? error.message : "Email manual gagal dikirim.",
      });
    } finally {
      setManualSending(false);
    }
  };
  const useTemplate = (id: string) => {
    const t = templates.find((x: Template) => x.id === id);
    if (t) setF({ ...f, subject: t.subject, html_content: t.html_content });
  };
  const submit = async (test = false) => {
    setBusy(true);
    try {
      let d;
      if (test) {
        if (!testRecipient) {
          setNotice({ success: false, message: "Email akun tidak tersedia untuk pengiriman uji." });
          return;
        }
        d = await invoke({
          action: "send-test",
          recipient: testRecipient,
          email: {
            from_name: f.from_name,
            from_email: f.from_email,
            subject: f.subject,
            content: f.html_content,
            attach1: f.attachments[0] || undefined,
            attach2: f.attachments[1] || undefined,
            attach3: f.attachments[2] || undefined,
          },
        });
      } else {
        const availableCredits = getCreditBalance(provider);
        if (availableCredits === undefined) throw new Error(provider?.message || "Saldo Mailketing belum terverifikasi. Hubungi admin untuk memeriksa token dan menyinkronkan saldo.");
        if (recipients.length > availableCredits)
          throw new Error(
            `Kredit tidak cukup: perlu ${recipients.length}, tersedia ${availableCredits}.`,
          );
        if (
          !window.confirm(
            `Kirim kampanye “${f.name}” dari ${f.from_email} kepada ${recipients.length} penerima${f.scheduled_at ? ` pada ${new Date(f.scheduled_at).toLocaleString("id-ID")}` : " sekarang"}?`,
          )
        )
          return;
        d = await invoke({
          action: "create-campaign",
          idempotency_key: idempotencyKey,
          campaign: {
            name: f.name,
            from_name: f.from_name,
            from_email: f.from_email,
            subject: f.subject,
            html_content: f.html_content,
            scheduled_at: f.scheduled_at ? new Date(f.scheduled_at).toISOString() : null,
            attachments: f.attachments.filter(Boolean),
            audience_summary: (() => {
              const chosenContacts = workspaceContacts.filter((contact: Contact) =>
                selected.includes(contact.id),
              );
              const chosenCategories = Array.from(
                new Set(chosenContacts.map((contact: Contact) => contact.category || "Umum")),
              );
              const categoryText = chosenCategories.length
                ? `Kategori: ${chosenCategories.slice(0, 3).join(", ")}${
                    chosenCategories.length > 3 ? ` +${chosenCategories.length - 3} lainnya` : ""
                  }`
                : "";
              return categoryText;
            })(),
          },
          recipients,
        });
        if (d.success) {
          setIdempotencyKey(createIdempotencyKey());
          if (!f.scheduled_at) await invoke({ action: "process-queue" });
        }
        await reload();
      }
      if (d.success) await sync({ silent: true });
      setNotice({ success: d.success, message: friendlyError(new Error(String(d.message ?? "")), d.message) });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal."),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeading
        title="Buat Kampanye"
        description="Pilih penerima, susun email, lalu kirim sekarang atau terjadwal."
        icon={<Send />}
      />
      <div
        className="grid grid-cols-2 gap-1 rounded-2xl border bg-slate-100 p-1.5 shadow-sm sm:w-fit"
        role="tablist"
        aria-label="Jenis pengiriman email"
      >
        <button
          type="button"
          role="tab"
          aria-selected={composeMode === "bulk"}
          className={`flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all sm:min-w-44 ${
            composeMode === "bulk"
              ? "bg-white text-emerald-700 shadow-sm"
              : "text-slate-500 hover:bg-white/60 hover:text-slate-800"
          }`}
          onClick={() => setComposeMode("bulk")}
        >
          <Users size={17} />
          Kirim Massal
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={composeMode === "manual"}
          className={`flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all sm:min-w-44 ${
            composeMode === "manual"
              ? "bg-white text-emerald-700 shadow-sm"
              : "text-slate-500 hover:bg-white/60 hover:text-slate-800"
          }`}
          onClick={() => setComposeMode("manual")}
        >
          <Mail size={17} />
          Kirim Manual
        </button>
      </div>
      {composeMode === "bulk" &&
        getCreditBalance(provider) !== undefined &&
        recipients.length > (getCreditBalance(provider) ?? 0) && (
          <NoticeBox
            notice={{
              success: false,
              message: `Kredit tidak cukup: perlu ${recipients.length}, tersedia ${getCreditBalance(provider)}.`,
            }}
          />
        )}
      {composeMode === "manual" && (
        <Card role="tabpanel">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Mail size={20} className="text-emerald-600" />
              Kirim Email Manual
            </CardTitle>
            <p className="text-sm text-slate-500">
              Kirim satu email langsung dengan nama penerima dan desain HTML sendiri.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Nama pengirim">
                <Input
                  placeholder="Contoh: Tim Safar Iman"
                  value={f.from_name}
                  onChange={(event) => setF({ ...f, from_name: event.target.value })}
                />
              </Field>
              <Field label="Sender terverifikasi">
                <div className="flex gap-2">
                  <select
                    className="h-9 min-w-0 flex-1 rounded-md border bg-white px-3 text-sm"
                    value={f.from_email}
                    onChange={(event) => {
                      const email = event.target.value;
                      setF({
                        ...f,
                        from_email: email,
                        from_name: getSenderDefaultName(email, f.from_name),
                      });
                    }}
                  >
                    <option value="">{syncingSenders ? "Memuat sender..." : "Pilih sender"}</option>
                    {senders.map((email: string) => (
                      <option key={email} value={email}>
                        {email}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={refreshSenders}
                    disabled={syncingSenders}
                    title="Sinkronkan sender dari Mailketing"
                    aria-label="Sinkronkan sender"
                  >
                    <RefreshCw size={16} className={syncingSenders ? "animate-spin" : ""} />
                  </Button>
                </div>
              </Field>
            </div>
            <Field label="Kontak penerima aktif">
              <select
                className="h-9 w-full rounded-md border bg-white px-3 text-sm"
                value={manualMessage.recipient_contact_id}
                onChange={(event) =>
                  setManualMessage({ ...manualMessage, recipient_contact_id: event.target.value })
                }
              >
                <option value="">Pilih kontak aktif tersimpan</option>
                {workspaceContacts
                  .filter((contact: Contact) => (contact.status ?? "active") === "active")
                  .map((contact: Contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.email} — {contact.full_name || contact.first_name || "Tanpa nama"}
                    </option>
                  ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                Email hanya dikirim kepada kontak aktif pada workspace pengirim.
              </p>
            </Field>
            <Field label="Subjek email">
              <Input
                placeholder="Masukkan subjek email"
                value={manualMessage.subject}
                onChange={(event) =>
                  setManualMessage({
                    ...manualMessage,
                    subject: event.target.value,
                  })
                }
              />
            </Field>
            <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
              <div className="overflow-hidden rounded-xl border bg-slate-950">
                <div className="border-b border-slate-800 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Body email (HTML)
                </div>
                <Textarea
                  rows={16}
                  className="min-h-[400px] resize-y rounded-none border-0 bg-slate-950 font-mono text-xs leading-5 text-slate-100 focus-visible:ring-0"
                  placeholder={"<h2>Halo {{nama}}</h2>\n<p>Tulis isi email di sini.</p>"}
                  value={manualMessage.html_content}
                  onChange={(event) =>
                    setManualMessage({
                      ...manualMessage,
                      html_content: event.target.value,
                    })
                  }
                />
              </div>
              <div className="overflow-hidden rounded-xl border bg-slate-100 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                      Preview email
                    </p>
                    <p className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                      {renderManualPreview(manualMessage.subject) || "Tanpa subjek"}
                    </p>
                  </div>
                  <div className="flex rounded-lg bg-slate-100 p-1">
                    {(["desktop", "mobile"] as const).map((device) => (
                      <button
                        key={device}
                        type="button"
                        className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize ${
                          manualPreviewDevice === device
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-500"
                        }`}
                        onClick={() => setManualPreviewDevice(device)}
                      >
                        {device}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-auto p-3 sm:p-5">
                  <iframe
                    title="Preview email manual"
                    sandbox=""
                    srcDoc={
                      manualMessage.html_content.trim()
                        ? renderManualPreview(manualMessage.html_content)
                        : '<!doctype html><html><body style="margin:0;padding:48px 24px;font-family:Arial,sans-serif;text-align:center;color:#64748b;background:#fff"><p>Masukkan body HTML untuk melihat desain email.</p></body></html>'
                    }
                    className={`mx-auto h-[400px] bg-white shadow-sm transition-[width] duration-200 ${
                      manualPreviewDevice === "mobile" ? "w-[375px] max-w-full" : "w-full"
                    }`}
                  />
                </div>
                <p className="border-t bg-white px-4 py-2 text-xs text-slate-500">
                  Gunakan <code>{"{{nama}}"}</code> dan <code>{"{{email}}"}</code> untuk data
                  penerima.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
              <p className="text-xs text-slate-500">
                Dikirim dari{" "}
                <b className="text-slate-700">{f.from_email || "sender belum dipilih"}</b>.
              </p>
              <Button
                type="button"
                className="bg-emerald-600 hover:bg-emerald-700"
                disabled={
                  manualSending ||
                  !f.from_email ||
                  !manualRecipient ||
                  !manualMessage.subject.trim() ||
                  !manualMessage.html_content.trim()
                }
                onClick={sendManualMessage}
              >
                {manualSending ? <Loader2 className="animate-spin" /> : <Send />}
                {manualSending ? "Mengirim..." : "Kirim Email Manual"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {composeMode === "bulk" && (
        <Card role="tabpanel">
          <CardContent className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nama kampanye">
                <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              </Field>
              <Field label="Template">
                <select
                  className="h-9 w-full rounded-md border bg-white px-3 text-sm"
                  onChange={(e) => useTemplate(e.target.value)}
                >
                  <option value="">Tanpa template</option>
                  {templates.map((t: Template) => (
                    <option value={t.id} key={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Nama pengirim">
                <Input
                  value={f.from_name}
                  onChange={(e) => setF({ ...f, from_name: e.target.value })}
                />
              </Field>
              <Field label="Sender terverifikasi">
                <div className="flex gap-2">
                  <select
                    className="h-9 min-w-0 flex-1 rounded-md border bg-white px-3 text-sm"
                    value={f.from_email}
                    onChange={(e) => {
                      const email = e.target.value;
                      setF({
                        ...f,
                        from_email: email,
                        from_name: getSenderDefaultName(email, f.from_name),
                      });
                    }}
                  >
                    <option value="">
                      {syncingSenders
                        ? "Memuat sender..."
                        : senders.length
                          ? "Pilih sender"
                          : "Sender belum ditemukan"}
                    </option>
                    {senders.map((email: string) => (
                      <option key={email} value={email}>
                        {email}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={refreshSenders}
                    disabled={syncingSenders}
                    title="Sinkronkan sender dari Mailketing"
                    aria-label="Sinkronkan sender"
                  >
                    <RefreshCw size={16} className={syncingSenders ? "animate-spin" : ""} />
                  </Button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  {senders.length
                    ? `${senders.length} sender terverifikasi tersedia.`
                    : "Klik tombol sinkronisasi setelah menambahkan sender di Mailketing."}
                </p>
              </Field>
            </div>
            <Field label="Subjek">
              <Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
            </Field>
            <Field label="Kontak tersimpan">
              <div className="mb-3 flex flex-wrap gap-2">
                <select
                  className="h-10 rounded-md border bg-white px-3 text-sm"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="all">Semua kategori</option>
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setSelected(
                      Array.from(
                        new Set([
                          ...selected,
                          ...visibleContacts.map((contact: Contact) => contact.id),
                        ]),
                      ),
                    )
                  }
                >
                  Pilih semua kategori ini
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const categoryIds = new Set(visibleContacts.map((contact: Contact) => contact.id));
                    setSelected(selected.filter((id) => !categoryIds.has(id)));
                  }}
                >
                  Kosongkan kategori ini
                </Button>
              </div>
              <p className="mb-2 text-xs text-slate-500">
                {visibleContacts.length} kontak dalam filter, {selected.length} dipilih.
              </p>
              <div className="max-h-48 overflow-auto rounded-xl border p-3">
                {recipientPage.rows.map((c) => (
                  <label key={c.id} className="flex gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, c.id]
                            : selected.filter((x) => x !== c.id),
                        )
                      }
                    />
                    <span>
                      {c.email} — {c.full_name || c.first_name || "Tanpa nama"}
                      <span className="ml-2 text-xs text-emerald-700">
                        [{c.category || "Umum"}]
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <ListPagination label="Penerima kampanye" total={visibleContacts.length} {...recipientPage} />
            </Field>
            <p className="text-xs text-slate-500">
              Penerima hanya dapat dipilih dari kontak aktif yang tersimpan di workspace pengirim.
            </p>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-slate-900">Konten HTML</p>
                  <p className="text-xs text-slate-500">
                    Tulis kode HTML dan lihat hasil desain email secara langsung.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPreview((current) => !current)}
                >
                  {preview ? <EyeOff size={16} /> : <Eye size={16} />}
                  {preview ? "Sembunyikan preview" : "Tampilkan preview"}
                </Button>
              </div>
              <div
                className={
                  preview ? "grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]" : ""
                }
              >
                <div className="overflow-hidden rounded-xl border bg-slate-950">
                  <div className="border-b border-slate-800 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Kode HTML
                  </div>
                  <Textarea
                    rows={18}
                    className="min-h-[450px] resize-y rounded-none border-0 bg-slate-950 font-mono text-xs leading-5 text-slate-100 focus-visible:ring-0"
                    placeholder="Tempel atau tulis desain HTML email di sini..."
                    value={f.html_content}
                    onChange={(e) => setF({ ...f, html_content: e.target.value })}
                  />
                </div>
                {preview && (
                  <div className="overflow-hidden rounded-xl border bg-slate-100 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                          Preview desain email
                        </p>
                        <p className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {renderCampaignPreview(f.subject) || "Tanpa subjek"}
                        </p>
                      </div>
                      <div className="flex rounded-lg bg-slate-100 p-1">
                        <button
                          type="button"
                          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                            previewDevice === "desktop"
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500"
                          }`}
                          onClick={() => setPreviewDevice("desktop")}
                        >
                          Desktop
                        </button>
                        <button
                          type="button"
                          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                            previewDevice === "mobile"
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500"
                          }`}
                          onClick={() => setPreviewDevice("mobile")}
                        >
                          Mobile
                        </button>
                      </div>
                    </div>
                    <div className="overflow-auto p-3 sm:p-5">
                      <iframe
                        title="Preview desain kampanye"
                        sandbox=""
                        srcDoc={
                          f.html_content.trim()
                            ? renderCampaignPreview(f.html_content)
                            : '<!doctype html><html><body style="margin:0;padding:48px 24px;font-family:Arial,sans-serif;text-align:center;color:#64748b;background:#fff"><p>Masukkan konten HTML untuk melihat desain email.</p></body></html>'
                        }
                        className={`mx-auto h-[450px] bg-white shadow-sm transition-[width] duration-200 ${
                          previewDevice === "mobile" ? "w-[375px] max-w-full" : "w-full"
                        }`}
                      />
                    </div>
                    <p className="border-t bg-white px-4 py-2 text-xs text-slate-500">
                      Keyword menampilkan contoh data dari kontak yang dipilih.
                    </p>
                  </div>
                )}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {f.attachments.map((a: string, i: number) => (
                <Field key={i} label={`URL lampiran ${i + 1}`}>
                  <Input
                    value={a}
                    onChange={(e) => {
                      const x = [...f.attachments];
                      x[i] = e.target.value;
                      setF({ ...f, attachments: x });
                    }}
                  />
                </Field>
              ))}
            </div>
            <Field label="Jadwalkan (opsional)">
              <Input
                type="datetime-local"
                value={f.scheduled_at}
                onChange={(e) => setF({ ...f, scheduled_at: e.target.value })}
              />
            </Field>
            <p className="rounded-xl bg-slate-50 p-3 text-sm">
              <b>{recipients.length}</b> penerima · estimasi <b>{recipients.length}</b> kredit
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => submit(true)}
                disabled={busy || !f.from_email || !testRecipient}
              >
                Kirim Tes
              </Button>
              <Button
                onClick={() => submit(false)}
                disabled={
                  busy ||
                  !f.name ||
                  !f.from_email ||
                  !f.subject ||
                  !f.html_content ||
                  !recipients.length ||
                  (getCreditBalance(provider) === undefined ||
                    recipients.length > (getCreditBalance(provider) ?? 0))
                }
                className="bg-emerald-600 hover:bg-emerald-700"
              >
                {busy ? <Loader2 className="animate-spin" /> : <Send />}
                {f.scheduled_at ? "Jadwalkan" : "Kirim Sekarang"}
              </Button>
            </div>
            <p className="text-right text-xs text-slate-500">
              Email uji hanya dikirim ke akun Anda: {testRecipient || "email akun tidak tersedia"}.
            </p>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function HistoryView({ campaigns, token, invoke, reload, setNotice }: any) {
  const [detail, setDetail] = useState<{ campaign: Campaign; rows: any[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detailFilter, setDetailFilter] = useState("all");
  const [detailQuery, setDetailQuery] = useState("");
  const [detailUpdatedAt, setDetailUpdatedAt] = useState<Date | null>(null);
  const [detailRefreshing, setDetailRefreshing] = useState(false);

  const recipientStatusLabel = (status: string) =>
    (
      ({
        pending: "Antre",
        processing: "Diproses",
        queued: "Diterima API",
        sent: "Terkirim",
        delivered: "Delivered",
        failed: "Gagal teknis",
        bounced: "Bounce",
        rejected: "Rejected",
        cancelled: "Dibatalkan",
      }) as Record<string, string>
    )[status] ?? status;

  const providerResponseText = (row: any) => {
    if (row.provider_response) {
      try {
        return JSON.stringify(row.provider_response);
      } catch {}
    }
    return row.last_error || row.provider_message || "—";
  };

  const recipientOpenedAt = (row: any) =>
    row.provider_opened_at || row.internal_opened_at || row.opened_at;
  const recipientClickedAt = (row: any) =>
    row.provider_first_clicked_at || row.internal_first_clicked_at || row.first_clicked_at;
  const recipientOpenCount = (row: any) =>
    Number(row.provider_open_count ?? 0) > 0
      ? Number(row.provider_open_count)
      : Number(row.internal_open_count ?? row.open_count ?? 0);
  const recipientClickCount = (row: any) =>
    Number(row.provider_click_count ?? 0) > 0
      ? Number(row.provider_click_count)
      : Number(row.internal_click_count ?? row.click_count ?? 0);
  const recipientTrackingSource = (row: any) =>
    row.provider_opened_at || row.provider_first_clicked_at
      ? "Mailketing"
      : row.internal_opened_at || row.internal_first_clicked_at
        ? "Tracking internal"
        : "Belum ada aktivitas";

  const getRecipientName = (row: any) =>
    row.variables?.Nama ||
    row.variables?.nama ||
    row.variables?.full_name ||
    row.variables?.name ||
    row.variables?.["Daftar Nama"] ||
    "—";

  const loadDetailRows = async (campaign: Campaign, silent = false) => {
    if (!silent) setBusyId(campaign.id);
    else setDetailRefreshing(true);
    try {
      const rows = await api(
        `/rest/v1/campaign_recipients?campaign_id=eq.${campaign.id}&select=*&order=updated_at.desc&limit=5000`,
        token,
      );
      setDetail((current) =>
        silent
          ? current?.campaign.id === campaign.id
            ? { campaign, rows }
            : current
          : { campaign, rows },
      );
      setDetailUpdatedAt(new Date());
      return true;
    } catch (e) {
      if (!silent) {
        setNotice({
          success: false,
          message: friendlyError(e, "Detail gagal dimuat."),
        });
      }
      return false;
    } finally {
      if (!silent) setBusyId(null);
      else setDetailRefreshing(false);
    }
  };

  const runAction = async (action: string, campaign: Campaign) => {
    if (
      action === "cancel-campaign" &&
      !window.confirm(`Yakin ingin membatalkan kampanye “${campaign.name}”?`)
    )
      return;
    setBusyId(campaign.id);
    try {
      const response = await invoke({ action, campaign_id: campaign.id });
      await reload();
      setNotice({ success: response.success, message: response.message });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Aksi kampanye gagal."),
      });
    } finally {
      setBusyId(null);
    }
  };

  const showDetail = async (campaign: Campaign) => {
    const loaded = await loadDetailRows(campaign);
    if (loaded) {
      setDetailFilter("all");
      setDetailQuery("");
    }
  };

  useEffect(() => {
    if (!detail) return;
    const campaign = detail.campaign;
    if (!["processing", "scheduled"].includes(campaign.status)) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadDetailRows(campaign, true);
    }, 30000);
    return () => window.clearInterval(interval);
  }, [detail?.campaign.id, detail?.campaign.status, token]);

  const exportCsv = (rows: unknown[][], filename: string) => {
    const csv =
      "\uFEFF" +
      rows
        .map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","))
        .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportReport = () =>
    exportCsv(
      [
        ["Kampanye", "Status", "Total", "Terkirim", "Gagal", "Dibuka", "Klik", "Jadwal"],
        ...campaigns.map((campaign: Campaign) => [
          campaign.name,
          campaign.status,
          campaign.total_count,
          campaign.sent_count,
          campaign.failed_count,
          campaign.opened_count ?? 0,
          campaign.clicked_count ?? 0,
          campaign.scheduled_at ?? "Langsung",
        ]),
      ],
      "laporan-kampanye-safar-mail.csv",
    );

  const detailStats = detail
    ? {
        total: detail.rows.length,
        delivered: detail.rows.filter((row) => ["sent", "delivered"].includes(row.status)).length,
        opened: detail.rows.filter((row) => Boolean(recipientOpenedAt(row))).length,
        clicked: detail.rows.filter((row) => Boolean(recipientClickedAt(row))).length,
        failed: detail.rows.filter((row) => row.status === "failed").length,
        bounced: detail.rows.filter((row) => row.status === "bounced").length,
        rejected: detail.rows.filter((row) => row.status === "rejected").length,
        pending: detail.rows.filter((row) => ["pending", "processing"].includes(row.status)).length,
      }
    : null;

  const filteredDetailRows = detail
    ? detail.rows.filter((row) => {
        const queryMatches =
          !detailQuery.trim() ||
          String(row.email).toLowerCase().includes(detailQuery.trim().toLowerCase());
        const delivered = ["sent", "delivered"].includes(row.status);
        const filterMatches =
          detailFilter === "all" ||
          (detailFilter === "delivered" && delivered) ||
          (detailFilter === "opened" && Boolean(recipientOpenedAt(row))) ||
          (detailFilter === "unopened" && delivered && !recipientOpenedAt(row)) ||
          (detailFilter === "clicked" && Boolean(recipientClickedAt(row))) ||
          (detailFilter === "unclicked" && delivered && !recipientClickedAt(row)) ||
          (detailFilter === "failed" && row.status === "failed") ||
          (detailFilter === "bounced" && row.status === "bounced") ||
          (detailFilter === "rejected" && row.status === "rejected") ||
          (detailFilter === "pending" && ["pending", "processing"].includes(row.status)) ||
          (detailFilter === "cancelled" && row.status === "cancelled");
        return queryMatches && filterMatches;
      })
    : [];

  const campaignPage = useListPage<Campaign>(campaigns);
  const detailPage = useListPage(filteredDetailRows, JSON.stringify([detail?.campaign.id, detailFilter, detailQuery]));

  const exportDetail = () => {
    if (!detail) return;
    exportCsv(
      [
        [
          "Nama",
          "Email",
          "Status",
          "Percobaan",
          "Jumlah Buka",
          "Pertama Dibuka",
          "Jumlah Klik",
          "Pertama Klik",
          "HTTP Provider",
          "Respons Asli Mailketing",
          "Error",
        ],
        ...filteredDetailRows.map((row) => [
          getRecipientName(row),
          row.email,
          row.status,
          row.attempts,
          recipientOpenCount(row) ?? 0,
          recipientOpenedAt(row) ? new Date(recipientOpenedAt(row)).toLocaleString("id-ID") : "",
          recipientClickCount(row) ?? 0,
          recipientClickedAt(row) ? new Date(recipientClickedAt(row)).toLocaleString("id-ID") : "",
          row.provider_status_code ?? "",
          providerResponseText(row),
          row.last_error ?? "",
        ]),
      ],
      `detail-${detail.campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`,
    );
  };

  const filterOptions = detailStats
    ? [
        ["all", "Semua", detailStats.total],
        ["delivered", "Terkirim", detailStats.delivered],
        ["opened", "Sudah dibuka", detailStats.opened],
        [
          "unopened",
          "Belum dibuka",
          (detail?.rows ?? []).filter(
            (row) => ["sent", "delivered"].includes(row.status) && !recipientOpenedAt(row),
          ).length,
        ],
        ["clicked", "Sudah klik", detailStats.clicked],
        [
          "unclicked",
          "Belum klik",
          (detail?.rows ?? []).filter(
            (row) => ["sent", "delivered"].includes(row.status) && !recipientClickedAt(row),
          ).length,
        ],
        ["failed", "Gagal teknis", detailStats.failed],
        ["bounced", "Bounce", detailStats.bounced],
        ["rejected", "Rejected", detailStats.rejected],
        ["pending", "Antre", detailStats.pending],
        [
          "cancelled",
          "Dibatalkan",
          (detail?.rows ?? []).filter((row) => row.status === "cancelled").length,
        ],
      ]
    : [];

  return (
    <>
      <PageHeading
        title="Riwayat Pengiriman"
        description="Pantau penerima, delivery, open, click, dan kendalikan kampanye."
        icon={<History />}
      />
      <div className="flex justify-end">
        <Button type="button" variant="outline" onClick={exportReport}>
          <FileSpreadsheet /> Export Semua Kampanye
        </Button>
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <CampaignTable
            campaigns={campaignPage.rows}
            busyId={busyId}
            onAction={runAction}
            onDetail={showDetail}
          />
          <ListPagination label="Riwayat kampanye" total={campaigns.length} {...campaignPage} />
        </CardContent>
      </Card>

      {detail && detailStats && (
        <Card>
          <CardHeader className="gap-4 border-b border-slate-100">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Detail: {detail.campaign.name}</CardTitle>
                <p className="mt-1 text-sm text-slate-500">
                  Data diperbarui otomatis setiap 10 detik
                  {detailUpdatedAt
                    ? ` · Terakhir ${detailUpdatedAt.toLocaleTimeString("id-ID")}`
                    : ""}
                  .
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={detailRefreshing}
                  onClick={() => void loadDetailRows(detail.campaign, true)}
                >
                  <RefreshCw className={detailRefreshing ? "animate-spin" : ""} />
                  Perbarui
                </Button>
                <Button variant="outline" size="sm" onClick={exportDetail}>
                  <FileSpreadsheet /> Export Detail
                </Button>
                <Button variant="outline" size="sm" onClick={() => setDetail(null)}>
                  Tutup
                </Button>
              </div>
            </div>
            <div className="grid gap-2 grid-cols-2 sm:grid-cols-4 xl:grid-cols-8">
              {[
                ["Total", detailStats.total, "bg-slate-50 text-slate-700"],
                ["Terkirim", detailStats.delivered, "bg-emerald-50 text-emerald-700"],
                ["Dibuka", detailStats.opened, "bg-sky-50 text-sky-700"],
                ["Klik", detailStats.clicked, "bg-violet-50 text-violet-700"],
                ["Gagal", detailStats.failed, "bg-red-50 text-red-700"],
                ["Bounce", detailStats.bounced, "bg-orange-50 text-orange-700"],
                ["Rejected", detailStats.rejected, "bg-rose-50 text-rose-700"],
                ["Antre", detailStats.pending, "bg-amber-50 text-amber-700"],
              ].map(([label, value, color]) => (
                <div key={String(label)} className={`rounded-2xl p-3 ${color}`}>
                  <p className="text-xs">{label}</p>
                  <b className="mt-1 block text-xl">{value}</b>
                </div>
              ))}
            </div>
            <div className="grid gap-3 lg:grid-cols-[minmax(240px,1fr)_2fr]">
              <label className="relative">
                <Search
                  size={17}
                  className="pointer-events-none absolute left-3.5 top-3 text-slate-400"
                />
                <Input
                  className="pl-10"
                  value={detailQuery}
                  onChange={(event) => setDetailQuery(event.target.value)}
                  placeholder="Cari email penerima"
                />
              </label>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {filterOptions.map(([value, label, count]) => (
                  <button
                    key={String(value)}
                    type="button"
                    onClick={() => setDetailFilter(String(value))}
                    className={`whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${detailFilter === value ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-emerald-200 hover:bg-emerald-50"}`}
                  >
                    {label} ({count})
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Menampilkan {filteredDetailRows.length} penerima.
            </p>
          </CardHeader>

          <CardContent className="p-0">
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-[1100px] w-full text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-left">
                    <Th>Nama</Th>
                    <Th>Email</Th>
                    <Th>Status</Th>
                    <Th>Percobaan</Th>
                    <Th>Dibuka</Th>
                    <Th>Pertama dibuka</Th>
                    <Th>Klik</Th>
                    <Th>Pertama klik</Th>
                    <Th>Keterangan</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDetailRows.length ? (
                    detailPage.rows.map((row: any) => (
                      <tr key={row.id} className="border-b hover:bg-slate-50">
                        <Td>{getRecipientName(row)}</Td>
                        <Td>{row.email}</Td>
                        <Td>
                          <span className="rounded-full bg-slate-100 px-2 py-1 text-xs capitalize">
                            {recipientStatusLabel(row.status)}
                          </span>
                        </Td>
                        <Td>{row.attempts}</Td>
                        <Td>{recipientOpenCount(row) ?? 0}</Td>
                        <Td>
                          {recipientOpenedAt(row)
                            ? new Date(recipientOpenedAt(row)).toLocaleString("id-ID")
                            : "Belum dibuka"}
                        </Td>
                        <Td>{recipientClickCount(row) ?? 0}</Td>
                        <Td>
                          {recipientClickedAt(row)
                            ? new Date(recipientClickedAt(row)).toLocaleString("id-ID")
                            : "Belum klik"}
                        </Td>
                        <Td>
                          <span className="block text-xs font-semibold text-slate-600">
                            {recipientTrackingSource(row)}
                          </span>
                          <span className="mt-1 block max-w-md break-words text-xs text-slate-500">
                            {providerResponseText(row)}
                          </span>
                        </Td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                        Penerima tidak ditemukan pada filter ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="divide-y md:hidden">
              {filteredDetailRows.length ? (
                detailPage.rows.map((row: any) => (
                  <article key={row.id} className="space-y-3 p-4">
                    <div>
                      <p className="font-semibold text-slate-900">{getRecipientName(row)}</p>
                      <p className="break-all text-sm text-slate-500">{row.email}</p>
                      <span className="mt-2 inline-block rounded-full bg-slate-100 px-2 py-1 text-xs capitalize">
                        {recipientStatusLabel(row.status)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div
                        className={`rounded-xl p-3 ${recipientOpenedAt(row) ? "bg-sky-50 text-sky-700" : "bg-slate-50 text-slate-500"}`}
                      >
                        <p>Email dibuka</p>
                        <b className="mt-1 block">{recipientOpenCount(row) ?? 0} kali</b>
                      </div>
                      <div
                        className={`rounded-xl p-3 ${recipientClickedAt(row) ? "bg-violet-50 text-violet-700" : "bg-slate-50 text-slate-500"}`}
                      >
                        <p>Tautan diklik</p>
                        <b className="mt-1 block">{recipientClickCount(row) ?? 0} kali</b>
                      </div>
                    </div>
                    <div className="space-y-1 text-xs text-slate-500">
                      <p>
                        Dibuka:{" "}
                        {recipientOpenedAt(row)
                          ? new Date(recipientOpenedAt(row)).toLocaleString("id-ID")
                          : "Belum pernah"}
                      </p>
                      <p>
                        Klik:{" "}
                        {recipientClickedAt(row)
                          ? new Date(recipientClickedAt(row)).toLocaleString("id-ID")
                          : "Belum pernah"}
                      </p>
                      {(row.last_error || row.provider_message) && (
                        <p className="rounded-xl bg-slate-50 p-2">{providerResponseText(row)}</p>
                      )}
                    </div>
                  </article>
                ))
              ) : (
                <p className="px-4 py-10 text-center text-sm text-slate-500">
                  Penerima tidak ditemukan pada filter ini.
                </p>
              )}
            </div>
            <ListPagination label="Detail penerima" total={filteredDetailRows.length} {...detailPage} />
          </CardContent>
        </Card>
      )}
    </>
  );
}

type MediaAsset = {
  id: string;
  name: string;
  storage_path: string;
  public_url: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  created_by: string;
};

function MediaView({
  token,
  userId,
  setNotice,
}: {
  token: string;
  userId: string;
  setNotice: (notice: Notice | null) => void;
}) {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const encodeStoragePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

  const loadMedia = async () => {
    setLoading(true);
    try {
      const rows = await api(
        "/rest/v1/media_assets?select=id,name,storage_path,public_url,mime_type,size_bytes,created_at,created_by&order=created_at.desc&limit=1000",
        token,
      );
      setAssets(Array.isArray(rows) ? rows : []);
    } catch (error) {
      setNotice({
        success: false,
        message: error instanceof Error ? error.message : "Media gagal dimuat.",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMedia();
  }, []);

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    const allowed = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/svg+xml",
      "application/pdf",
    ]);
    const invalid = files.find((file) => !allowed.has(file.type) || file.size > 20 * 1024 * 1024);
    if (invalid) {
      setNotice({
        success: false,
        message: "File " + invalid.name + " tidak didukung atau melebihi batas 20 MB.",
      });
      return;
    }

    setUploading(true);
    setNotice(null);
    let uploaded = 0;
    try {
      for (const file of files) {
        const upload = await compressUpload(file);
        const deliveryToken = crypto.randomUUID();
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-") || "media";
        const path =
          userId + "/" + Date.now() + "-" + crypto.randomUUID().slice(0, 8) + "-" + safeName;
        const encodedPath = encodeStoragePath(path);
        const uploadResponse = await fetch(SB_URL + "/storage/v1/object/media/" + encodedPath, {
          method: "POST",
          headers: {
            apikey: SB_KEY,
            Authorization: "Bearer " + token,
            "Content-Type": upload.type,
            "x-upsert": "false",
            "cache-control": String(IMMUTABLE_CACHE_SECONDS),
          },
          body: upload,
        });
        if (!uploadResponse.ok) {
          const body = await uploadResponse.json().catch(() => ({}));
          throw new Error(body.message || body.error || "Upload " + file.name + " gagal.");
        }

        const publicUrl = window.location.origin + "/api/public/media/" + deliveryToken;
        try {
          await api("/rest/v1/media_assets", token, {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              name: file.name,
              storage_path: path,
              public_url: publicUrl,
              delivery_token: deliveryToken,
              mime_type: upload.type,
              size_bytes: upload.size,
              created_by: userId,
            }),
          });
        } catch (error) {
          await fetch(SB_URL + "/storage/v1/object/media/" + encodedPath, {
            method: "DELETE",
            headers: {
              apikey: SB_KEY,
              Authorization: "Bearer " + token,
            },
          }).catch(() => undefined);
          throw error;
        }
        uploaded += 1;
      }
      setNotice({
        success: true,
        message: uploaded + " media berhasil disimpan dan URL siap digunakan.",
      });
      await loadMedia();
    } catch (error) {
      setNotice({
        success: false,
        message:
          (error instanceof Error ? error.message : "Upload media gagal.") +
          (uploaded ? " " + uploaded + " file sudah berhasil disimpan." : ""),
      });
      await loadMedia();
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const copyUrl = async (asset: MediaAsset) => {
    try {
      await navigator.clipboard.writeText(asset.public_url);
      setCopiedId(asset.id);
      setNotice({ success: true, message: "URL media berhasil disalin." });
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setNotice({
        success: false,
        message: "URL tidak dapat disalin otomatis. Salin dari kolom URL.",
      });
    }
  };

  const removeMedia = async (asset: MediaAsset) => {
    if (!window.confirm('Hapus media "' + asset.name + '" secara permanen?')) return;
    try {
      const storageResponse = await fetch(
        SB_URL + "/storage/v1/object/media/" + encodeStoragePath(asset.storage_path),
        {
          method: "DELETE",
          headers: {
            apikey: SB_KEY,
            Authorization: "Bearer " + token,
          },
        },
      );
      if (!storageResponse.ok) {
        const body = await storageResponse.json().catch(() => ({}));
        throw new Error(body.message || body.error || "File gagal dihapus.");
      }
      await api("/rest/v1/media_assets?id=eq." + encodeURIComponent(asset.id), token, {
        method: "DELETE",
      });
      setAssets((current) => current.filter((item) => item.id !== asset.id));
      setNotice({ success: true, message: "Media berhasil dihapus." });
    } catch (error) {
      setNotice({
        success: false,
        message: error instanceof Error ? error.message : "Media gagal dihapus.",
      });
    }
  };

  const filtered = assets.filter((asset) => {
    const needle = query.trim().toLowerCase();
    return (
      !needle ||
      asset.name.toLowerCase().includes(needle) ||
      asset.mime_type.toLowerCase().includes(needle)
    );
  });
  const formatSize = (bytes: number) => {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  };

  return (
    <>
      <PageHeading
        title="Media"
        description="Simpan gambar atau PDF dan gunakan URL-nya pada template email."
        icon={<FolderOpen />}
      />
      <Card>
        <CardContent className="space-y-4 p-5">
          <div
            className={
              "rounded-3xl border-2 border-dashed p-6 text-center transition " +
              (dragging
                ? "border-emerald-500 bg-emerald-50"
                : "border-slate-200 bg-slate-50/70 hover:border-emerald-300")
            }
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              uploadFiles(Array.from(event.dataTransfer.files));
            }}
          >
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-emerald-100 text-emerald-700">
              {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
            </span>
            <h2 className="mt-3 font-semibold">Unggah media</h2>
            <p className="mt-1 text-sm text-slate-500">
              Tarik file ke sini atau pilih beberapa file sekaligus. JPG, PNG, WebP, GIF, SVG, dan
              PDF; maksimal 20 MB per file.
            </p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml,application/pdf"
              className="hidden"
              onChange={(event) => uploadFiles(Array.from(event.target.files ?? []))}
            />
            <Button
              className="mt-4 bg-emerald-600 hover:bg-emerald-700"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
            >
              {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
              {uploading ? "Mengunggah..." : "Pilih File"}
            </Button>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            URL media bersifat publik agar dapat dimuat oleh penerima email. Jangan unggah dokumen
            rahasia atau data pribadi.
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Pustaka Media</CardTitle>
            <p className="mt-1 text-sm text-slate-500">{assets.length} file tersimpan</p>
          </div>
          <div className="relative w-full sm:max-w-sm">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari nama atau jenis file..."
              className="pl-9"
            />
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="grid min-h-40 place-items-center">
              <Loader2 className="animate-spin text-emerald-600" />
            </div>
          ) : filtered.length ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((asset) => (
                <article
                  key={asset.id}
                  className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                >
                  <div className="grid aspect-[16/9] place-items-center overflow-hidden bg-slate-100">
                    {asset.mime_type.startsWith("image/") ? (
                      <img
                        src={asset.public_url}
                        alt={asset.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <ImageIcon size={48} className="text-slate-300" />
                    )}
                  </div>
                  <div className="space-y-3 p-4">
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold" title={asset.name}>
                        {asset.name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {formatSize(asset.size_bytes)} ·{" "}
                        {new Date(asset.created_at).toLocaleString("id-ID")}
                      </p>
                    </div>
                    <Input
                      value={asset.public_url}
                      readOnly
                      onFocus={(event) => event.currentTarget.select()}
                      className="h-9 text-xs"
                      aria-label={"URL " + asset.name}
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => copyUrl(asset)}
                        title="Salin URL"
                      >
                        {copiedId === asset.id ? <CheckCircle2 size={16} /> : <Copy size={16} />}
                        <span className="hidden sm:inline">Salin</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => window.open(asset.public_url, "_blank", "noopener")}
                        title="Buka media"
                      >
                        <ExternalLink size={16} />
                        <span className="hidden sm:inline">Buka</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => removeMedia(asset)}
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                        title="Hapus media"
                      >
                        <Trash2 size={16} />
                        <span className="hidden sm:inline">Hapus</span>
                      </Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="grid min-h-48 place-items-center rounded-2xl border border-dashed text-center text-slate-500">
              <div>
                <FolderOpen className="mx-auto mb-2 text-slate-300" size={38} />
                <p>{query ? "Media tidak ditemukan." : "Belum ada media."}</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function SettingsView({ token: accessToken, invoke, sync, provider, admin, setNotice }: any) {
  const [token, setToken] = useState(""),
    [fromName, setFromName] = useState("Safar Iman"),
    [fromEmail, setFromEmail] = useState(""),
    [availableSenders, setAvailableSenders] = useState<string[]>([]),
    [corporate, setCorporate] = useState(false),
    [verifyEmail, setVerifyEmail] = useState(""),
    [tokenConfigured, setTokenConfigured] = useState(false),
    [settingsLoaded, setSettingsLoaded] = useState(false),
    [settingsUpdatedAt, setSettingsUpdatedAt] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [syncingSenders, setSyncingSenders] = useState(false),
    [staff, setStaff] = useState<any[]>([]),
    [audits, setAudits] = useState<any[]>([]),
    [newUser, setNewUser] = useState({
      full_name: "",
      email: "",
      password: "",
      role: "operator",
    });
  const loadAdministration = async () => {
    if (!admin) return;
    try {
      const [users, logs] = await Promise.all([
        invoke({ action: "list-users" }),
        api("/rest/v1/audit_logs?select=*&order=created_at.desc&limit=100", accessToken),
      ]);
      setStaff(users.users ?? []);
      setAudits(logs ?? []);
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Data admin gagal dimuat."),
      });
    }
  };
  const loadSettings = async () => {
    if (!admin) return;
    try {
      const response = await invoke({ action: "get-settings" });
      if (!response.success) throw new Error(response.message || "Pengaturan API gagal dimuat.");
      const settings = response.settings ?? {};
      setTokenConfigured(Boolean(response.token_configured));
      const savedEmail = settings.default_from_email ?? "";
      setFromEmail(savedEmail);
      setFromName(getSenderDefaultName(savedEmail, settings.default_from_name ?? ""));
      setAvailableSenders(
        Array.isArray(settings.available_senders) ? settings.available_senders : [],
      );
      setCorporate(Boolean(settings.corporate_mode));
      setSettingsUpdatedAt(settings.updated_at ?? null);
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Pengaturan API gagal dimuat."),
      });
    } finally {
      setSettingsLoaded(true);
    }
  };
  const senders = Array.from(
    new Set([
      ...getVerifiedSenders(provider),
      ...availableSenders,
      ...(fromEmail ? [fromEmail.toLowerCase()] : []),
    ]),
  );
  const refreshProvider = async () => {
    setSyncingSenders(true);
    try {
      await sync({ silent: true });
    } finally {
      setSyncingSenders(false);
    }
  };
  useEffect(() => {
    loadAdministration();
    loadSettings();
    if (admin) refreshProvider();
  }, [admin]);

  const createStaff = async () => {
    setBusy(true);
    try {
      const response = await invoke({ action: "create-user", ...newUser, active: true });
      setNotice({ success: response.success, message: response.message });
      if (response.success) {
        setNewUser({ full_name: "", email: "", password: "", role: "operator" });
        await loadAdministration();
      }
    } finally {
      setBusy(false);
    }
  };

  const updateStaff = async (user: any, updates: any) => {
    const response = await invoke({
      action: "update-user",
      user_id: user.id,
      role: updates.role ?? user.role,
      active: updates.active ?? user.active,
    });
    setNotice({ success: response.success, message: response.message });
    if (response.success) await loadAdministration();
  };

  const save = async () => {
    setBusy(true);
    try {
      const r = await invoke({
        action: "save-settings",
        token,
        default_from_name: fromName,
        default_from_email: fromEmail,
        available_senders: senders,
        corporate_mode: corporate,
      });
      setNotice({ success: r.success, message: r.message });
      if (r.success) {
        setToken("");
        setTokenConfigured(true);
        await Promise.all([sync(), loadSettings()]);
      }
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal."),
      });
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    try {
      const r = await invoke({
        action: "verify-corporate",
        email: verifyEmail,
      });
      setNotice({ success: r.success, message: r.message });
    } catch (e) {
      setNotice({
        success: false,
        message: friendlyError(e, "Gagal."),
      });
    }
  };
  return (
    <>
      <PageHeading
        title="Pengaturan API"
        description="Kelola koneksi Mailketing dan sender dengan aman."
        icon={<Settings />}
      />
      <Card>
        <CardContent className="space-y-4 p-5">
          {!admin && (
            <NoticeBox
              notice={{
                success: false,
                message: "Hanya administrator yang dapat mengubah API.",
              }}
            />
          )}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <Label>Token Mailketing</Label>
              {settingsLoaded && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                    tokenConfigured
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-amber-100 text-amber-700"
                  }`}
                >
                  {tokenConfigured ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  {tokenConfigured ? "Sudah tersimpan" : "Belum diisi"}
                </span>
              )}
            </div>
            <Input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={
                tokenConfigured
                  ? "•••••••••••••••• (token tersimpan)"
                  : "Token dari API Integration"
              }
              autoComplete="new-password"
            />
            <p className="mt-2 text-xs text-slate-500">
              {tokenConfigured
                ? "Token aktif sudah tersimpan dengan aman. Kosongkan kolom ini jika tidak ingin menggantinya."
                : "Masukkan token Mailketing untuk mengaktifkan koneksi."}
            </p>
          </div>
          {settingsLoaded && (tokenConfigured || fromName || fromEmail) && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 size={18} />
                Konfigurasi API sudah tersimpan
              </div>
              <p className="mt-1 text-xs text-emerald-700">
                Nama pengirim, email pengirim, mode API, dan status token di bawah ini adalah
                konfigurasi aktif.
                {settingsUpdatedAt
                  ? ` Terakhir diperbarui ${new Date(settingsUpdatedAt).toLocaleString("id-ID")}.`
                  : ""}
              </p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nama pengirim default">
              <Input value={fromName} onChange={(e) => setFromName(e.target.value)} />
            </Field>
            <Field label="Sender aktif">
              <div className="flex gap-2">
                <select
                  className="h-9 min-w-0 flex-1 rounded-md border bg-white px-3 text-sm"
                  value={fromEmail}
                  onChange={(e) => {
                    const email = e.target.value;
                    setFromEmail(email);
                    setFromName(getSenderDefaultName(email, fromName));
                  }}
                  disabled={!admin || syncingSenders}
                >
                  <option value="">
                    {syncingSenders ? "Memuat sender..." : "Pilih sender aktif"}
                  </option>
                  {senders.map((email) => (
                    <option key={email} value={email}>
                      {email}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={refreshProvider}
                  disabled={syncingSenders}
                  title="Sinkronkan sender Mailketing"
                  aria-label="Sinkronkan sender Mailketing"
                >
                  <RefreshCw size={16} className={syncingSenders ? "animate-spin" : ""} />
                </Button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Pilih sender yang akan digunakan sebagai pengirim utama di Kampanye.
              </p>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={corporate}
              onChange={(e) => setCorporate(e.target.checked)}
            />{" "}
            Aktifkan Corporate API
          </label>
          <div className="flex gap-2">
            <Button
              onClick={save}
              disabled={!admin || busy || (!tokenConfigured && token.length < 8)}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              <ShieldCheck /> Simpan Aman
            </Button>
            <Button variant="outline" onClick={sync}>
              <RefreshCw /> Uji Koneksi
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Verifikasi Domain Corporate</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 sm:flex-row">
          <Input
            type="email"
            value={verifyEmail}
            onChange={(e) => setVerifyEmail(e.target.value)}
            placeholder="sender@domain.com"
          />
          <Button variant="outline" onClick={verify} disabled={!verifyEmail}>
            Verifikasi
          </Button>
        </CardContent>
      </Card>
      {admin && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Manajemen Admin & Operator</CardTitle>
              <p className="text-sm text-slate-500">
                Buat akun staf dan atur status serta hak aksesnya.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Input
                  placeholder="Nama lengkap"
                  value={newUser.full_name}
                  onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
                />
                <Input
                  type="email"
                  placeholder="Email"
                  value={newUser.email}
                  onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                />
                <Input
                  type="password"
                  placeholder="Password minimal 8 karakter"
                  value={newUser.password}
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                />
                <select
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3"
                  value={newUser.role}
                  onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                >
                  <option value="operator">Operator</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <Button
                disabled={busy || !newUser.email || newUser.password.length < 8}
                onClick={createStaff}
              >
                Buat Akun Staf
              </Button>
              <div className="divide-y rounded-2xl border">
                {staff.map((user) => (
                  <div
                    key={user.id}
                    className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <b className="block truncate">{user.full_name || user.email}</b>
                      <span className="text-xs text-slate-500">{user.email}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        className="h-9 rounded-xl border bg-white px-2 text-sm"
                        value={user.role}
                        onChange={(e) => updateStaff(user, { role: e.target.value })}
                      >
                        <option value="operator">Operator</option>
                        <option value="admin">Admin</option>
                      </select>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => updateStaff(user, { active: !user.active })}
                      >
                        {user.active ? "Nonaktifkan" : "Aktifkan"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Audit Aktivitas</CardTitle>
            </CardHeader>
            <CardContent className="max-h-96 overflow-auto p-0">
              <div className="divide-y">
                {audits.map((log) => (
                  <div key={log.id} className="p-3 text-sm">
                    <b>{log.action}</b>
                    <p className="text-xs text-slate-500">
                      {log.entity_type || "sistem"} ·{" "}
                      {new Date(log.created_at).toLocaleString("id-ID")}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </>
      )}
      {provider && (
        <Card>
          <CardHeader>
            <CardTitle>Status Mailketing</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            <Stat label="Kredit" value={getCreditBalance(provider) ?? "—"} icon={<Mail />} />
            <Stat
              label="Sender"
              value={provider.senders?.data?.senders?.length ?? 0}
              icon={<ShieldCheck />}
            />
            <Stat
              label="List"
              value={provider.lists?.data?.lists?.length ?? 0}
              icon={<FileSpreadsheet />}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}

function formatRemainingTime(milliseconds: number) {
  const totalSeconds = Math.max(1, Math.ceil(milliseconds / 1000));
  if (totalSeconds < 60) return "kurang dari 1 menit";
  const totalMinutes = Math.ceil(totalSeconds / 60);
  if (totalMinutes < 60) return totalMinutes + " menit";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) return hours + " jam" + (minutes ? " " + minutes + " menit" : "");
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return days + " hari" + (remainingHours ? " " + remainingHours + " jam" : "");
}

function CampaignProgress({ campaign, now }: { campaign: Campaign; now: number }) {
  const total = Math.max(Number(campaign.total_count) || 0, 0);
  const sent = Math.max(Number(campaign.sent_count) || 0, 0);
  const failed = Math.max(Number(campaign.failed_count) || 0, 0);
  const processed = Math.min(sent + failed, total || sent + failed);
  const percentage = total
    ? Math.min(100, Math.round((processed / total) * 100))
    : ["completed", "partial"].includes(campaign.status)
      ? 100
      : 0;
  const remaining = Math.max(total - processed, 0);
  const terminal = ["completed", "partial", "failed", "cancelled"].includes(campaign.status);

  let estimate = "Menghitung estimasi...";
  if (campaign.status === "paused") {
    estimate = "Dijeda · " + remaining + " penerima tersisa";
  } else if (campaign.status === "cancelled") {
    estimate = "Pengiriman dibatalkan";
  } else if (campaign.status === "failed") {
    estimate = "Pengiriman berhenti karena gagal";
  } else if (terminal || percentage >= 100) {
    estimate = campaign.completed_at
      ? "Selesai " +
        new Date(campaign.completed_at).toLocaleString("id-ID", {
          dateStyle: "short",
          timeStyle: "short",
        })
      : "Pengiriman selesai";
  } else {
    const scheduledTime = campaign.scheduled_at ? new Date(campaign.scheduled_at).getTime() : 0;
    if (campaign.status === "scheduled" && scheduledTime > now) {
      estimate =
        "Mulai " +
        new Date(scheduledTime).toLocaleString("id-ID", {
          dateStyle: "short",
          timeStyle: "short",
        });
    } else if (processed > 0 && remaining > 0) {
      const createdTime = new Date(campaign.created_at).getTime();
      const startTime = scheduledTime > 0 && scheduledTime <= now ? scheduledTime : createdTime;
      const elapsed = Math.max(now - startTime, 1000);
      const millisecondsPerRecipient = elapsed / processed;
      const remainingMilliseconds = millisecondsPerRecipient * remaining;
      if (
        Number.isFinite(remainingMilliseconds) &&
        remainingMilliseconds > 0 &&
        remainingMilliseconds < 30 * 24 * 60 * 60 * 1000
      ) {
        const finishAt = new Date(now + remainingMilliseconds);
        estimate =
          "Perkiraan selesai " +
          finishAt.toLocaleString("id-ID", {
            dateStyle:
              finishAt.toDateString() === new Date(now).toDateString() ? undefined : "short",
            timeStyle: "short",
          }) +
          " · ±" +
          formatRemainingTime(remainingMilliseconds) +
          " lagi";
      }
    }
  }

  return (
    <div className="min-w-[230px] space-y-2">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-slate-700">{percentage}% selesai</span>
        <span className="text-slate-500">
          {processed}/{total} diproses
        </span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-label={"Progres kampanye " + campaign.name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
      >
        <div
          className={
            "h-full rounded-full transition-all duration-700 " +
            (campaign.status === "failed"
              ? "bg-red-500"
              : campaign.status === "paused"
                ? "bg-amber-500"
                : "bg-gradient-to-r from-emerald-500 to-teal-500")
          }
          style={{ width: percentage + "%" }}
        />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        <span className="font-medium text-emerald-700">{sent} berhasil</span>
        <span className={failed ? "font-medium text-red-600" : "text-slate-400"}>
          {failed} gagal
        </span>
        <span className="text-slate-500">{remaining} tersisa</span>
      </div>
      <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
        <Clock3 size={13} className="shrink-0" />
        {estimate}
      </p>
    </div>
  );
}

function CampaignTable({ campaigns, onAction, onDetail, busyId }: any) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(interval);
  }, []);
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="min-w-[1120px] w-full text-sm">
        <thead>
          <tr className="border-b bg-slate-50 text-left">
            <Th>Kampanye</Th>
            <Th>Status</Th>
            <Th>Pengiriman</Th>
            <Th>Open</Th>
            <Th>Click</Th>
            <Th>Jadwal</Th>
            {onAction && <Th>Aksi</Th>}
          </tr>
        </thead>
        <tbody>
          {campaigns.length ? (
            campaigns.map((campaign: Campaign) => (
              <tr key={campaign.id} className="border-b hover:bg-slate-50">
                <Td>
                  <b>{campaign.name}</b>
                  {campaign.audience_summary && (
                    <p className="mt-1 flex max-w-sm items-center gap-1.5 truncate text-xs font-medium text-emerald-700">
                      <Users size={13} className="shrink-0" />
                      <span className="truncate">{campaign.audience_summary}</span>
                    </p>
                  )}
                  <p className="max-w-xs truncate text-xs text-slate-500">{campaign.subject}</p>
                </Td>
                <Td>
                  <span className="rounded-full bg-slate-100 px-2 py-1 text-xs capitalize">
                    {campaign.status}
                  </span>
                </Td>
                <Td>
                  <CampaignProgress campaign={campaign} now={now} />
                </Td>
                <Td>
                  {campaign.opened_count ?? 0}
                  <span className="ml-1 text-xs text-slate-400">
                    (
                    {campaign.sent_count
                      ? Math.round(((campaign.opened_count ?? 0) / campaign.sent_count) * 100)
                      : 0}
                    %)
                  </span>
                </Td>
                <Td>
                  {campaign.clicked_count ?? 0}
                  <span className="ml-1 text-xs text-slate-400">
                    (
                    {campaign.sent_count
                      ? Math.round(((campaign.clicked_count ?? 0) / campaign.sent_count) * 100)
                      : 0}
                    %)
                  </span>
                </Td>
                <Td>
                  {campaign.scheduled_at
                    ? new Date(campaign.scheduled_at).toLocaleString("id-ID")
                    : "Langsung"}
                </Td>
                {onAction && (
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="outline" onClick={() => onDetail(campaign)}>
                        Detail
                      </Button>
                      {["processing", "scheduled"].includes(campaign.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === campaign.id}
                          onClick={() => onAction("pause-campaign", campaign)}
                        >
                          Jeda
                        </Button>
                      )}
                      {campaign.status === "paused" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === campaign.id}
                          onClick={() => onAction("resume-campaign", campaign)}
                        >
                          Lanjut
                        </Button>
                      )}
                      {(campaign.failed_count > 0 ||
                        ["partial", "failed", "cancelled"].includes(campaign.status)) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === campaign.id}
                          onClick={() => onAction("retry", campaign)}
                        >
                          Lanjutkan Sisa
                        </Button>
                      )}
                      {["draft", "scheduled", "processing", "paused"].includes(campaign.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === campaign.id}
                          onClick={() => onAction("cancel-campaign", campaign)}
                        >
                          Batalkan
                        </Button>
                      )}
                    </div>
                  </Td>
                )}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                Belum ada kampanye.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function PageHeading({
  title,
  description,
  icon,
}: {
  title: string;
  description: string;
  icon: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-3xl border border-white/80 bg-white/75 p-4 shadow-sm backdrop-blur sm:p-5">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">
        {icon}
      </span>
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">{description}</p>
      </div>
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: any; icon: ReactNode }) {
  return (
    <Card>
      <CardContent className="flex items-center gap-4 p-5">
        <span className="rounded-xl bg-emerald-50 p-3 text-emerald-600">{icon}</span>
        <div>
          <p className="text-sm text-slate-500">{label}</p>
          <p className="text-2xl font-bold">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
function NoticeBox({ notice }: { notice: Notice }) {
  return (
    <div
      className={`flex gap-3 rounded-xl border p-4 text-sm ${notice.success ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}
    >
      {notice.success ? <CheckCircle2 size={19} /> : <AlertCircle size={19} />}
      <p>{notice.message}</p>
    </div>
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
function Center({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center">{children}</div>;
}
function Th({ children }: { children: ReactNode }) {
  return <th className="px-4 py-3 font-semibold">{children}</th>;
}
function Td({ children }: { children?: ReactNode }) {
  return <td className="px-4 py-3 align-top">{children}</td>;
}
