import { checkWebsite, type SiteReport } from "./check/website.js";
import { findCompanies, matches, loadCompanies, websiteCandidates, type CompanyFilter } from "./data/store.js";
import type { Company } from "./data/types.js";

export type LeadType = "broken" | "outdated" | "no_website";

export interface Lead {
  type: LeadType;
  company: Pick<Company, "code" | "name" | "form" | "city" | "county" | "emtak" | "emtakText" | "employees" | "revenue" | "reportYear" | "emails" | "phones"> & { registerUrl: string };
  website: { url: string; source: "register" | "email_domain" } | null;
  /** Other matching companies that use the same website. */
  alsoUsedBy?: { code: string; name: string }[];
  score: number;
  problems: string[];
  report?: SiteReport;
}

export interface LeadOptions {
  types?: LeadType[];
  /** How many websites to check at most (each takes up to ~12 s, run in parallel). */
  maxChecks?: number;
  concurrency?: number;
  /** Max leads to return. */
  limit?: number;
  timeoutMs?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Bigger companies first: they are the ones that can pay for a new site. */
const weight = (c: Company) => (c.revenue ?? 0) + (c.employees ?? 0) * 20_000;

const summary = (c: Company): Lead["company"] => ({
  code: c.code,
  name: c.name,
  form: c.form,
  city: c.city,
  county: c.county,
  emtak: c.emtak,
  emtakText: c.emtakText,
  employees: c.employees,
  revenue: c.revenue,
  reportYear: c.reportYear,
  emails: c.emails,
  phones: c.phones,
  registerUrl: `https://ariregister.rik.ee/est/company/${c.code}`,
});

async function mapLimit<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>, tick?: () => void): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
        tick?.();
      }
    }),
  );
  return out;
}

export async function findLeads(filter: CompanyFilter, opts: LeadOptions = {}) {
  const types = opts.types ?? ["broken", "outdated"];
  const maxChecks = opts.maxChecks ?? 40;
  const limit = opts.limit ?? 25;
  const all = await loadCompanies();
  const pool = all.filter((c) => matches(c, filter)).sort((a, b) => weight(b) - weight(a));

  const leads: Lead[] = [];

  if (types.includes("no_website")) {
    for (const c of pool) {
      if (websiteCandidates(c).length || (!c.emails.length && !c.phones.length)) continue;
      leads.push({ type: "no_website", company: summary(c), website: null, score: 50, problems: ["No website found in the register or from a company email domain"] });
    }
  }

  let checked = 0;
  if (types.includes("broken") || types.includes("outdated")) {
    // One check per website: group companies that share a domain (pool is biggest-first).
    const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");
    const bySite = new Map<string, { c: Company; site: { url: string; source: "register" | "email_domain" }; others: Company[] }>();
    for (const c of pool) {
      const site = websiteCandidates(c)[0];
      if (!site) continue;
      const key = host(site.url);
      const hit = bySite.get(key);
      if (hit) hit.others.push(c);
      else bySite.set(key, { c, site, others: [] });
    }
    const targets = [...bySite.values()].slice(0, maxChecks);
    let done = 0;
    const reports = await mapLimit(
      targets,
      opts.concurrency ?? 6,
      ({ site }) => checkWebsite(site!.url, { timeoutMs: opts.timeoutMs }),
      () => opts.onProgress?.(++done, targets.length),
    );
    checked = targets.length;
    targets.forEach(({ c, site, others }, k) => {
      const r = reports[k];
      // A guessed domain that does not exist is not a broken site — the company just has none.
      if (site!.source === "email_domain" && r.issues.some((i) => i.id === "unreachable")) {
        if (types.includes("no_website"))
          leads.push({ type: "no_website", company: summary(c), website: null, score: 50, problems: ["Email domain has no working website"] });
        return;
      }
      if (r.verdict === "ok" || !types.includes(r.verdict)) return;
      leads.push({
        type: r.verdict,
        company: summary(c),
        website: site!,
        ...(others.length ? { alsoUsedBy: others.map((o) => ({ code: o.code, name: o.name })) } : {}),
        score: r.score,
        problems: r.issues.filter((i) => i.points > 0).map((i) => i.message),
        report: r,
      });
    });
  }

  const order: Record<LeadType, number> = { broken: 0, outdated: 1, no_website: 2 };
  leads.sort((a, b) => order[a.type] - order[b.type] || b.score - a.score || weight2(b) - weight2(a));
  return { matched: pool.length, checked, leads: leads.slice(0, limit), totalLeads: leads.length };
}

const weight2 = (l: Lead) => (l.company.revenue ?? 0) + (l.company.employees ?? 0) * 20_000;

export { findCompanies };
