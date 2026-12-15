# Changelog

## 0.1.2 — 2026-12-15

- Fix: sites that hide their WordPress version behind a hash (`?ver=1d53ea2d…`) were reported as "WordPress 1"
- Fix: `webseek --version` printed the help text, and the version number was out of date; it now reads the real package version

## 0.1.0 — 2026-12-15

First release.

- MCP server with `find_leads`, `check_website`, `find_companies`, `company_lookup`, `update_data`, `data_status`
- CLI: `leads`, `check`, `company`, `update`, `status`, with CSV export
- Imports all active companies from the e-Business Register open data (bulk files, no API key needed), with employees and revenue from the latest annual report
- Website discovery from the register and from company email domains
- Checks: reachability, HTTP errors, parked/placeholder/maintenance pages, SSL expiry and validity, HTTPS, mobile viewport, © year, WordPress/jQuery versions, Flash, framesets, speed, title and description
