import { createWriteStream } from "node:fs";
import { mkdir, rename, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import {
  COMPANIES_FILE,
  DATA_DIR,
  DOWNLOAD_PAGE,
  GENERAL_DATA_URL,
  META_FILE,
  SOURCE_BASE,
} from "./paths.js";
import type { Company, DataMeta } from "./types.js";

type Log = (msg: string) => void;

const RAW_DIR = join(DATA_DIR, "raw");

/** Download a URL to a file, skipping it if a same-day copy already exists. */
async function download(url: string, dest: string, log: Log): Promise<string> {
  try {
    const s = await stat(dest);
    if (Date.now() - s.mtimeMs < 20 * 3600 * 1000) {
      log(`Using cached ${dest}`);
      return dest;
    }
  } catch {
    /* not cached */
  }
  log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tmp));
  await rename(tmp, dest);
  return dest;
}

/** Find current file names of the monthly annual-report files on the download page. */
async function findReportFiles(): Promise<{ reports: string; revenue: string }> {
  const html = await (await fetch(DOWNLOAD_PAGE)).text();
  const links = [...html.matchAll(/href="([^"]+\.zip)"/g)].map((m) => m[1]);
  const pick = (needle: RegExp) => {
    const hit = links.find((l) => needle.test(l));
    if (!hit) throw new Error(`Could not find ${needle} on ${DOWNLOAD_PAGE}`);
    return hit.startsWith("http") ? hit : new URL(hit, DOWNLOAD_PAGE).toString();
  };
  return {
    reports: pick(/aruannete_yldandmed/),
    revenue: pick(/EMTAK_myygitulu/),
  };
}

/** Stream the single entry of a zip file as lines. */
async function* zipLines(zipPath: string): AsyncGenerator<string> {
  const zip = await new Promise<yauzl.ZipFile>((res, rej) =>
    yauzl.open(zipPath, { lazyEntries: true }, (e, z) => (e ? rej(e) : res(z!))),
  );
  const entry = await new Promise<yauzl.Entry>((res, rej) => {
    zip.once("entry", res);
    zip.once("error", rej);
    zip.readEntry();
  });
  const stream = await new Promise<Readable>((res, rej) =>
    zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s!))),
  );
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } finally {
    zip.close();
  }
}

/** Minimal CSV splitter for RIK's ";"-separated, optionally quoted files. */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ";") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

interface Financials {
  revenue: number | null;
  year: number;
}

/** Latest non-consolidated annual report revenue per registry code. */
async function buildFinancials(reportsZip: string, revenueZip: string, log: Log) {
  log("Reading annual report index…");
  // registry code -> { reportId, year }
  const latest = new Map<string, { id: string; year: number }>();
  let header = true;
  for await (const line of zipLines(reportsZip)) {
    if (header) {
      header = false;
      continue;
    }
    const f = splitCsv(line);
    const [id, , code, , , yearS, consolidated] = f;
    if (consolidated === "Jah") continue;
    const year = Number(yearS);
    const prev = latest.get(code);
    if (!prev || year > prev.year) latest.set(code, { id, year });
  }
  const wanted = new Map<string, number>(); // report id -> revenue
  for (const { id } of latest.values()) wanted.set(id, 0);

  log("Reading revenue by activity…");
  const seen = new Set<string>();
  header = true;
  for await (const line of zipLines(revenueZip)) {
    if (header) {
      header = false;
      continue;
    }
    const [id, , amount] = splitCsv(line);
    if (!wanted.has(id)) continue;
    seen.add(id);
    wanted.set(id, wanted.get(id)! + (Number(amount) || 0));
  }
  const out = new Map<string, Financials>();
  for (const [code, { id, year }] of latest) {
    out.set(code, { year, revenue: seen.has(id) ? Math.round(wanted.get(id)!) : null });
  }
  return out;
}

const isoDate = (d: string | null | undefined) => {
  const m = d?.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};

const current = <T extends { lopp_kpv?: string | null }>(arr: T[] | undefined) =>
  (arr || []).filter((x) => !x.lopp_kpv);

export function normaliseUrl(raw: string): string | null {
  let s = raw.trim().replace(/\s+/g, "");
  if (!s || s.includes("@")) return null;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    if (!u.hostname.includes(".")) return null;
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return null;
  }
}

/** Turn one raw register record into a compact Company, or null if not active. */
export function toCompany(raw: any, fin: Map<string, Financials>): Company | null {
  const y = raw.yldandmed || {};
  if (y.staatus !== "R") return null; // only companies "Registrisse kantud"
  const code = String(raw.ariregistri_kood);

  const addr = current<any>(y.aadressid).at(-1) || {};
  const parts = String(addr.ehak_nimetus || "")
    .split(",")
    .map((s: string) => s.trim())
    .filter(Boolean);

  const act =
    current<any>(y.teatatud_tegevusalad).find((a) => a.on_pohitegevusala) ||
    current<any>(y.teatatud_tegevusalad)[0];
  const rep = (y.info_majandusaasta_aruannetest || [])[0] || {};

  const contacts = current<any>(y.sidevahendid);
  const of = (kinds: string[]) =>
    [...new Set(contacts.filter((c) => kinds.includes(c.liik)).map((c) => String(c.sisu).trim()))];

  const f = fin.get(code);
  const emp = rep.tootajate_arv;
  return {
    code,
    name: raw.nimi,
    form: y.oiguslik_vorm || "",
    address: addr.aadress_ads__ads_normaliseeritud_taisaadress || [addr.tanav_maja_korter, ...parts].filter(Boolean).join(", "),
    county: parts.at(-1) || "",
    city: parts.at(-2) || "",
    emtak: act?.emtak_kood || rep.tegevusala_emtak_kood || "",
    emtakText: act?.emtak_tekstina || rep.tegevusala_emtak_tekstina || "",
    employees: emp != null && emp !== "" ? Number(emp) : null,
    revenue: f?.revenue ?? null,
    reportYear: f?.year ?? null,
    websites: of(["WWW"]).map(normaliseUrl).filter((u): u is string => !!u),
    emails: of(["EMAIL"]).map((e) => e.toLowerCase()),
    phones: of(["MOB", "TEL"]),
    registered: isoDate(y.esmaregistreerimise_kpv),
  };
}

/**
 * Stream the huge register JSON (≈4.6 GB unzipped) without loading it.
 * The file is pretty-printed with each company as a top-level array item
 * indented by 4 spaces, so objects can be cut out line by line.
 */
async function* registerRecords(zipPath: string): AsyncGenerator<any> {
  let buf: string[] = [];
  let inside = false;
  for await (const line of zipLines(zipPath)) {
    if (!inside) {
      if (line === "    {") {
        inside = true;
        buf = ["{"];
      }
      continue;
    }
    if (line === "    }" || line === "    },") {
      buf.push("}");
      inside = false;
      yield JSON.parse(buf.join("\n"));
      continue;
    }
    buf.push(line);
  }
}

export async function updateData(log: Log = console.error): Promise<DataMeta> {
  await mkdir(RAW_DIR, { recursive: true });
  const files = await findReportFiles();
  const [generalZip, reportsZip, revenueZip] = await Promise.all([
    download(GENERAL_DATA_URL, join(RAW_DIR, "yldandmed.json.zip"), log),
    download(files.reports, join(RAW_DIR, "aruanded.csv.zip"), log),
    download(files.revenue, join(RAW_DIR, "myygitulu.csv.zip"), log),
  ]);

  const fin = await buildFinancials(reportsZip, revenueZip, log);

  log("Processing the register (this takes a few minutes)…");
  const tmp = `${COMPANIES_FILE}.part`;
  const out = createWriteStream(tmp);
  let n = 0;
  let total = 0;
  let withWebsite = 0;
  for await (const raw of registerRecords(generalZip)) {
    total++;
    const c = toCompany(raw, fin);
    if (c) {
      n++;
      if (c.websites.length) withWebsite++;
      if (!out.write(JSON.stringify(c) + "\n")) await new Promise((r) => out.once("drain", r));
    }
    if (total % 50000 === 0) log(`  ${total} records read, ${n} active`);
  }
  await new Promise<void>((r) => out.end(r));
  await rename(tmp, COMPANIES_FILE);

  const meta: DataMeta = {
    builtAt: new Date().toISOString(),
    source: SOURCE_BASE,
    companies: n,
    withWebsite,
  };
  await writeFile(META_FILE, JSON.stringify(meta, null, 2));
  log(`Done: ${n} active companies (${withWebsite} list a website).`);
  return meta;
}

export { splitCsv };
