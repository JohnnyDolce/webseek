import { homedir } from "node:os";
import { join } from "node:path";

/** Where Webseek keeps downloaded and processed data. Override with WEBSEEK_HOME. */
export const DATA_DIR = process.env.WEBSEEK_HOME || join(homedir(), ".webseek");
export const COMPANIES_FILE = join(DATA_DIR, "companies.ndjson");
export const META_FILE = join(DATA_DIR, "meta.json");

export const SOURCE_BASE = "https://avaandmed.ariregister.rik.ee/sites/default/files";
export const GENERAL_DATA_URL = `${SOURCE_BASE}/avaandmed/ettevotja_rekvisiidid__yldandmed.json.zip`;
/** Download page, scraped to find the current file names of the annual-report files. */
export const DOWNLOAD_PAGE = "https://avaandmed.ariregister.rik.ee/en/downloading-open-data";
