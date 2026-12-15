/** Pure HTML analysis — no network. Kept separate so it is easy to test. */

export interface HtmlFacts {
  title: string | null;
  metaDescription: boolean;
  viewport: boolean;
  generator: string | null;
  platform: string | null;
  wordpressVersion: string | null;
  jqueryVersion: string | null;
  copyrightYear: number | null;
  parked: string | null;
  usesFlash: boolean;
  usesFrameset: boolean;
  lang: string | null;
}

const PARKED_PATTERNS: [RegExp, string][] = [
  [/this domain (name )?(is|may be) for sale|buy this domain|domain for sale|domeen on müügil|see domeen on müüa/i, "domain is for sale"],
  [/parked (free|domain)|domain parking|parkimisleht|sedoparking|parklogic|bodis\.com/i, "parked domain"],
  [/plugins\/coming-soon\/|seedprod|under construction|coming soon|maintenance mode|website is being built|lehekülg on ehitamisel|leht on valmimisel|kodulehekülg on ehitamisel|varsti tulekul|tulekul peagi/i, "placeholder / under construction"],
  [/<title>\s*index of \//i, "bare file listing (no website installed)"],
  [/default web site page|apache2 (ubuntu|debian) default page|welcome to nginx!|it works!<\/h1>/i, "server default page"],
  [/account (has been )?suspended|this account has been suspended|konto on peatatud/i, "hosting account suspended"],
  [/veebimajutus\.ee.{0,80}(domeen|majutus)|zone\.ee.{0,40}(kodulehe|domeen) on/i, "hosting provider placeholder"],
];

const first = (re: RegExp, s: string) => s.match(re)?.[1]?.trim() ?? null;

export function analyseHtml(html: string, now = new Date()): HtmlFacts {
  const head = html.slice(0, 200_000);
  const lower = head.toLowerCase();

  const generator = first(/<meta[^>]+name=["']generator["'][^>]*content=["']([^"']+)["']/i, head)
    ?? first(/<meta[^>]+content=["']([^"']+)["'][^>]*name=["']generator["']/i, head);

  // A real version looks like 5.2 or 6.4.1 — not a cache-busting hash such as ?ver=1d53ea2d…
  const VER = String.raw`(\d+\.\d+(?:\.\d+)?)(?![\w.])`;
  let wordpressVersion = generator?.match(new RegExp(`wordpress\\s*${VER}`, "i"))?.[1] ?? null;
  if (!wordpressVersion) {
    // Only assets whose ?ver= is the WordPress core version (not jQuery or plugin versions)
    const m =
      head.match(new RegExp(String.raw`wp-emoji-release\.min\.js\?ver=` + VER, "i")) ??
      head.match(new RegExp(String.raw`wp-includes/css/dist/block-library/style(?:\.min)?\.css\?ver=` + VER, "i")) ??
      head.match(new RegExp(String.raw`wp-includes/js/wp-embed(?:\.min)?\.js\?ver=` + VER, "i"));
    if (m) wordpressVersion = m[1];
  }

  const jq =
    head.match(/jquery[-.]?(\d+\.\d+(?:\.\d+)?)(?:\.min)?\.js/i)?.[1] ??
    head.match(/jquery(?:\.min)?\.js\?ver=(\d+\.\d+(?:\.\d+)?)/i)?.[1] ??
    null;

  let platform: string | null = null;
  if (/wp-content|wp-includes/i.test(head) || /wordpress/i.test(generator ?? "")) platform = "WordPress";
  else if (/joomla/i.test(generator ?? "") || /\/media\/jui\//i.test(head)) platform = "Joomla";
  else if (/drupal/i.test(generator ?? "") || /drupal-settings-json|sites\/default\/files/i.test(head)) platform = "Drupal";
  else if (/static\.wixstatic\.com|wix\.com/i.test(head)) platform = "Wix";
  else if (/squarespace/i.test(head)) platform = "Squarespace";
  else if (/webnode/i.test(head)) platform = "Webnode";
  else if (/shopify/i.test(head)) platform = "Shopify";
  else if (/voog/i.test(generator ?? "") || /voog\.com|edicy/i.test(head)) platform = "Voog";
  else if (/tilda/i.test(head)) platform = "Tilda";
  else if (generator) platform = generator.split(/\s/)[0];

  // Most recent plausible copyright year
  let copyrightYear: number | null = null;
  const text = html.slice(-120_000);
  for (const m of text.matchAll(/(?:©|&copy;|&#169;|copyright|\(c\))\s*(?:[^<\d]{0,40})?((?:19|20)\d{2})(?:\s*[-–—]\s*((?:19|20)\d{2}))?/gi)) {
    const y = Math.max(Number(m[1]), m[2] ? Number(m[2]) : 0);
    if (y <= now.getFullYear() + 1 && (!copyrightYear || y > copyrightYear)) copyrightYear = y;
  }

  let parked: string | null = null;
  const visible = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").slice(0, 60_000);
  for (const [re, label] of PARKED_PATTERNS) {
    if (re.test(visible) || re.test(head.slice(0, 5000))) {
      parked = label;
      break;
    }
  }
  // A tiny page with almost no text is usually a placeholder too
  const body = visible.replace(/^[\s\S]*?<body[^>]*>/i, "");
  const textLen = body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
  const hasMedia = /<(img|svg|video|iframe|canvas|picture)\b/i.test(body);
  if (!parked && textLen < 25 && !hasMedia && !/<script/i.test(html) && !/http-equiv=["']refresh/i.test(head)) {
    parked = "empty page";
  }

  const title = first(/<title[^>]*>([\s\S]*?)<\/title>/i, head);
  return {
    title: title ? title.replace(/\s+/g, " ").slice(0, 200) : null,
    metaDescription: /<meta[^>]+name=["']description["'][^>]*content=["'][^"']{10,}/i.test(head) ||
      /<meta[^>]+content=["'][^"']{10,}["'][^>]*name=["']description["']/i.test(head),
    viewport: /<meta[^>]+name=["']viewport["']/i.test(head),
    generator,
    platform,
    wordpressVersion,
    jqueryVersion: jq,
    copyrightYear,
    parked,
    usesFlash: /\.swf["'?]|application\/x-shockwave-flash/i.test(lower),
    usesFrameset: /<frameset/i.test(lower),
    lang: first(/<html[^>]*\blang=["']([^"']+)["']/i, head),
  };
}
