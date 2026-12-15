import tls from "node:tls";
import { isIP } from "node:net";
import { analyseHtml, type HtmlFacts } from "./html.js";

export type Severity = "critical" | "major" | "minor";

export interface Issue {
  id: string;
  severity: Severity;
  message: string;
  points: number;
}

export interface SiteReport {
  url: string;
  finalUrl: string | null;
  status: number | null;
  https: boolean;
  sslValidUntil: string | null;
  responseMs: number | null;
  facts: HtmlFacts | null;
  issues: Issue[];
  /** 0 = healthy, 100 = broken. Higher means a better lead. */
  score: number;
  verdict: "broken" | "outdated" | "ok";
  checkedAt: string;
}

const UA =
  "Mozilla/5.0 (compatible; Webseek/0.1; +https://github.com/JohnnyDolce/webseek) site health check";

interface FetchResult {
  ok: boolean;
  status: number | null;
  finalUrl: string | null;
  html: string;
  ms: number;
  error: string | null;
  errorCode: string | null;
}

async function get(url: string, timeoutMs: number): Promise<FetchResult> {
  const start = Date.now();
  let current = url;
  try {
    for (let hop = 0; hop < 8; hop++) {
      const res = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": UA, accept: "text/html,*/*;q=0.8", "accept-language": "et,en;q=0.8" },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location")!, current).toString();
        await res.body?.cancel();
        continue;
      }
      const html = await readCapped(res, 1_500_000);
      return { ok: true, status: res.status, finalUrl: current, html, ms: Date.now() - start, error: null, errorCode: null };
    }
    return { ok: false, status: null, finalUrl: current, html: "", ms: Date.now() - start, error: "too many redirects", errorCode: "REDIRECT_LOOP" };
  } catch (e: any) {
    const code = e?.cause?.code || e?.code || (e?.name === "TimeoutError" ? "TIMEOUT" : e?.name) || "ERROR";
    return { ok: false, status: null, finalUrl: null, html: "", ms: Date.now() - start, error: String(e?.cause?.message || e?.message), errorCode: code };
  }
}

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}

/** Read the TLS certificate without trusting it, so expired ones can be reported. */
function certInfo(host: string, port: number, timeoutMs: number): Promise<{ validTo: Date | null; authorized: boolean; error: string | null }> {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, ...(isIP(host) ? {} : { servername: host }), rejectUnauthorized: false, timeout: timeoutMs }, () => {
      const cert = sock.getPeerCertificate();
      resolve({
        validTo: cert?.valid_to ? new Date(cert.valid_to) : null,
        authorized: sock.authorized,
        error: sock.authorizationError ? String(sock.authorizationError) : null,
      });
      sock.end();
    });
    const fail = (err: string) => {
      resolve({ validTo: null, authorized: false, error: err });
      sock.destroy();
    };
    sock.on("error", (e: any) => fail(e.code || e.message));
    sock.on("timeout", () => fail("TIMEOUT"));
  });
}

const issue = (id: string, severity: Severity, points: number, message: string): Issue => ({ id, severity, points, message });

function describeError(code: string | null): string {
  switch (code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Domain does not resolve — it may have expired or lost its DNS";
    case "ECONNREFUSED":
      return "Server refuses connections";
    case "TIMEOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
    case "UND_ERR_HEADERS_TIMEOUT":
      return "Website did not respond in time";
    case "CERT_HAS_EXPIRED":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
      return `Website only works over HTTPS and its SSL certificate is broken (${code})`;
    case "REDIRECT_LOOP":
      return "Website is stuck in a redirect loop";
    default:
      return `Website could not be loaded (${code})`;
  }
}

export interface CheckOptions {
  timeoutMs?: number;
  now?: Date;
}

export async function checkWebsite(input: string, opts: CheckOptions = {}): Promise<SiteReport> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const now = opts.now ?? new Date();
  const raw = /^https?:\/\//i.test(input) ? input : `http://${input}`;
  const u = new URL(raw);
  const host = u.hostname;
  const hostPort = u.host; // keeps an explicit :port (useful for testing)
  const path = u.pathname;
  const tlsPort = u.protocol === "https:" && u.port ? Number(u.port) : 443;
  const issues: Issue[] = [];

  // Try HTTPS first, then plain HTTP.
  const [cert, viaHttps] = await Promise.all([
    certInfo(host, tlsPort, timeoutMs),
    get(`https://${hostPort}${path}`, timeoutMs),
  ]);
  let res = viaHttps;
  const httpUrl = `http://${u.protocol === "http:" ? hostPort : host}${path}`;
  if (!viaHttps.ok || (viaHttps.status ?? 0) >= 500) {
    const viaHttp = await get(httpUrl, timeoutMs);
    if (viaHttp.ok) res = viaHttp;
  }
  // Networks hiccup: retry once before calling a site down or erroring.
  if (!res.ok || (res.status ?? 0) >= 500) {
    await new Promise((r) => setTimeout(r, 1500));
    const again = await get(`https://${hostPort}${path}`, timeoutMs);
    const retry = again.ok && (again.status ?? 0) < 500 ? again : await get(httpUrl, timeoutMs);
    if (retry.ok && (!res.ok || (retry.status ?? 0) < (res.status ?? 999))) res = retry;
  }

  const finalHttps = !!res.finalUrl?.startsWith("https://");
  let facts: HtmlFacts | null = null;

  if (!res.ok) {
    issues.push(issue("unreachable", "critical", 100, describeError(res.errorCode)));
  } else {
    const st = res.status!;
    const maintenance = st >= 500 && res.html ? analyseHtml(res.html, now).parked : null;
    if (maintenance) issues.push(issue("placeholder", "critical", 85, `Site is in maintenance / coming-soon mode (HTTP ${st})`));
    else if (st >= 500) issues.push(issue("server_error", "critical", 90, `Server error (HTTP ${st})`));
    else if (st === 404 || st === 410) issues.push(issue("not_found", "critical", 80, `Home page not found (HTTP ${st})`));
    else if (st >= 400 && st !== 403 && st !== 401 && st !== 429)
      issues.push(issue("client_error", "critical", 70, `Home page returns HTTP ${st}`));
    else if (st === 403 || st === 401 || st === 429)
      issues.push(issue("blocked", "minor", 0, `Site blocked the check (HTTP ${st}) — verify by hand`));

    if (res.html && st < 400) {
      facts = analyseHtml(res.html, now);
      const year = now.getFullYear();
      if (facts.parked) issues.push(issue("placeholder", "critical", 85, `Not a real website: ${facts.parked}`));
      if (!facts.viewport) issues.push(issue("not_mobile", "major", 30, "Not mobile-friendly (no viewport tag)"));
      if (facts.usesFrameset) issues.push(issue("frameset", "major", 30, "Built with frames (1990s technique)"));
      if (facts.usesFlash) issues.push(issue("flash", "major", 30, "Uses Flash, which no browser runs any more"));
      if (facts.copyrightYear && facts.copyrightYear <= year - 5)
        issues.push(issue("stale_copyright", "major", 25, `Footer still says © ${facts.copyrightYear}`));
      else if (facts.copyrightYear && facts.copyrightYear <= year - 3)
        issues.push(issue("stale_copyright", "minor", 15, `Footer says © ${facts.copyrightYear}`));
      if (facts.wordpressVersion) {
        const major = Number(facts.wordpressVersion.split(".")[0]);
        if (major < 5) issues.push(issue("old_wordpress", "major", 25, `Very old WordPress ${facts.wordpressVersion} (security risk)`));
        else if (major < 6) issues.push(issue("old_wordpress", "minor", 15, `Outdated WordPress ${facts.wordpressVersion}`));
      }
      if (facts.jqueryVersion && facts.jqueryVersion.startsWith("1."))
        issues.push(issue("old_jquery", "minor", 10, `Old jQuery ${facts.jqueryVersion}`));
      if (!facts.title) issues.push(issue("no_title", "minor", 10, "Page has no title (bad for Google)"));
      if (!facts.metaDescription) issues.push(issue("no_description", "minor", 5, "No meta description (bad for Google)"));
    }
    if (res.ms > 5000) issues.push(issue("slow", "minor", 15, `Slow: ${(res.ms / 1000).toFixed(1)} s to load`));
  }

  // HTTPS / certificate
  if (res.ok) {
    if (cert.error === "CERT_HAS_EXPIRED" || (cert.validTo && cert.validTo < now))
      issues.push(issue("ssl_expired", "critical", 60, `SSL certificate expired${cert.validTo ? ` on ${cert.validTo.toISOString().slice(0, 10)}` : ""} — browsers show a warning`));
    else if (cert.validTo && cert.authorized === false && cert.error)
      issues.push(issue("ssl_invalid", "critical", 55, `SSL certificate is not valid (${cert.error}) — browsers show a warning`));
    else if (!finalHttps)
      issues.push(issue("no_https", "major", 35, "No HTTPS — browsers mark the site “Not secure”"));
    else if (cert.validTo && cert.validTo.getTime() - now.getTime() < 14 * 86400_000)
      issues.push(issue("ssl_expiring", "minor", 20, `SSL certificate expires ${cert.validTo.toISOString().slice(0, 10)}`));
  }

  const score = Math.min(100, issues.reduce((s, i) => s + i.points, 0));
  const verdict = issues.some((i) => i.severity === "critical") ? "broken" : score >= 30 ? "outdated" : "ok";

  return {
    url: raw,
    finalUrl: res.finalUrl,
    status: res.status,
    https: finalHttps,
    sslValidUntil: cert.validTo ? cert.validTo.toISOString().slice(0, 10) : null,
    responseMs: res.ok ? res.ms : null,
    facts,
    issues: issues.sort((a, b) => b.points - a.points),
    score,
    verdict,
    checkedAt: now.toISOString(),
  };
}
