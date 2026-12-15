import { test } from "node:test";
import assert from "node:assert/strict";
import { normaliseUrl, splitCsv, toCompany } from "../src/data/update.js";
import { isFreeMail, matches, websiteCandidates } from "../src/data/store.js";

const raw = {
  ariregistri_kood: 12345678,
  nimi: "Vana Pagar OÜ",
  yldandmed: {
    staatus: "R",
    oiguslik_vorm: "OÜ",
    esmaregistreerimise_kpv: "05.06.2003",
    aadressid: [
      { ehak_nimetus: "Tartu linn, Tartu linn, Tartu maakond", aadress_ads__ads_normaliseeritud_taisaadress: "Tartu maakond, Tartu linn, Rüütli tn 1", lopp_kpv: null },
    ],
    teatatud_tegevusalad: [
      { emtak_kood: "47111", emtak_tekstina: "Old", on_pohitegevusala: true, lopp_kpv: "01.01.2020" },
      { emtak_kood: "10711", emtak_tekstina: "Leiva tootmine", on_pohitegevusala: true, lopp_kpv: null },
    ],
    info_majandusaasta_aruannetest: [{ tootajate_arv: "7" }],
    sidevahendid: [
      { liik: "EMAIL", sisu: "Info@VanaPagar.ee", lopp_kpv: null },
      { liik: "WWW", sisu: "www.vanapagar.ee", lopp_kpv: null },
      { liik: "MOB", sisu: "+372 5555555", lopp_kpv: null },
      { liik: "EMAIL", sisu: "old@vanapagar.ee", lopp_kpv: "01.01.2019" },
    ],
  },
};

test("builds a compact company from a register record", () => {
  const c = toCompany(raw, new Map([["12345678", { revenue: 250000, year: 2025 }]]))!;
  assert.equal(c.code, "12345678");
  assert.equal(c.city, "Tartu linn");
  assert.equal(c.county, "Tartu maakond");
  assert.equal(c.emtak, "10711");
  assert.equal(c.employees, 7);
  assert.equal(c.revenue, 250000);
  assert.deepEqual(c.websites, ["http://www.vanapagar.ee"]);
  assert.deepEqual(c.emails, ["info@vanapagar.ee"]);
  assert.equal(c.registered, "2003-06-05");
});

test("skips companies that are not active", () => {
  assert.equal(toCompany({ ...raw, yldandmed: { ...raw.yldandmed, staatus: "K" } }, new Map()), null);
});

test("filters by city, county, activity and size", () => {
  const c = toCompany(raw, new Map())!;
  assert.ok(matches(c, { city: "Tartu" }));
  assert.ok(matches(c, { county: "Tartumaa" }));
  assert.ok(!matches(c, { city: "Tallinn" }));
  assert.ok(matches(c, { emtak: ["107"] }));
  assert.ok(!matches(c, { emtak: ["56"] }));
  assert.ok(matches(c, { minEmployees: 5, query: "leiva" }));
  assert.ok(!matches(c, { minEmployees: 10 }));
});

test("guesses a website from a company email domain only", () => {
  const c = toCompany(raw, new Map())!;
  const noSite = { ...c, websites: [] };
  assert.deepEqual(websiteCandidates(noSite), [{ url: "http://vanapagar.ee", source: "email_domain" }]);
  assert.deepEqual(websiteCandidates({ ...noSite, emails: ["pagar@gmail.com", "x@hot.ee"] }), []);
  assert.ok(isFreeMail("someone@mail.ee"));
  assert.ok(!isFreeMail("info@vanapagar.ee"));
});

test("normalises register URLs", () => {
  assert.equal(normaliseUrl(" WWW.Firma.ee/ "), "http://www.firma.ee");
  assert.equal(normaliseUrl("https://firma.ee/et"), "https://firma.ee/et");
  assert.equal(normaliseUrl("info@firma.ee"), null);
  assert.equal(normaliseUrl("puudub"), null);
});

test("splits RIK CSV lines", () => {
  assert.deepEqual(splitCsv('1;"a;b";"say ""hi""";'), ["1", "a;b", 'say "hi"', ""]);
});
