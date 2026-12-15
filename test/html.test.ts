import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseHtml } from "../src/check/html.js";

const now = new Date("2026-12-15");

test("modern page has no red flags", () => {
  const f = analyseHtml(
    `<html lang="et"><head><title>Kohvik</title><meta name="viewport" content="width=device-width">
     <meta name="description" content="Parim kohvik Tartus kesklinnas"></head>
     <body><h1>Tere</h1><p>Avatud iga päev 8–20.</p><footer>© 2026 Kohvik OÜ</footer></body></html>`,
    now,
  );
  assert.equal(f.viewport, true);
  assert.equal(f.metaDescription, true);
  assert.equal(f.copyrightYear, 2026);
  assert.equal(f.parked, null);
  assert.equal(f.lang, "et");
});

test("reads WordPress version from generator, not from jQuery ?ver=", () => {
  const html = `<head><meta name="generator" content="WordPress 5.2.1">
    <script src="/wp-includes/js/jquery/jquery.min.js?ver=3.7.1"></script></head><body>x</body>`;
  const f = analyseHtml(html, now);
  assert.equal(f.platform, "WordPress");
  assert.equal(f.wordpressVersion, "5.2.1");
  assert.equal(f.jqueryVersion, "3.7.1");
});

test("ignores ?ver= of jQuery when there is no generator", () => {
  const f = analyseHtml(`<head><script src="/wp-includes/js/jquery/jquery.js?ver=1.12.4"></script></head><body>Tere tulemast meie kodulehele</body>`, now);
  assert.equal(f.wordpressVersion, null);
  assert.equal(f.jqueryVersion, "1.12.4");
});

test("reads WordPress version from emoji script", () => {
  const f = analyseHtml(`<head><script src="/wp-includes/js/wp-emoji-release.min.js?ver=4.9.8"></script></head><body>Tere tulemast</body>`, now);
  assert.equal(f.wordpressVersion, "4.9.8");
});

test("ignores hashed ?ver= values instead of reading them as a version", () => {
  const f = analyseHtml(`<head><script src="/wp-includes/js/wp-emoji-release.min.js?ver=1d53ea2d63c70d05d06a745fb3ef2881"></script></head><body>Tere tulemast</body>`, now);
  assert.equal(f.wordpressVersion, null);
});

test("takes the latest year from a © range", () => {
  assert.equal(analyseHtml(`<body><p>Copyright © 2012–2019 Firma</p></body>`, now).copyrightYear, 2019);
  assert.equal(analyseHtml(`<body><p>&copy; 2015 Firma. Kõik õigused kaitstud.</p></body>`, now).copyrightYear, 2015);
});

test("detects placeholders in Estonian and English", () => {
  assert.equal(analyseHtml(`<body><h1>See domeen on müügil</h1></body>`, now).parked, "domain is for sale");
  assert.match(analyseHtml(`<body><h1>Kodulehekülg on ehitamisel</h1><p>Varsti näeme!</p></body>`, now).parked!, /placeholder/);
  assert.match(analyseHtml(`<html><head><title>Index of /</title></head><body><h1>Index of /</h1></body></html>`, now).parked!, /file listing/);
});

test("short page with an image is not called empty", () => {
  assert.equal(analyseHtml(`<body><img src="logo.png"></body>`, now).parked, null);
  assert.equal(analyseHtml(`<body></body>`, now).parked, "empty page");
});

test("detects Flash and framesets", () => {
  const f = analyseHtml(`<frameset><frame src="a.html"></frameset><embed src="intro.swf">`, now);
  assert.equal(f.usesFrameset, true);
  assert.equal(f.usesFlash, true);
});
