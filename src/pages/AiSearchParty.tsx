import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import SEOHead from "@/components/SEOHead";
import { Link } from "react-router-dom";
import { useContactPopup } from "@/contexts/ContactPopupContext";
import { trackLead } from "@/lib/analytics";
import {
  checkDetails, liveEngine, savedRun,
  type CheckDetails, type Engine, type FieldErrors, type ReportAnswer, type SavedRun,
} from "@/lib/aiSearchParty";
import type { DemoScenario } from "@/lib/aiSearchPartyDemo";
import settings from "@/config/aiSearchParty.json";

type View =
  | { kind: "form" }
  | { kind: "waiting"; run: SavedRun }
  | { kind: "message"; title: string; text: string }
  | { kind: "report"; run: SavedRun; report: ReportAnswer };

const EMPTY: CheckDetails = { name: "", email: "", company: "", website: "", location: "India", consent: false, fax: "" };

// Seconds into a check. Everything before WRITING_FROM happens while the engine
// says "running", the rest once it says "writing". Correct these after the first
// full-size check.
const EXPECTED = 12 * 60;
const OVERDUE = 15 * 60;
const GIVE_UP = 30 * 60;
const WRITING_FROM = 380;
const STEPS: [string, number][] = [
  ["Reading your website", 0],
  ["Working out what buyers ask", 40],
  ["Asking ChatGPT and Gemini", 90],
  ["Asking Perplexity and Claude", 170],
  ["Checking Google AI Overviews", 250],
  ["Scoring your answers", 320],
  ["Working out why AI picks others", WRITING_FROM],
  ["Writing your report", 540],
];

const PARTS = [
  { name: "AI visibility", points: 50, text: "Do the engines name you or link to you?" },
  { name: "Answer-ready content", points: 20, text: "Does your site answer buyers' questions?" },
  { name: "Crawlability", points: 15, text: "Can AI read your site?" },
  { name: "Brand identity", points: 15, text: "Can AI tell it's really you?" },
];

const EXAMPLE = [
  ["ChatGPT", "Competitor A"],
  ["Gemini", "Competitor B"],
  ["Perplexity", "Competitor A"],
  ["Claude", "You"],
  ["Google AI Overviews", "Competitor C"],
];

const BANDS = [
  { name: "Invisible", range: "0 to 39" },
  { name: "Patchy", range: "40 to 69" },
  { name: "Visible", range: "70 to 100" },
];

const FONTS = [
  "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&family=Schibsted+Grotesk:wght@400;500;700&display=swap",
  "https://api.fontshare.com/v2/css?f[]=cabinet-grotesk@400,500,700,800&display=swap",
];

const reportPage = (html: string) => `<!doctype html><meta charset="utf-8"><base target="_blank">
${FONTS.map((href) => `<link rel="stylesheet" href="${href}">`).join("")}
<style>body{margin:0;display:flow-root;background:#fff;overflow-wrap:break-word}
*{font-family:'Cabinet Grotesk','Schibsted Grotesk',Arial,sans-serif!important}
h1,h2,h3{font-family:'Bricolage Grotesque',Arial,sans-serif!important;line-height:1.2}
a{color:#12100f}img{max-width:100%}</style>${html}`;

/** The report is an email, so it gets its own frame. No scripts can run in it. */
const ReportFrame = ({ html }: { html: string }) => {
  const ref = useRef<HTMLIFrameElement>(null);
  const fit = useCallback(() => {
    const frame = ref.current;
    const body = frame?.contentDocument?.body;
    if (body) frame.style.height = `${Math.ceil(body.getBoundingClientRect().height) + 24}px`;
  }, []);

  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [fit]);

  return (
    <iframe
      ref={ref}
      className="asp-frame"
      title="Your AI search report"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={reportPage(html)}
      onLoad={() => {
        fit();
        ref.current?.contentDocument?.fonts?.ready.then(fit);
      }}
    />
  );
};

const AiSearchParty = ({ forceDemo = false }: { forceDemo?: boolean }) => {
  const { openPopup } = useContactPopup();
  const [view, setView] = useState<View>({ kind: "form" });
  const [values, setValues] = useState<CheckDetails>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState({ seconds: 0, writing: false });
  const [demo, setDemo] = useState<{ scenario: DemoScenario; module: typeof import("@/lib/aiSearchPartyDemo") } | null>(null);
  const engine = useRef<Engine>(liveEngine);
  const panel = useRef<HTMLDivElement>(null);

  const bookCall = () => openPopup("ai-search-party");

  const wait = useCallback((run: SavedRun) => {
    setProgress({ seconds: 0, writing: false });
    setView({ kind: "waiting", run });
  }, []);

  // The page is built ahead of time, so the address bar and the saved check can
  // only be read once it has loaded.
  useEffect(() => {
    if (forceDemo || window.location.hash === "#demo") {
      import("@/lib/aiSearchPartyDemo").then((module) => {
        engine.current = module.demoEngine("normal");
        setDemo({ scenario: "normal", module });
        setValues(module.demoDetails);
      });
      return;
    }
    const linked = new URLSearchParams(window.location.search).get("run");
    const saved = savedRun.read();
    if (linked && linked !== saved?.id) wait({ id: linked });
    else if (saved) wait(saved);
  }, [forceDemo, wait]);

  // Ask for the report until there is an answer to show.
  const run = view.kind === "waiting" ? view.run : null;
  useEffect(() => {
    if (!run) return;
    const { report, pollMs, notFoundMs } = engine.current;
    const since = Date.now();
    let stopped = false;
    let timer = 0;

    const stop = (title: string, text: string, forget = true) => {
      if (forget) savedRun.clear();
      setView({ kind: "message", title, text });
    };

    const ask = async () => {
      const answer = await report(run.id);
      if (stopped) return;
      const here = Date.now() - since;
      const seconds = answer.seconds_since_start || Math.round(here / 1000);

      if (answer.status === "ready") return setView({ kind: "report", run, report: answer });
      // The email only goes to the person who started the check.
      if (answer.status === "failed") {
        return stop("Your report needs a second look", run.reused
          ? "Something went wrong with this one. Please start a new check."
          : "We have your details and will email it once it's fixed.");
      }
      if (answer.status === "not_found" && here > notFoundMs) {
        return stop("We couldn't find that check", "Please start a new one.");
      }
      // Kept in the browser, so coming back later still picks up the report.
      if (seconds > GIVE_UP) {
        return stop("This is taking too long", run.reused
          ? "Come back to this page in a while to see the report."
          : "We have your details and will email your report as soon as it's done.", false);
      }
      setProgress({ seconds, writing: answer.status === "writing" });
      timer = window.setTimeout(ask, pollMs);
    };
    ask();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [run]);

  // Bring each new screen into view, and tell screen readers about it.
  const lastKind = useRef(view.kind);
  useEffect(() => {
    if (lastKind.current === view.kind) return;
    lastKind.current = view.kind;
    panel.current?.focus({ preventScroll: true });
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panel.current?.scrollIntoView({ block: view.kind === "report" ? "start" : "nearest", behavior: still ? "auto" : "smooth" });
  }, [view.kind]);

  const set = (field: keyof CheckDetails, value: string | boolean) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setFormError("");
    const found = checkDetails(values);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) return (form.elements.namedItem(first) as HTMLElement | null)?.focus();

    setSending(true);
    try {
      const answer = await engine.current.start(values);
      if (!answer.ok) return setFormError(answer.error || "Something went wrong. Please try again.");
      if (answer.busy) {
        return setView({
          kind: "message",
          title: "We've hit today's limit",
          text: "We've saved your details and will email your report soon.",
        });
      }
      const next: SavedRun = { id: answer.run_id!, reused: answer.reused, message: answer.message };
      if (!demo) {
        savedRun.write(next);
        if (!answer.reused) trackLead("ai-search-party", "ai-search-party");
      }
      wait(next);
    } catch {
      setFormError("We couldn't reach our server. Please check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  const startAgain = () => {
    if (!demo) savedRun.clear();
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    setErrors({});
    setFormError("");
    setView({ kind: "form" });
  };

  const pickScenario = (scenario: DemoScenario) => {
    if (!demo) return;
    engine.current = demo.module.demoEngine(scenario);
    setDemo({ ...demo, scenario });
    startAgain();
  };

  const field = (name: "name" | "email" | "company" | "website", label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div className="asp-field">
      <label htmlFor={`asp-${name}`}>{label}</label>
      <input
        id={`asp-${name}`}
        name={name}
        value={values[name]}
        onChange={(e) => set(name, e.target.value)}
        aria-invalid={!!errors[name]}
        aria-describedby={errors[name] ? `asp-${name}-error` : undefined}
        {...props}
      />
      {errors[name] && <p className="asp-error" id={`asp-${name}-error`}>{errors[name]}</p>}
    </div>
  );

  const { seconds, writing } = progress;
  const clock = writing ? Math.max(seconds, WRITING_FROM) : Math.min(seconds, WRITING_FROM - 1);
  const step = STEPS.filter(([, from]) => clock >= from).length - 1;
  const percent = writing
    ? Math.min(96, (clock / EXPECTED) * 100)
    : Math.min(52, (seconds / EXPECTED) * 100);
  const overdue = seconds > OVERDUE;
  const reused = (view.kind === "waiting" || view.kind === "report") && view.run.reused;

  return (
    <div className="asp">
      <SEOHead
        title="AI Search Party: See if AI Search Recommends You"
        description="A free check for B2B companies. See if ChatGPT, Gemini, Perplexity, Claude and Google AI Overviews recommend you, who they pick instead, and what to fix."
        canonical="/ai-search-party"
        noindex={!settings.listed}
      />
      {FONTS.map((href) => <link key={href} rel="stylesheet" href={href} />)}

      {demo && (
        <div className="asp-demo">
          <span>Preview with sample data. Nothing is sent anywhere.</span>
          <label>
            Show me:{" "}
            <select value={demo.scenario} onChange={(e) => pickScenario(e.target.value as DemoScenario)}>
              {Object.entries(demo.module.demoScenarios).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
      )}

      <Nav variant="light" />

      <main>
        {view.kind === "report" ? (
          <section className="asp-wrap asp-report" ref={panel} tabIndex={-1} aria-label="Your report">
            {view.run.message && <p className="asp-note">{view.run.message}</p>}
            <div className="asp-report-head">
              <div>
                <p className="asp-name">AI Search Party</p>
                <h1>{view.report.brand || "Your report"}</h1>
                {!reused && <p className="asp-muted">We'll email you a copy too.</p>}
              </div>
              <button className="asp-btn" onClick={bookCall}>Book a call</button>
            </div>

            {typeof view.report.total_score === "number" ? (
              <div className="asp-score">
                <p className="asp-score-num"><strong>{view.report.total_score}</strong> out of 100</p>
                <div className="asp-scale">
                  <div className="asp-scale-pin" style={{ left: `${Math.min(100, Math.max(0, view.report.total_score))}%` }} aria-hidden="true" />
                  <ul>
                    {BANDS.map((b) => (
                      <li key={b.name} className={b.name === view.report.band ? "is-you" : undefined}>
                        <b>{b.name}</b><span>{b.range}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              view.report.band && <p className="asp-unscored">{view.report.band}</p>
            )}

            <div className="asp-paper"><ReportFrame html={view.report.report_html || ""} /></div>

            <div className="asp-report-foot">
              <h2>Want us to fix this with you?</h2>
              <p>Bring the report. We'll use 20 minutes to work out what's worth fixing first.</p>
              <div className="asp-btns">
                <button className="asp-btn" onClick={bookCall}>Book a call</button>
                <button className="asp-btn asp-btn--line" onClick={startAgain}>Start a new check</button>
              </div>
            </div>
          </section>
        ) : (
          <section className="asp-wrap asp-hero">
            <div className="asp-intro">
              <p className="asp-name">AI Search Party</p>
              <h1>Does AI recommend you, or your competitors?</h1>
              <p className="asp-lead">
                See if AI search recommends you. We ask five AI engines the questions your buyers ask, check your
                website, and tell you where you stand, who they pick instead and what to fix.
              </p>
              <ul className="asp-facts">
                <li>Free</li>
                <li>10 to 15 minutes</li>
                <li>20 questions, asked 3 times each</li>
              </ul>
            </div>

            <div className="asp-panel" ref={panel} tabIndex={-1}>
              {view.kind === "form" && (
                <form onSubmit={submit} noValidate>
                  <h2>Send out the search party</h2>
                  <div className="asp-row">
                    {field("name", "Your name", { type: "text", autoComplete: "name", maxLength: 100 })}
                    {field("email", "Work email", { type: "email", autoComplete: "email", maxLength: 200 })}
                  </div>
                  <div className="asp-row">
                    {field("company", "Company", { type: "text", autoComplete: "organization", maxLength: 120 })}
                    {field("website", "Website", { type: "text", inputMode: "url", autoComplete: "url", autoCapitalize: "none", spellCheck: false, placeholder: "yourcompany.com" })}
                  </div>
                  <div className="asp-field">
                    <label htmlFor="asp-location">Where your buyers are</label>
                    <input id="asp-location" name="location" type="text" maxLength={60} value={values.location} onChange={(e) => set("location", e.target.value)} />
                  </div>
                  <div className="asp-trap" aria-hidden="true">
                    <label htmlFor="asp-fax">Fax</label>
                    <input id="asp-fax" name="fax" type="text" tabIndex={-1} autoComplete="off" value={values.fax} onChange={(e) => set("fax", e.target.value)} />
                  </div>
                  <label className="asp-consent">
                    <input
                      name="consent"
                      type="checkbox"
                      checked={values.consent}
                      onChange={(e) => set("consent", e.target.checked)}
                      aria-invalid={!!errors.consent}
                      aria-describedby={errors.consent ? "asp-consent-error" : undefined}
                    />
                    <span>Email me my report, and it's fine for That Works Co to follow up about it.</span>
                  </label>
                  {errors.consent && <p className="asp-error" id="asp-consent-error">{errors.consent}</p>}
                  <button className="asp-btn asp-btn--wide" type="submit" disabled={sending}>
                    {sending ? "Starting..." : "Check my AI visibility"}
                  </button>
                  <p className="asp-error" role="alert">{formError}</p>
                  <p className="asp-small">See how we handle your details in our <Link to="/privacy">privacy policy</Link>.</p>
                </form>
              )}

              {view.kind === "waiting" && (
                <>
                  {view.run.message && <p className="asp-note">{view.run.message}</p>}
                  <h2>{overdue ? "Nearly there" : "We've sent a search party into ChatGPT, Gemini and Google to find your brand."}</h2>
                  <p>
                    {overdue ? "This one is taking longer than usual." : "This takes 10 to 15 minutes."}
                    {" "}You can close this page and come back to it in the same browser.
                    {!view.run.reused && " We'll email you a copy too."}
                  </p>
                  <div className="asp-bar" aria-hidden="true"><div style={{ width: `${percent}%` }} /></div>
                  <ol className="asp-steps">
                    {STEPS.map(([label], i) => (
                      <li key={label} className={i < step ? "is-done" : i === step ? "is-now" : undefined} aria-current={i === step ? "step" : undefined}>
                        <i aria-hidden="true" />{label}
                      </li>
                    ))}
                  </ol>
                  <p className="asp-sr" role="status">{STEPS[step][0]}</p>
                </>
              )}

              {view.kind === "message" && (
                <div role="status">
                  <h2>{view.title}</h2>
                  <p>{view.text}</p>
                  <button className="asp-btn" onClick={startAgain}>Start a new check</button>
                </div>
              )}
            </div>

            <figure className="asp-example">
              <figcaption>Example</figcaption>
              <p className="asp-example-q">"Which payroll software is best for a 200-person company?"</p>
              <dl>
                {EXAMPLE.map(([engineName, pick]) => (
                  <div key={engineName} className={pick === "You" ? "is-you" : undefined}><dt>{engineName}</dt><dd>{pick}</dd></div>
                ))}
              </dl>
              <p>One out of five picked you. The report shows you why.</p>
            </figure>
          </section>
        )}

        <section className="asp-wrap asp-section">
          <h2>What makes up the score</h2>
          <p className="asp-lead">Half of it is whether AI names you. The other half is whether your website makes that easy.</p>
          <ul className="asp-parts">
            {PARTS.map((p) => (
              <li key={p.name}>
                <span className="asp-points">{p.points}</span>
                <h3>{p.name}</h3>
                <p>{p.text}</p>
              </li>
            ))}
          </ul>
          <p className="asp-muted">AI answers change from week to week, so every check is a snapshot.</p>
        </section>

        {view.kind !== "report" && <section className="asp-wrap asp-section asp-after">
          <h2>What happens after</h2>
          <ol>
            <li>You get your score, who AI recommends instead, and what to fix.</li>
            {!reused && <li>We'll email you a copy too, so you can share it with your team.</li>}
            <li>If you'd like us to make the fixes, book a call. It takes 20 minutes.</li>
          </ol>
          <button className="asp-btn asp-btn--line" onClick={bookCall}>Book a call</button>
        </section>}
      </main>

      <Footer />
    </div>
  );
};

export default AiSearchParty;
