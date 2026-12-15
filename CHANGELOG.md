# Changelog

## 0.1.0 — 2026-12-15

First release.

- MCP server with `find_leads`, `check_website`, `find_companies`, `company_lookup`, `update_data`, `data_status`
- CLI: `leads`, `check`, `company`, `update`, `status`, with CSV export
- Imports all active companies from the e-Business Register open data (bulk files, no API key needed), with employees and revenue from the latest annual report
- Website discovery from the register and from company email domains
- Checks: reachability, HTTP errors, parked/placeholder/maintenance pages, SSL expiry and validity, HTTPS, mobile viewport, © year, WordPress/jQuery versions, Flash, framesets, speed, title and description
