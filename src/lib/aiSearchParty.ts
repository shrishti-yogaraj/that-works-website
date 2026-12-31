/**
 * AI Search Party: the calls the page makes to the engine, and the checks on
 * what people type. The engine runs in n8n and needs no key.
 */

const API = "https://cleo.shrishtiyogaraj.com/webhook/aeo";

export interface CheckDetails {
  name: string;
  email: string;
  company: string;
  website: string;
  location: string;
  consent: boolean;
  /** Spam trap. People can't see it, so it should always be empty. */
  fax: string;
}

export interface StartAnswer {
  ok: boolean;
  run_id?: string;
  busy?: boolean;
  error?: string;
  reused?: boolean;
  report_ready?: boolean;
  message?: string;
}

export interface ReportAnswer {
  status: "running" | "writing" | "ready" | "failed" | "not_found" | "unreachable";
  seconds_since_start?: number;
  brand?: string;
  total_score?: number | null;
  band?: string;
  report_html?: string;
}

export interface Engine {
  start: (details: CheckDetails) => Promise<StartAnswer>;
  report: (runId: string) => Promise<ReportAnswer>;
  pollMs: number;
  /** How long to keep asking about a check the engine doesn't know yet. */
  notFoundMs: number;
}

export const liveEngine: Engine = {
  pollMs: 8000,
  notFoundMs: 60_000,

  // Rejects only when the server can't be reached.
  async start(d) {
    const res = await fetch(`${API}/start`, {
      method: "POST",
      body: new URLSearchParams({
        name: d.name.trim(),
        email: d.email.trim(),
        company: d.company.trim(),
        website: d.website.trim(),
        location: d.location.trim() || "India",
        consent: d.consent ? "on" : "",
        fax: d.fax,
      }),
    });
    const answer = await res.json().catch(() => null);
    if (answer?.ok && (answer.run_id || answer.busy)) return answer;
    return { ok: false, error: answer?.error || "Something went wrong on our side. Please try again in a minute." };
  },

  async report(runId) {
    try {
      const res = await fetch(`${API}/report?run_id=${encodeURIComponent(runId)}`, { cache: "no-store" });
      const answer = await res.json();
      return answer?.status ? answer : { status: "unreachable" };
    } catch {
      return { status: "unreachable" };
    }
  },
};

export type FieldErrors = Partial<Record<"name" | "email" | "company" | "website" | "consent", string>>;

/** Same rules as the engine, so it never refuses something the page let through. */
export function checkDetails(d: CheckDetails): FieldErrors {
  const errors: FieldErrors = {};
  if (!d.name.trim()) errors.name = "Please add your name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) errors.email = "Please add a valid work email.";
  if (!d.company.trim()) errors.company = "Please add your company.";
  const domain = d.website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) errors.website = "Please add your website, like yourcompany.com.";
  if (!d.consent) errors.consent = "Please tick the box so we can send your report.";
  return errors;
}

// ── The check saved in this browser, so people can close the page and come back ──

export interface SavedRun {
  id: string;
  reused?: boolean;
  message?: string;
}

const KEY = "ai-search-party-run";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export const savedRun = {
  read(): SavedRun | null {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "null");
      return saved?.id && Date.now() - saved.at < KEEP_MS ? saved : null;
    } catch {
      return null;
    }
  },
  write(run: SavedRun) {
    try { localStorage.setItem(KEY, JSON.stringify({ ...run, at: Date.now() })); } catch { /* storage is off */ }
  },
  clear() {
    try { localStorage.removeItem(KEY); } catch { /* storage is off */ }
  },
};
