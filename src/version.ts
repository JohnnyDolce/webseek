import { readFileSync } from "node:fs";

/** Read from package.json so the CLI and MCP server always report the published version. */
export const VERSION: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
