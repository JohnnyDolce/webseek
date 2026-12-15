/** A compact, active company record built from the e-Business Register open data. */
export interface Company {
  /** Registry code (registrikood), 8 digits. */
  code: string;
  name: string;
  /** Legal form short code, e.g. "OÜ", "AS", "FIE", "MTÜ". */
  form: string;
  /** Full normalised address. */
  address: string;
  /** County, e.g. "Harju maakond". */
  county: string;
  /** City / municipality, e.g. "Tallinn", "Tartu linn". */
  city: string;
  /** Main activity EMTAK code and description. */
  emtak: string;
  emtakText: string;
  /** Employees from the latest annual report, if any. */
  employees: number | null;
  /** Revenue (EUR) from the latest annual report, if any. */
  revenue: number | null;
  /** Year of the report the figures come from. */
  reportYear: number | null;
  /** Websites listed in the register. */
  websites: string[];
  emails: string[];
  phones: string[];
  /** Date first registered, YYYY-MM-DD. */
  registered: string;
}

export interface DataMeta {
  builtAt: string;
  source: string;
  companies: number;
  withWebsite: number;
}
