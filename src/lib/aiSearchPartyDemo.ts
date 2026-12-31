/** Sample data for /ai-search-party#demo. Nothing here talks to a server. */
import type { CheckDetails, Engine, ReportAnswer, StartAnswer } from "./aiSearchParty";

export const demoScenarios = {
  normal: "A normal check",
  same_company: "A teammate already ran it",
  same_person: "Same person, still running",
  other_site: "Same person, another site",
  not_scored: "Nothing could be scored",
  busy: "Daily limit reached",
  failed: "Report failed",
  slow: "Nothing after 30 minutes",
  not_found: "Check can't be found",
  offline: "Server can't be reached",
};
export type DemoScenario = keyof typeof demoScenarios;

export const demoDetails: CheckDetails = {
  name: "Asha Rao",
  email: "asha@samplepay.com",
  company: "Sample Payroll Co",
  website: "samplepay.com",
  location: "India",
  consent: false,
  fax: "",
};

const REPEATS: Partial<Record<DemoScenario, StartAnswer>> = {
  same_company: { ok: true, reused: true, report_ready: true, message: "Hey, your team already did this. Here's the same report." },
  same_person: { ok: true, reused: true, report_ready: false, message: "Hey, you already started this one. Your report is on its way." },
  other_site: { ok: true, reused: true, report_ready: true, message: "Hey, you just ran a check on samplepay.com, so here's that one. Give it half an hour to check another site." },
};

/** One real second counts as this many, so a 12 minute wait takes about 18 seconds. */
const SPEED = 40;

export function demoEngine(scenario: DemoScenario): Engine {
  let startedAt = 0;
  return {
    pollMs: 700,
    notFoundMs: 3000,
    async start() {
      await new Promise((r) => setTimeout(r, 400));
      if (scenario === "offline") throw new Error("offline");
      if (scenario === "busy") return { ok: true, busy: true };
      startedAt = Date.now();
      return { ok: true, ...REPEATS[scenario], run_id: "demo" };
    },
    async report(): Promise<ReportAnswer> {
      if (scenario === "not_found") return { status: "not_found" };
      const seconds = Math.round(((Date.now() - startedAt) / 1000) * SPEED);
      if (scenario === "slow") return { status: "running", seconds_since_start: seconds * 4 };
      const ready = REPEATS[scenario]?.report_ready || seconds > 720;
      if (!ready) return { status: seconds > 380 ? "writing" : "running", seconds_since_start: seconds };
      if (scenario === "failed") return { status: "failed", seconds_since_start: seconds };
      const scored = scenario !== "not_scored";
      return {
        status: "ready",
        seconds_since_start: seconds,
        brand: "Sample Payroll Co",
        total_score: scored ? 52 : null,
        band: scored ? "Patchy" : "Not scored",
        report_html: scored ? REPORT : NOT_SCORED,
      };
    },
  };
}

const cell = 'style="padding:8px;border:1px solid #ddd"';
const row = (a: string, b: string) => `<tr><td ${cell}>${a}</td><td ${cell}>${b}</td></tr>`;
const wrap = (html: string) => `<div style="max-width:640px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;line-height:1.55;font-size:16px">${html}</div>`;

const NOT_SCORED = wrap("<p>Hi there,</p><p>We couldn't check enough to give Sample Payroll Co a fair score this time. This is sample text for the preview.</p>");

const REPORT = wrap(`<p>Hi there,</p>
<p>Your AI search visibility score is <strong>52 out of 100</strong>, which puts Sample Payroll Co in the <strong>Patchy</strong> band.</p>
<p>AI tools can read your site without trouble. But when buyers ask them to recommend payroll software, they name you only some of the time.</p>
<h2 style="font-size:20px">What AI says about you</h2>
<table style="width:100%;border-collapse:collapse;font-size:15px"><tr style="background:#f3f3f3"><th align="left" ${cell}>Engine</th><th align="left" ${cell}>Did it name you?</th></tr>
${row("ChatGPT", "In 24 of 60 answers")}${row("Gemini", "In 15 of 60 answers")}${row("Perplexity", 'In 21 of 60 answers, with a link to <a href="https://example.com">your pricing page</a>')}${row("Claude", "In 18 of 60 answers")}${row("Google AI Overviews", "In 0 of 60 answers")}</table>
<h2 style="font-size:20px">Who AI recommends instead</h2>
<p>Competitor A came up most, in 171 of 300 answers. Competitor B was next, in 118.</p>
<h2 style="font-size:20px">How to fix it</h2>
<h3 style="font-size:17px">1. Answer the questions buyers actually ask</h3>
<p>Add a page each for cost, compliance and switching from another provider. Your competitors have these, and AI quotes them.</p>
<h3 style="font-size:17px">2. Tell AI who you are</h3>
<p>Add organisation markup and link your company profiles, so mentions of your name point back to you.</p>
<h3 style="font-size:17px">3. Add an llms.txt file</h3>
<p>It's a short text file that tells AI tools what you do and which pages matter most.</p>`);
