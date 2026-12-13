import { fetchPublicBusinessPage } from "../entityResolution/firstParty";
import type { ProviderEvidence } from "./types";

export type BusinessPage = { url: string; html: string; relatedRegistration?: string };
export type BusinessPageFetcher = (url: string, timeoutMs: number) => Promise<BusinessPage | null>;
export type RelatedBusinessStatus = "not_configured" | "no_unique_identifier" | "completed" | "partial" | "failed";
export type RelatedBusinessSource = { url: string; outcome: "matched" | "not_matched" | "unavailable" | "no_legal_page" };
export type RelatedBusinessSearch = { kind: "company_number" | "legal_name"; status: "completed" | "rate_limited" | "timed_out" | "unavailable"; resultCount: number };
export type RelatedBusinessDiscovery = { status: RelatedBusinessStatus; searchResults: number; pagesAttempted: number; matchedPages: number; sources: RelatedBusinessSource[]; searches?: RelatedBusinessSearch[] };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const ROLE = /^(director|ceo|chief executive officer|founder|owner|business representative|vertretungsberechtigter|דירקטור(?:ית)?|מנכ["״']?ל|בעלים)\s*[:|]?\s*(.*)$/iu;
const LEGAL_SUFFIX = String.raw`(?:בע["״']?מ|Ltd\.?|Limited|LLC|Inc\.?|Corporation)`;
const LEGAL_PAGE = /\/(?:[a-z]{2}\/)?(?:legal|impressum|terms(?:-and-conditions)?|about(?:-us)?|אודות|תקנון)\/?$/i;
function host(url: string) { return new URL(url).hostname.toLowerCase().replace(/^www\./i, ""); }

function decode(value: string) {
  return value.replace(/&#(x[0-9a-f]+|\d+);/gi, (original, code: string) => {
    const point = code[0].toLowerCase() === "x" ? Number.parseInt(code.slice(1), 16) : Number(code);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : original;
  }).replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&");
}

function contentHtml(html: string) {
  return html.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template|noscript|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<([a-z][\w-]*)\b(?=[^>]*(?:\shidden(?:\s|=|>)|style=["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)))[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
}

export function businessPageText(html: string) {
  return decode(contentHtml(html).replace(/[\r\n]+/g, " ").replace(/<\/(?:p|li|div|h[1-6]|tr|dd)>|<br\s*\/?\s*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

function organizationData(html: string) {
  const organizations: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
    if (types.some((type) => type === "Organization" || type === "LocalBusiness" || type === "Store")) organizations.push(record);
    if (record["@graph"]) visit(record["@graph"]);
  };
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(match[1])); } catch { /* Malformed structured data supplies no evidence. */ }
  }
  return organizations;
}

function unique(values: string[]) { return [...new Set(values.map((value) => value.trim()).filter(Boolean))]; }
function normalizeName(value: string) { return value.normalize("NFKC").toLowerCase().replace(/["'״׳.,]/g, "").replace(/\s+/g, " ").trim(); }
function isBusinessEmail(value: string) {
  const domain = value.split("@")[1]?.toLowerCase() || "";
  return domain.includes(".") && !/(?:^|\.)(?:example\.(?:com|net|org)|example|invalid|test|localhost)$/i.test(domain);
}

export function publicBusinessContacts(html: string) {
  const content = contentHtml(html);
  const schemas = organizationData(html);
  const mailLinks = [...content.matchAll(/href\s*=\s*["']mailto:([^"'?]+)[^"']*["']/gi)].flatMap((match) => {
    try { return decodeURIComponent(decode(match[1])).match(EMAIL) || []; } catch { return []; }
  });
  const emails = unique([...mailLinks, ...(businessPageText(html).match(EMAIL) || []), ...schemas.flatMap((item) => typeof item.email === "string" ? item.email.match(EMAIL) || [] : [])].map((email) => email.toLowerCase())).filter(isBusinessEmail).slice(0, 10);
  const telLinks = [...content.matchAll(/href\s*=\s*["']tel:([^"'?]+)[^"']*["']/gi)].map((match) => decode(match[1]));
  const phoneText = [...businessPageText(html).matchAll(/(?:\bphone|\btel(?:ephone)?|\bcall|טלפון|נייד|וואטסאפ)\s*[:|]?\s*(\+?\d[\d () .-]{5,22}\d)/gi)].map((match) => match[1]);
  const phones = unique([...telLinks, ...phoneText, ...schemas.flatMap((item) => typeof item.telephone === "string" ? [item.telephone] : [])]).filter((phone) => {
    const digits = phone.replace(/\D/g, "");
    return digits.length >= 7 && digits.length <= 15 && !/\b\d{4}-\d{2}-\d{2}\b/.test(phone);
  }).slice(0, 5);
  return { emails, phones };
}

export function pageBusinessIdentity(html: string) {
  const text = businessPageText(html);
  const schemas = organizationData(html);
  const names = schemas.flatMap((item) => typeof item.legalName === "string" ? [item.legalName] : []);
  const registrationNumbers = unique([...text.matchAll(/(?:ח[.\s"״׳']*פ[.\s"״׳']*|מספר\s+חברה|company\s+(?:number|no\.?|registration(?:\s+number)?)|registration\s+number|registernummer)\s*[:#|]?\s*(\d{7,12})(?!\d)/giu)].map((match) => match[1]));
  for (const line of text.split("\n")) {
    const parts = line.split(/(?:מופעל(?:ת)?\s+על\s+ידי|operated\s+by|registered\s+(?:company\s+)?name|שם\s+החברה)\s*[:|]?\s*/iu);
    const candidate = parts.at(-1)!;
    const match = candidate.match(new RegExp(`^([\\p{L}\\p{N} &"'״׳().,-]{2,95}?\\s${LEGAL_SUFFIX})(?=\\s|[,;|.]|$)`, "iu"));
    const remainder = match ? candidate.slice(match[0].length).trim() : "";
    if (match && (parts.length > 1 || !remainder || /^[.,]?\s*(?:ח[.\s"״׳']*פ|company (?:number|no))/iu.test(remainder))) names.push(match[1].trim());
  }
  const people: Array<{ name: string; role: string }> = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(ROLE);
    if (!match) continue;
    const name = (match[2] || lines[index + 1] || "").trim();
    if (/^[\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){1,4}$/u.test(name) && !/company|contact|limited|registered|details|privacy|policy|terms|address|number|email|כתובת|חברה/i.test(name)) people.push({ name, role: match[1] });
  }
  return { legalNames: unique(names), registrationNumbers, people };
}

/** Legal and contact links take precedence over newsletter, refund and product links. */
export function businessPolicyLinks(html: string, baseUrl: string) {
  const origin = new URL(baseUrl).origin;
  const links = [...contentHtml(html).matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)].flatMap((match) => {
    try {
      const url = new URL(decode(match[1]), baseUrl);
      const text = `${decodeURIComponent(url.pathname)} ${businessPageText(match[2])}`;
      if (url.origin !== origin || url.username || url.password || url.search || !/(?:contact|about|legal|impressum|terms|privacy|returns?|refund|cancel|shipping|payment|checkout|צור.?קשר|מי אנחנו|אודות|תקנון|החזר|ביטול|משלוח|תשלום)/i.test(text)) return [];
      const priority = /(?:legal|impressum|terms|תקנון)/i.test(text) ? 0 : /about|מי אנחנו|אודות/i.test(text) ? 1 : /contact|צור.?קשר/i.test(text) ? 2 : 3;
      return [{ url: url.href, priority }];
    } catch { return []; }
  });
  return [...new Set(links.sort((a, b) => a.priority - b.priority).map((item) => item.url))].slice(0, 4);
}

export const fetchBusinessPage: BusinessPageFetcher = async (url, timeoutMs) => {
  const result = await fetchPublicBusinessPage(url, { timeoutMs });
  if (!result.response.ok || !/text\/html|application\/xhtml\+xml/i.test(result.response.headers.get("content-type") || "")) return null;
  const html = await result.response.text();
  if (/captcha|checking your browser|verify you are human|just a moment|access denied/i.test(businessPageText(html))) return null;
  return { url: result.url, html };
};

/** A related source must publish the same legal name and unique company number on its own legal page. */
export function relatedBusinessBinding(primary: BusinessPage[], related: BusinessPage): ProviderEvidence["businessBinding"] | undefined {
  let url: URL;
  try { url = new URL(related.url); } catch { return; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !LEGAL_PAGE.test(url.pathname)) return;
  const identities = primary.map((page) => pageBusinessIdentity(page.html));
  const registrations = unique(identities.flatMap((item) => item.registrationNumbers));
  const candidate = pageBusinessIdentity(related.html);
  if (registrations.length !== 1 || candidate.registrationNumbers.length !== 1 || candidate.registrationNumbers[0] !== registrations[0]) return;
  for (const [index, identity] of identities.entries()) {
    const legalName = identity.legalNames.find((name) => candidate.legalNames.some((other) => normalizeName(other) === normalizeName(name)));
    if (legalName && identity.registrationNumbers.includes(registrations[0])) return { targetDomain: host(primary[index].url), registrationNumber: registrations[0], legalName, primarySource: primary[index].url, relatedSource: related.url };
  }
}

export function relatedBusinessMatches(primary: BusinessPage[], related: BusinessPage) { return Boolean(relatedBusinessBinding(primary, related)); }

export async function discoverRelatedBusinessPages(pages: BusinessPage[], options: { apiKey?: string; fetchPage?: BusinessPageFetcher; fetchSearch?: typeof fetch } = {}) {
  const sources: RelatedBusinessSource[] = [];
  const searches: RelatedBusinessSearch[] = [];
  let searchResults = 0, attempted = 0;
  const deadline = Date.now() + 5_000;
  let incomplete = false;
  const output = (status: RelatedBusinessStatus, matched: BusinessPage[] = []) => ({ pages: matched, status, attempted, discovery: { status, searchResults, pagesAttempted: attempted, matchedPages: matched.length, sources, searches } satisfies RelatedBusinessDiscovery });
  const registrations = unique(pages.flatMap((page) => pageBusinessIdentity(page.html).registrationNumbers));
  if (registrations.length !== 1) return output("no_unique_identifier");
  if (!options.apiKey) return output("not_configured");
  try {
    const sourceHost = host(pages[0].url);
    const legalName = pages.flatMap((page) => pageBusinessIdentity(page.html).legalNames)[0]?.replace(new RegExp(`\\s+${LEGAL_SUFFIX}\\.?$`, "iu"), "").replace(/["״]/g, "").trim();
    const identifiers = [registrations[0], ...(legalName ? [legalName] : [])];
    type SearchHit = { url?: string; title?: string; description?: string };
    const hits: SearchHit[] = [];
    let searchesCompleted = 0;
    let lastSearchStarted = 0;
    for (const identifier of identifiers) {
      const intervalRemaining = 1_000 - (Date.now() - lastSearchStarted);
      if (intervalRemaining > 0) await new Promise(resolve => setTimeout(resolve, intervalRemaining));
      if (Date.now() >= deadline) { incomplete = true; break; }
      const request = new URL("https://api.search.brave.com/res/v1/web/search");
      request.searchParams.set("q", `"${identifier}" -site:${sourceHost}`);
      request.searchParams.set("count", "10"); request.searchParams.set("safesearch", "strict");
      request.searchParams.set("country", "ALL"); request.searchParams.set("spellcheck", "false");
      if (/[\u0590-\u05ff]/.test(identifier)) request.searchParams.set("search_lang", "he");
      const search: RelatedBusinessSearch = { kind: identifier === registrations[0] ? "company_number" : "legal_name", status: "unavailable", resultCount: 0 };
      searches.push(search);
      try {
        lastSearchStarted = Date.now();
        const response = await (options.fetchSearch || fetch)(request, { signal: AbortSignal.timeout(Math.max(1, Math.min(1_500, deadline - Date.now()))), headers: { accept: "application/json", "x-subscription-token": options.apiKey } });
        if (response.status === 429) search.status = "rate_limited";
        if (!response.ok) throw new Error(`Business search returned HTTP ${response.status}`);
        const payload = await response.json() as { web?: { results?: SearchHit[] } };
        search.status = "completed"; search.resultCount = payload.web?.results?.length || 0;
        hits.push(...(payload.web?.results || [])); searchesCompleted++;
      } catch (error) { if (error instanceof Error && /^(?:TimeoutError|AbortError)$/.test(error.name)) search.status = "timed_out"; incomplete = true; }
    }
    if (!searchesCompleted) return output("failed");
    const relevance = (hit: SearchHit) => Number(`${hit.title || ""} ${hit.description || ""}`.includes(registrations[0])) + 2 * Number(Boolean(legalName && `${hit.title || ""} ${hit.description || ""}`.includes(legalName)));
    const legalPriority = (hit: SearchHit) => { try { return Number(LEGAL_PAGE.test(new URL(hit.url || "").pathname)); } catch { return 0; } };
    searchResults = unique(hits.flatMap(hit => hit.url ? [hit.url] : [])).length;
    const urls = unique(hits.sort((a, b) => 4 * (legalPriority(b) - legalPriority(a)) + relevance(b) - relevance(a)).flatMap((hit) => {
      try {
        const url = new URL(hit.url || "");
        return url.protocol === "https:" && !url.username && !url.password && !url.port && host(url.href) !== sourceHost ? [url.href] : [];
      } catch { return []; }
    })).filter((url, index, urls) => urls.findIndex((other) => host(other) === host(url)) === index).slice(0, 3);
    const fetchPage = async (url: string) => {
      if (Date.now() >= deadline) { incomplete = true; return null; }
      attempted++;
      const page = await (options.fetchPage || fetchBusinessPage)(url, Math.max(1, Math.min(1_500, deadline - Date.now()))).catch(() => null);
      return page && host(page.url) === host(url) ? page : null;
    };
    const results = await Promise.all(urls.map(async (url) => {
      const landing = await fetchPage(url);
      if (!landing) { sources.push({ url, outcome: "unavailable" }); return []; }
      const legalLinks = LEGAL_PAGE.test(new URL(landing.url).pathname) ? [] : businessPolicyLinks(landing.html, landing.url).filter((link) => LEGAL_PAGE.test(new URL(link).pathname)).slice(0, 2);
      const legalPages = [landing, ...await Promise.all(legalLinks.map(fetchPage))].filter((page): page is BusinessPage => page !== null);
      const matched = legalPages.filter((page) => relatedBusinessMatches(pages, page));
      for (const page of legalPages) sources.push({ url: page.url, outcome: matched.includes(page) ? "matched" : LEGAL_PAGE.test(new URL(page.url).pathname) ? "not_matched" : "no_legal_page" });
      for (const link of legalLinks) if (!legalPages.some((page) => page.url === link)) sources.push({ url: link, outcome: "unavailable" });
      return matched.map((page) => ({ ...page, relatedRegistration: registrations[0] }));
    }));
    const unavailable = sources.filter((source) => source.outcome === "unavailable").length;
    const status: RelatedBusinessStatus = unavailable === sources.length && sources.length > 0 ? "failed" : unavailable > 0 || incomplete ? "partial" : "completed";
    return output(status, results.flat());
  } catch {
    return output("failed");
  }
}

export function businessIdentityEvidence(pages: BusinessPage[]): ProviderEvidence[] {
  const evidence: ProviderEvidence[] = [];
  const primary = pages.filter((page) => !page.relatedRegistration);
  const add = (id: string, label: string, value: string, page: BusinessPage) => {
    const binding = page.relatedRegistration ? relatedBusinessBinding(primary, page) : undefined;
    if (page.relatedRegistration && !binding) return;
    if (!evidence.some((item) => item.id.startsWith(id) && item.value === value && item.source === page.url)) evidence.push({ id: `${id}-${evidence.length + 1}`, type: "observation", label, value, source: page.url, sourceFamily: `first-party:${binding?.targetDomain || host(page.url)}`, authoritative: false, ...(binding ? { businessBinding: binding } : {}) });
  };
  for (const page of pages) {
    const identity = pageBusinessIdentity(page.html);
    if (page.relatedRegistration) add("commerce-related-business-source", "Related business site, matched company number", page.relatedRegistration, page);
    else {
      identity.legalNames.forEach((name) => add("commerce-observed-legal-name", "Website-published legal operator", name, page));
      identity.registrationNumbers.forEach((number) => add("commerce-observed-registration-number", "Website-published registration number", number, page));
    }
    if (identity.legalNames.length && identity.registrationNumbers.length === 1) identity.people.forEach((person) => add("commerce-business-person", `Website-published ${person.role}`, person.name, page));
    const contacts = publicBusinessContacts(page.html);
    contacts.emails.forEach((email) => add("commerce-contact-email", "Public business email", email, page));
    contacts.phones.forEach((phone) => add("commerce-contact-phone", "Public business phone", phone, page));
  }
  return evidence;
}
