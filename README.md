# Webseek
[![CI](https://github.com/JohnnyDolce/webseek/actions/workflows/ci.yml/badge.svg)](https://github.com/JohnnyDolce/webseek/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Find Estonian businesses whose websites are broken, outdated or missing.**

Webseek combines the free open data of the Estonian e-Business Register (Äriregister) with a live website health check. Ask it for "restaurants in Tartu with more than 5 staff" and it tells you which ones have a dead site, an expired SSL certificate, a "coming soon" page from 2019, no mobile layout, or no website at all. You also get their email, phone, size and revenue.

It works two ways:

- **MCP server**: use it from Claude, ChatGPT, Cursor or any MCP client, in plain language.
- **CLI**: run it in the terminal and export leads to CSV.

Built for web designers, agencies and freelancers looking for clients. It's also handy for anyone auditing a list of company websites.

```
$ webseek leads --city Tartu --emtak 56 --min-employees 5

BROKEN     100  Mahlabaarid OÜ (12265896) — Tartu linn
           Jookide serveerimine · 7 staff · €444k (2025)
           http://tirol.ee (from email)
           • Not a real website: bare file listing (no website installed)
           • Not mobile-friendly (no viewport tag)

BROKEN      80  Lunch Time & Catering OÜ (12607813) — Tartu linn
           Lepinguline toitlustusteenus · 11 staff · €479k (2025)
           http://www.lunchtime.ee
           • Home page not found (HTTP 404)
```

## What it checks

| Problem | Verdict |
|---|---|
| Domain doesn't resolve, server down, timeout, redirect loop | broken |
| HTTP 404 / 500, maintenance or "coming soon" mode | broken |
| Parked or for-sale domain, hosting placeholder, empty page, bare file listing | broken |
| Expired or invalid SSL certificate | broken |
| No HTTPS | outdated |
| Not mobile-friendly (no viewport) | outdated |
| © year in the footer 3+ years old | outdated |
| Old WordPress (< 6), old jQuery (1.x), Flash, framesets | outdated |
| Slow (> 5 s), missing title or meta description | minor |

Each site gets a **0–100 problem score**. Companies with no website at all (no address in the register and no company email domain) can be returned as `no_website` leads.

### Where the websites come from

Only about 6% of companies list a website in the register. Most list an email, though. When the email is on the company's own domain (`info@vanapagar.ee`, not `@gmail.com` or `@hot.ee`), Webseek checks that domain too. This raises coverage from about 21,000 to about 120,000 companies.

## Install

Requires Node.js 20+.

```bash
npm install -g @johnnydolce/webseek
webseek update      # one-time: downloads ~260 MB of register data, ~2 minutes
```

The data is stored in `~/.webseek` (set `WEBSEEK_HOME` to change this). Run `webseek update` again monthly; RIK refreshes the files regularly.

## Use with Claude, ChatGPT, Cursor…

**Claude Desktop / Claude Code**: add this to your MCP config:

```json
{
  "mcpServers": {
    "webseek": {
      "command": "npx",
      "args": ["-y", "@johnnydolce/webseek", "mcp"]
    }
  }
}
```

Claude Code one-liner: `claude mcp add webseek -- npx -y @johnnydolce/webseek mcp`

Then just ask:

> Find hair salons in Pärnu with a broken or outdated website.
> Which hotels in Harju county with over €500k revenue have no website?
> Check kohvikmoon.ee and tell me what's wrong with it.

If you haven't run `webseek update`, the assistant will call the `update_data` tool first.

### Tools

| Tool | What it does |
|---|---|
| `find_leads` | Filter companies, check their sites live (biggest first), return broken/outdated/missing ones with contacts |
| `check_website` | Full audit of one URL |
| `find_companies` | Search the register by area, activity, size and revenue |
| `company_lookup` | One company by registry code or name |
| `update_data` | Download fresh register data |
| `data_status` | When the data was last updated |

## CLI

```bash
webseek leads --county Harju --query restoran --min-revenue 200000 --csv leads.csv
webseek leads --city Tallinn --emtak 9602 --types no_website --limit 50
webseek check example.ee
webseek company 10000018
```

| Option | |
|---|---|
| `--city`, `--county` | e.g. `Tartu`, `Harju` |
| `--query` | text in the name or activity (Estonian works best: `juuksur`, `hambaravi`, `ehitus`) |
| `--emtak` | activity code prefixes, comma-separated |
| `--forms` | `OÜ,AS,FIE,MTÜ` |
| `--min-employees`, `--max-employees`, `--min-revenue`, `--max-revenue` | from the latest annual report |
| `--types` | `broken,outdated,no_website` (default `broken,outdated`) |
| `--max-checks` | websites to check live (default 50) |
| `--csv <file>` | export every lead (opens in Excel / Google Sheets) |
| `--json` | machine-readable output |

### Handy EMTAK codes

| Code | Activity |
|---|---|
| `56` | Restaurants, cafés, bars, catering |
| `55` | Hotels and accommodation |
| `9602` / `9621` | Hairdressers and beauty (EMTAK 2008 / 2025) |
| `8623` | Dentists |
| `4332`, `4333`, `4334` | Joinery, flooring, painting |
| `68` | Real estate |
| `7111` | Architects |
| `9313` | Gyms |

The full list is at [emtak.rik.ee](https://emtak.rik.ee).

## Use as a library

```ts
import { findLeads } from "@johnnydolce/webseek";
const { leads } = await findLeads({ city: "Tartu", emtak: ["56"] }, { maxChecks: 30 });
```

## Data, privacy and good manners

- Company data comes from the [e-Business Register open data](https://avaandmed.ariregister.rik.ee/en) published by RIK under CC BY 4.0. It's the bulk files, so no API key or contract is needed. Only companies with status "registered" are included.
- The open data includes contact details entered by companies themselves. Under GDPR, sole traders (FIE) count as people. If you contact them, use the business purpose and offer an easy opt-out. Estonian law (Elektroonilise side seadus § 103¹) requires prior consent before sending marketing email to *natural persons*, so be especially careful with FIE addresses. Business addresses of legal persons are less restricted, but always include an opt-out.
- The website check makes **one** normal page request per site (plus an HTTPS/TLS handshake), identifies itself as `Webseek`, and runs at most 6 checks in parallel. Please keep it that way.
- Automated checks can be wrong: a site might block bots or be down for a moment. Always look at a site yourself before telling its owner it's broken.

## Roadmap

- [ ] Lighthouse-style performance score
- [ ] Detect a missing cookie banner or privacy policy
- [ ] Find a website by searching the company name, not just the email domain
- [ ] Cache check results between runs
- [ ] Latvia and Lithuania registers

Ideas and pull requests are welcome. Open an issue first for anything big.

## Development

```bash
git clone https://github.com/JohnnyDolce/webseek && cd webseek
npm install
npm run dev -- leads --city Tartu --emtak 56   # run from source
npm test
npm run build
```

## License

MIT © JohnnyDolce. Register data © RIK, CC BY 4.0.
