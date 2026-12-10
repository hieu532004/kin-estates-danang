const { DANANG_SEO_AREAS, DANANG_SEO_BUILDINGS, PROPERTY_TYPE_LANDINGS, SEO_GUIDE_ARTICLES, NON_DEFAULT_LANGS } = require("./seoData");
const { filterApartmentsForPropLanding } = require("./seoService");

const DEFAULT_ORIGIN = "https://www.kinestatesdanang.com";
const INDEXNOW_KEY = process.env.INDEXNOW_KEY || "a8f4c291e7b04d6392c5f18e7a3b40d9";

function isSearchPingDisabled() {
  return (
    process.env.NODE_ENV === "test" ||
    String(process.env.PUBLIC_SITE_URL || "").includes(".invalid") ||
    String(process.env.TELEGRAM_WEBHOOK_URL || "").includes(".invalid")
  );
}

function getEffectiveOrigin() {
  const env = String(process.env.PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
  if (env && /^https:\/\//i.test(env) && !env.includes(".invalid") && !env.includes("localhost")) {
    return env;
  }
  return DEFAULT_ORIGIN;
}

const CORE_DISTRICT_AND_HOTSPOT_SLUGS = new Set([
  "ngu-hanh-son",
  "son-tra",
  "hai-chau",
  "thanh-khe",
  "lien-chieu",
  "hoa-xuan",
  "an-thuong",
  "bien-my-khe",
  "ven-song-han",
  "my-an"
]);

const CORE_PILLAR_GUIDE_SLUGS = new Set([
  "gia-thue-can-ho-da-nang-2026",
  "so-sanh-khu-vuc-thue-nha-da-nang",
  "kinh-nghiem-thue-biet-thu-nha-nguyen-can-da-nang",
  "huong-dan-thue-can-ho-da-nang-cho-nguoi-nuoc-ngoai",
  "mua-ban-dau-tu-can-ho-da-nang-2026",
  "chi-phi-song-dien-nuoc-evn-da-nang"
]);

function buildCoreSeoUrlList(apartments = [], origin = getEffectiveOrigin()) {
  const urls = new Set([
    `${origin}/`,
    `${origin}/apartments`,
    `${origin}/areas`,
    `${origin}/guides`,
    `${origin}/how-to-rent`,
    `${origin}/about`,
    `${origin}/sitemap.xml`,
    `${origin}/image-sitemap.xml`,
    `${origin}/rss.xml`,
    `${origin}/llms.txt`
  ]);

  for (const lang of NON_DEFAULT_LANGS) {
    urls.add(`${origin}/${lang}`);
    urls.add(`${origin}/${lang}/apartments`);
  }
  for (const prop of PROPERTY_TYPE_LANDINGS) {
    if (prop.filter) {
      const matched = filterApartmentsForPropLanding(apartments, prop);
      if (!matched.length) continue;
    }
    urls.add(`${origin}/property/${prop.slug}`);
    for (const lang of NON_DEFAULT_LANGS) {
      urls.add(`${origin}/${lang}/property/${prop.slug}`);
    }
  }
  for (const area of DANANG_SEO_AREAS) {
    if (!CORE_DISTRICT_AND_HOTSPOT_SLUGS.has(area.slug)) continue;
    urls.add(`${origin}/areas/${area.slug}`);
    for (const lang of NON_DEFAULT_LANGS) {
      urls.add(`${origin}/${lang}/areas/${area.slug}`);
    }
  }
  for (const bldg of DANANG_SEO_BUILDINGS || []) {
    const needle = String(bldg.keywordMatch || "").toLowerCase();
    const hasMatch = needle && (apartments || []).some((a) => a?.isVisible !== false && a?.status !== "Hidden" && `${a.building || ""} ${a.address || ""} ${a.title?.vi || ""}`.toLowerCase().includes(needle));
    if (hasMatch) urls.add(`${origin}/buildings/${bldg.slug}`);
  }
  for (const guide of SEO_GUIDE_ARTICLES) {
    if (!CORE_PILLAR_GUIDE_SLUGS.has(guide.slug)) continue;
    urls.add(`${origin}/guides/${guide.slug}`);
  }
  for (const apt of apartments || []) {
    if (!apt?.code || apt.isVisible === false || apt.status === "Hidden") continue;
    urls.add(`${origin}/apartments/${encodeURIComponent(apt.code)}`);
    urls.add(`${origin}/en/apartments/${encodeURIComponent(apt.code)}`);
  }
  return [...urls];
}

async function pingGoogleWebSubHub(origin = getEffectiveOrigin()) {
  if (isSearchPingDisabled()) return { ok: true, skipped: true };
  try {
    const body = new URLSearchParams({
      "hub.mode": "publish",
      "hub.url": `${origin}/rss.xml`
    });
    const res = await fetch("https://pubsubhubbub.appspot.com/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(6000)
    });
    return { ok: res.ok || res.status === 204, status: res.status };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function submitUrlsToIndexNow(rawUrls = [], origin = getEffectiveOrigin()) {
  if (isSearchPingDisabled()) return { ok: true, skipped: true, submittedCount: 0 };
  const host = new URL(origin).host;
  const urlList = [...new Set((rawUrls || []).filter((u) => typeof u === "string" && u.startsWith(origin)))].slice(0, 500);
  if (!urlList.length) return { ok: true, submittedCount: 0 };

  const payload = {
    host,
    key: INDEXNOW_KEY,
    keyLocation: `${origin}/${INDEXNOW_KEY}.txt`,
    urlList
  };

  const [indexNowRes, webSubRes] = await Promise.all([
    fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(7000)
    })
      .then((r) => ({ ok: r.ok || r.status === 200 || r.status === 202, status: r.status }))
      .catch((err) => ({ ok: false, error: err.message })),
    pingGoogleWebSubHub(origin)
  ]);

  return {
    ok: Boolean(indexNowRes.ok || webSubRes.ok),
    submittedCount: urlList.length,
    indexNow: indexNowRes,
    googleWebSub: webSubRes,
    timestamp: new Date().toISOString()
  };
}

async function notifyApartmentIndexed(apt) {
  if (!apt?.code || isSearchPingDisabled()) return { ok: true, skipped: true };
  const origin = getEffectiveOrigin();
  const urls = [
    `${origin}/`,
    `${origin}/apartments`,
    `${origin}/apartments/${encodeURIComponent(apt.code)}`,
    `${origin}/en/apartments/${encodeURIComponent(apt.code)}`,
    `${origin}/sitemap.xml`,
    `${origin}/image-sitemap.xml`,
    `${origin}/rss.xml`,
    `${origin}/llms.txt`
  ];
  return Promise.race([
    submitUrlsToIndexNow(urls, origin),
    new Promise((resolve) => setTimeout(() => resolve({ ok: false, timedOut: true }), 2200))
  ]).catch(() => ({ ok: false }));
}

async function notifyCatalogRefreshed() {
  if (isSearchPingDisabled()) return { ok: true, skipped: true };
  const origin = getEffectiveOrigin();
  const urls = [
    `${origin}/`,
    `${origin}/apartments`,
    `${origin}/sitemap.xml`,
    `${origin}/image-sitemap.xml`,
    `${origin}/rss.xml`,
    `${origin}/llms.txt`
  ];
  return Promise.race([
    submitUrlsToIndexNow(urls, origin),
    new Promise((resolve) => setTimeout(() => resolve({ ok: false, timedOut: true }), 2200))
  ]).catch(() => ({ ok: false }));
}

async function submitAllSiteUrlsToSearchEngines(apartments = [], explicitOrigin) {
  const origin = explicitOrigin || getEffectiveOrigin();
  const allUrls = buildCoreSeoUrlList(apartments, origin);
  return submitUrlsToIndexNow(allUrls, origin);
}

module.exports = {
  INDEXNOW_KEY,
  buildCoreSeoUrlList,
  submitUrlsToIndexNow,
  notifyApartmentIndexed,
  notifyCatalogRefreshed,
  submitAllSiteUrlsToSearchEngines
};
