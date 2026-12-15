import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { checkWebsite } from "./check/website.js";
import { findCompanies, getCompany, hasData, loadMeta, resetCache, websiteCandidates } from "./data/store.js";
import { updateData } from "./data/update.js";
import { findLeads } from "./leads.js";
import { VERSION } from "./version.js";

const text = (data: unknown) => ({ content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 1) }] });
const fail = (e: unknown) => ({ ...text(`Error: ${e instanceof Error ? e.message : String(e)}`), isError: true });

const filterShape = {
  county: z.string().optional().describe('County, e.g. "Harju", "Tartu", "Pärnu" (maakond)'),
  city: z.string().optional().describe('City or municipality, e.g. "Tallinn", "Tartu", "Viljandi"'),
  query: z.string().optional().describe("Free text matched against company name and main activity (Estonian activity names work best, e.g. 'juuksur', 'restoran', 'hambaravi')"),
  emtak: z.array(z.string()).optional().describe('EMTAK/NACE activity code prefixes, e.g. ["56"] restaurants & cafés, ["9602"] hairdressers & beauty, ["8623"] dentists, ["55"] accommodation, ["4332"] joinery, ["68"] real estate'),
  forms: z.array(z.string()).optional().describe('Legal forms, e.g. ["OÜ","AS","FIE","MTÜ"]'),
  min_employees: z.number().int().optional(),
  max_employees: z.number().int().optional(),
  min_revenue: z.number().optional().describe("Minimum yearly revenue in EUR from the latest annual report"),
  max_revenue: z.number().optional(),
};

const toFilter = (a: any) => ({
  county: a.county,
  city: a.city,
  query: a.query,
  emtak: a.emtak,
  forms: a.forms,
  minEmployees: a.min_employees,
  maxEmployees: a.max_employees,
  minRevenue: a.min_revenue,
  maxRevenue: a.max_revenue,
});

export async function startMcp() {
  const server = new McpServer(
    { name: "webseek", version: VERSION },
    {
      instructions:
        "Webseek finds Estonian companies (from the e-Business Register open data) whose websites are broken, outdated or missing, so a web designer can offer them help. " +
        "Use find_leads for prospecting, check_website to audit one site, find_companies and company_lookup for register data. " +
        "If a tool says there is no data yet, call update_data once (takes a few minutes).",
    },
  );

  server.registerTool(
    "find_leads",
    {
      title: "Find website leads",
      description:
        "Find active Estonian companies matching filters whose website is broken (down, parked, SSL errors, 404), outdated (not mobile-friendly, old WordPress, stale © year, no HTTPS) or missing. " +
        "Checks websites live, biggest companies first, so keep max_checks modest. Returns contacts and the problems found.",
      inputSchema: {
        ...filterShape,
        types: z.array(z.enum(["broken", "outdated", "no_website"])).optional().describe('Lead types to return. Default ["broken","outdated"]'),
        max_checks: z.number().int().min(1).max(150).optional().describe("How many websites to check live (default 30)"),
        limit: z.number().int().min(1).max(100).optional().describe("Max leads to return (default 20)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) => {
      try {
        const r = await findLeads(toFilter(a), { types: a.types, maxChecks: a.max_checks ?? 30, limit: a.limit ?? 20 });
        return text({
          matched_companies: r.matched,
          websites_checked: r.checked,
          leads_found: r.totalLeads,
          leads: r.leads.map(({ report, ...l }) => ({ ...l, platform: report?.facts?.platform ?? null })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "check_website",
    {
      title: "Check a website",
      description: "Audit one website: reachability, HTTP status, HTTPS and SSL certificate, mobile-friendliness, platform and WordPress/jQuery versions, © year, placeholder/parked pages, title and meta description. Returns a 0–100 problem score.",
      inputSchema: { url: z.string().describe("Domain or URL, e.g. example.ee") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }) => {
      try {
        return text(await checkWebsite(url));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "find_companies",
    {
      title: "Find companies",
      description: "Search active companies in the Estonian e-Business Register open data by area, activity, size and revenue. No live website checks.",
      inputSchema: {
        ...filterShape,
        has_website: z.boolean().optional().describe("true: only with a known website; false: only without"),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const r = await findCompanies({ ...toFilter(a), hasWebsite: a.has_website }, a.limit ?? 30);
        return text({ total: r.total, companies: r.companies.map((c) => ({ ...c, websiteCandidates: websiteCandidates(c) })) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "company_lookup",
    {
      title: "Look up a company",
      description: "Get one company from the e-Business Register open data by 8-digit registry code or by name.",
      inputSchema: { code_or_name: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ code_or_name }) => {
      try {
        const c = await getCompany(code_or_name);
        return c ? text({ ...c, websiteCandidates: websiteCandidates(c), registerUrl: `https://ariregister.rik.ee/est/company/${c.code}` }) : text("No matching active company.");
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "update_data",
    {
      title: "Download register data",
      description: "Download and process the latest e-Business Register open data (~260 MB download, a few minutes). Needed once before the other tools work; re-run monthly for fresh data.",
      inputSchema: {},
      annotations: { openWorldHint: true },
    },
    async () => {
      try {
        const meta = await updateData(() => {});
        resetCache();
        return text(meta);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "data_status",
    {
      title: "Data status",
      description: "Show whether register data is downloaded and how old it is.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => text(hasData() ? await loadMeta() : "No data yet — call update_data."),
  );

  await server.connect(new StdioServerTransport());
}
