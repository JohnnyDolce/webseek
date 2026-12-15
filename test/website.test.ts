import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { checkWebsite } from "../src/check/website.js";

let server: http.Server;
let base = "";

const pages: Record<string, [number, string]> = {
  "/good": [200, `<html><head><title>Hea</title><meta name="viewport" content="width=device-width"><meta name="description" content="Korralik kodulehekülg"></head><body><h1>Tere tulemast</h1><p>Oleme avatud iga päev.</p><footer>© 2026</footer></body></html>`],
  "/old": [200, `<html><head><title>Vana</title><meta name="generator" content="WordPress 4.7"></head><body><h1>Tere tulemast</h1><footer>© 2014 Vana OÜ</footer></body></html>`],
  "/sale": [200, `<html><body><h1>This domain is for sale</h1></body></html>`],
  "/err": [500, "oops"],
};

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/moved") {
      res.writeHead(301, { location: "/old" });
      return res.end();
    }
    const [status, body] = pages[req.url!] ?? [404, "not found"];
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const now = new Date("2026-12-15");
const ids = (r: Awaited<ReturnType<typeof checkWebsite>>) => r.issues.map((i) => i.id);

test("healthy page only lacks HTTPS", async () => {
  const r = await checkWebsite(`${base}/good`, { now, timeoutMs: 3000 });
  assert.deepEqual(ids(r), ["no_https"]);
  assert.equal(r.verdict, "outdated");
});

test("old WordPress site is outdated, following redirects", async () => {
  const r = await checkWebsite(`${base}/moved`, { now, timeoutMs: 3000 });
  assert.ok(r.finalUrl?.endsWith("/old"));
  for (const id of ["not_mobile", "stale_copyright", "old_wordpress"]) assert.ok(ids(r).includes(id), id);
  assert.equal(r.verdict, "outdated");
});

test("for-sale page, 404 and 500 are broken", async () => {
  for (const path of ["/sale", "/missing", "/err"]) {
    const r = await checkWebsite(`${base}${path}`, { now, timeoutMs: 3000 });
    assert.equal(r.verdict, "broken", path);
  }
});

test("unresolvable domain is broken", async () => {
  const r = await checkWebsite("no-such-domain-webseek-test.invalid", { now, timeoutMs: 3000 });
  assert.equal(r.verdict, "broken");
  assert.equal(r.issues[0].id, "unreachable");
});
