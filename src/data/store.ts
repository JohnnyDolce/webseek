import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { COMPANIES_FILE, META_FILE } from "./paths.js";
import type { Company, DataMeta } from "./types.js";

let cache: Company[] | null = null;

export class NoDataError extends Error {
  constructor() {
    super(
      "No company data yet. Run `webseek update` once (downloads ~260 MB from the e-Business Register and takes a few minutes), or call the update_data tool.",
    );
  }
}

export function hasData() {
  return existsSync(COMPANIES_FILE);
}

export async function loadCompanies(): Promise<Company[]> {
  if (cache) return cache;
  if (!hasData()) throw new NoDataError();
  const list: Company[] = [];
  const rl = createInterface({ input: createReadStream(COMPANIES_FILE), crlfDelay: Infinity });
  for await (const line of rl) if (line) list.push(JSON.parse(line));
  cache = list;
  return list;
}

export function resetCache() {
  cache = null;
}

export async function loadMeta(): Promise<DataMeta | null> {
  try {
    return JSON.parse(await readFile(META_FILE, "utf8"));
  } catch {
    return null;
  }
}

/** Free or ISP mailbox domains: an address on these says nothing about a company website. */
const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.ee", "outlook.com", "live.com", "msn.com",
  "yahoo.com", "yahoo.co.uk", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me",
  "protonmail.com", "gmx.com", "gmx.de", "gmx.net", "web.de", "mail.ru", "yandex.ru", "yandex.com",
  "inbox.lv", "inbox.ru", "list.ru", "bk.ru", "zoho.com", "tutanota.com",
  "hot.ee", "mail.ee", "online.ee", "neti.ee", "solo.ee", "estpak.ee", "elion.ee", "starman.ee",
  "kodu.ee", "suhtlus.ee", "zone.ee", "hoiatus.ee", "post.ee", "ut.ee", "tlu.ee", "taltech.ee",
]);

export function isFreeMail(email: string) {
  const d = email.split("@")[1]?.toLowerCase() ?? "";
  return !d || FREE_MAIL.has(d) || /\.(edu|gov)(\.|$)/.test(d);
}

/** Websites for a company: the ones in the register, else one guessed from a company email domain. */
export function websiteCandidates(c: Company): { url: string; source: "register" | "email_domain" }[] {
  if (c.websites.length) return c.websites.map((url) => ({ url, source: "register" as const }));
  const domains = [...new Set(c.emails.filter((e) => !isFreeMail(e)).map((e) => e.split("@")[1]))];
  return domains.map((d) => ({ url: `http://${d}`, source: "email_domain" as const }));
}

export interface CompanyFilter {
  /** Free text matched against name and activity description. */
  query?: string;
  /** e.g. "Harju", "Tartu maakond". */
  county?: string;
  /** e.g. "Tallinn", "Tartu", "Pärnu". */
  city?: string;
  /** EMTAK code prefixes, e.g. ["56"] for food service, ["9602"] for hairdressing. */
  emtak?: string[];
  /** Legal forms, e.g. ["OÜ","AS"]. */
  forms?: string[];
  minEmployees?: number;
  maxEmployees?: number;
  minRevenue?: number;
  maxRevenue?: number;
  /** true: only with a website (register or email domain); false: only without. */
  hasWebsite?: boolean;
  /** Only companies with at least one email address. */
  hasEmail?: boolean;
}

const norm = (s: string) => s.toLocaleLowerCase("et").normalize("NFC");

/** County input like "Harju", "Harjumaa" or "harju maakond" -> "harju". */
const countyKey = (s: string) => norm(s).replace(/\s*maakond$/, "").replace(/maa$/, "").trim();

export function matches(c: Company, f: CompanyFilter): boolean {
  if (f.county && !norm(c.county).startsWith(countyKey(f.county))) return false;
  if (f.city) {
    const want = norm(f.city).replace(/\s+(linn|vald)$/, "");
    if (!norm(c.city).startsWith(want)) return false;
  }
  if (f.emtak?.length && !f.emtak.some((p) => c.emtak.startsWith(p.replace(/\D/g, "")))) return false;
  if (f.forms?.length && !f.forms.map(norm).includes(norm(c.form))) return false;
  if (f.minEmployees != null && (c.employees ?? -1) < f.minEmployees) return false;
  if (f.maxEmployees != null && c.employees != null && c.employees > f.maxEmployees) return false;
  if (f.minRevenue != null && (c.revenue ?? -1) < f.minRevenue) return false;
  if (f.maxRevenue != null && c.revenue != null && c.revenue > f.maxRevenue) return false;
  if (f.hasEmail && !c.emails.length) return false;
  if (f.hasWebsite != null && websiteCandidates(c).length > 0 !== f.hasWebsite) return false;
  if (f.query) {
    const q = norm(f.query);
    if (!norm(c.name).includes(q) && !norm(c.emtakText).includes(q)) return false;
  }
  return true;
}

export async function findCompanies(f: CompanyFilter, limit = 50) {
  const all = await loadCompanies();
  const hits: Company[] = [];
  let total = 0;
  for (const c of all) {
    if (!matches(c, f)) continue;
    total++;
    if (hits.length < limit) hits.push(c);
  }
  return { total, companies: hits };
}

export async function getCompany(codeOrName: string) {
  const all = await loadCompanies();
  const code = codeOrName.replace(/\D/g, "");
  if (code.length === 8) return all.find((c) => c.code === code) ?? null;
  const q = norm(codeOrName);
  return all.find((c) => norm(c.name) === q) ?? all.find((c) => norm(c.name).includes(q)) ?? null;
}
