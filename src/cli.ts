#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { checkWebsite } from "./check/website.js";
import { getCompany, hasData, loadMeta, websiteCandidates } from "./data/store.js";
import { updateData } from "./data/update.js";
import { findLeads, type Lead, type LeadType } from "./leads.js";
import { startMcp } from "./mcp.js";
import { VERSION } from "./version.js";

const HELP = `Webseek ${VERSION} — find Estonian businesses with broken, outdated or missing websites.

Usage:
  webseek mcp                       Start the MCP server (for Claude, Cursor, ChatGPT…)
  webseek update                    Download the latest e-Business Register open data
  webseek status                    Show data status
  webseek check <url>               Audit one website
  webseek company <code|name>       Look up a company
  webseek leads [filters]           Find leads

Lead filters:
  --city <name>          e.g. Tartu
  --county <name>        e.g. Harju
  --query <text>         name or activity text, e.g. restoran
  --emtak <codes>        activity code prefixes, comma-separated, e.g. 56,9602
  --forms <list>         e.g. OÜ,AS
  --min-employees <n>    --max-employees <n>
  --min-revenue <eur>    --max-revenue <eur>
  --types <list>         broken,outdated,no_website (default broken,outdated)
  --max-checks <n>       websites to check live (default 50)
  --limit <n>            leads to show (default 30)
  --csv <file>           also write all leads to a CSV file
  --json                 print JSON instead of a table
`;

function parseArgs(argv: string[]) {
  const pos: string[] = [];
  const opt: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) opt[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) opt[k] = argv[++i];
      else opt[k] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}

const num = (v: unknown) => (typeof v === "string" && v !== "" ? Number(v) : undefined);
const list = (v: unknown) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
const eur = (n: number | null) => (n == null ? "" : n >= 1e6 ? `€${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `€${Math.round(n / 1e3)}k` : `€${n}`);

function csvCell(v: unknown) {
  const s = v == null ? "" : Array.isArray(v) ? v.join(" ") : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(leads: Lead[]) {
  const head = ["type", "score", "name", "registry_code", "city", "activity", "employees", "revenue_eur", "report_year", "website", "website_source", "platform", "problems", "emails", "phones", "register_url", "also_used_by"];
  const rows = leads.map((l) => [
    l.type, l.score, l.company.name, l.company.code, l.company.city, l.company.emtakText, l.company.employees, l.company.revenue, l.company.reportYear,
    l.website?.url, l.website?.source, l.report?.facts?.platform, l.problems.join(" | "), l.company.emails, l.company.phones, l.company.registerUrl, l.alsoUsedBy?.map((o) => o.name),
  ]);
  return "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

async function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];

  if (opt.version || opt.v || cmd === "version") return console.log(VERSION);
  if (!cmd || opt.help || cmd === "help") return console.log(HELP);

  switch (cmd) {
    case "mcp":
      return startMcp();
    case "update":
      await updateData((m) => console.error(m));
      return;
    case "status":
      return console.log(hasData() ? await loadMeta() : "No data yet. Run: webseek update");
    case "check": {
      if (!pos[1]) throw new Error("Usage: webseek check <url>");
      const r = await checkWebsite(pos[1]);
      if (opt.json) return console.log(JSON.stringify(r, null, 2));
      console.log(`${r.finalUrl ?? r.url}  →  ${r.verdict.toUpperCase()} (score ${r.score}/100)`);
      if (r.facts?.platform) console.log(`Platform: ${r.facts.platform}${r.facts.wordpressVersion ? " " + r.facts.wordpressVersion : ""}`);
      for (const i of r.issues) console.log(`  [${i.severity}] ${i.message}`);
      if (!r.issues.length) console.log("  No problems found.");
      return;
    }
    case "company": {
      const c = await getCompany(pos.slice(1).join(" "));
      if (!c) return console.log("No matching active company.");
      return console.log(JSON.stringify({ ...c, websiteCandidates: websiteCandidates(c) }, null, 2));
    }
    case "leads": {
      const types = (list(opt.types) as LeadType[] | undefined) ?? ["broken", "outdated"];
      const r = await findLeads(
        {
          city: opt.city as string, county: opt.county as string, query: opt.query as string,
          emtak: list(opt.emtak), forms: list(opt.forms),
          minEmployees: num(opt["min-employees"]), maxEmployees: num(opt["max-employees"]),
          minRevenue: num(opt["min-revenue"]), maxRevenue: num(opt["max-revenue"]),
        },
        {
          types,
          maxChecks: num(opt["max-checks"]) ?? 50,
          limit: 10_000,
          onProgress: process.stderr.isTTY ? (d, t) => process.stderr.write(`\rChecking websites ${d}/${t}…`) : undefined,
        },
      );
      if (process.stderr.isTTY) process.stderr.write("\n");
      if (opt.csv) {
        await writeFile(opt.csv as string, toCsv(r.leads));
        console.error(`Wrote ${r.leads.length} leads to ${opt.csv}`);
      }
      const show = r.leads.slice(0, num(opt.limit) ?? 30);
      if (opt.json) return console.log(JSON.stringify({ ...r, leads: show }, null, 2));
      console.log(`${r.matched} companies matched, ${r.checked} websites checked, ${r.totalLeads} leads.\n`);
      for (const l of show) {
        const c = l.company;
        console.log(`${l.type.toUpperCase().padEnd(10)} ${String(l.score).padStart(3)}  ${c.name} (${c.code}) — ${c.city}`);
        console.log(`           ${c.emtakText}${c.employees != null ? ` · ${c.employees} staff` : ""}${c.revenue ? ` · ${eur(c.revenue)} (${c.reportYear})` : ""}`);
        if (l.website) console.log(`           ${l.website.url}${l.website.source === "email_domain" ? " (from email)" : ""}`);
        if (l.alsoUsedBy?.length) console.log(`           also used by: ${l.alsoUsedBy.map((o) => o.name).join(", ")}`);
        for (const p of l.problems.slice(0, 4)) console.log(`           • ${p}`);
        const contact = [c.emails[0], c.phones[0]].filter(Boolean).join("  ");
        if (contact) console.log(`           ${contact}`);
        console.log();
      }
      return;
    }
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
