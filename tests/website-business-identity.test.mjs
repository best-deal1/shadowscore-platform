import assert from "node:assert/strict";
import test from "node:test";
import { WebsiteCommerceProvider, ContactDiscoveryProvider, normalizeProviderTarget } from "../lib/providers/productionProviders.ts";
import { businessIdentityEvidence, businessPolicyLinks, discoverRelatedBusinessPages, pageBusinessIdentity, publicBusinessContacts, relatedBusinessMatches } from "../lib/providers/websiteBusinessEvidence.ts";
import { buildQuickCheckReport } from "../lib/quickCheck/report.ts";

const domain = "https://redwood-shop.co.il";
const legal = '<p>האתר מופעל על ידי רדווד מסחר בע״מ, ח.פ. 517000000.</p>';
const home = '<meta property="og:site_name" content="Redwood Shop"><a href="/privacy">Privacy</a><a href="/returns">Returns</a><a href="/shipping">Shipping</a><a href="/terms">Terms</a><a href="/about">About</a><a href="/contact">Contact</a><input placeholder="you@example.com">';
const related = { url: "https://redwood-trade.co.il/legal", html: '<table><tr><th>Registered name</th><td>רדווד מסחר בע״מ</td></tr><tr><th>Company number</th><td>517000000</td></tr><tr><th>Director</th><td>Alex Taylor</td></tr></table><a href="mailto:alex@redwood-trade.co.il">Business contact</a>' };
function context(html = home, ok = true) {
  return { intakeId: "website-business-test", target: domain, scanMode: "website", platform: "Website / Business", email: "customer@buyer.co.il", fileNames: [], visibleSignalCategories: [], executionProfile: "free_preview", sharedHttpResult: { ok, outcome: ok ? "completed_with_evidence" : "challenge_page", requestedUrl: domain, finalUrl: domain, text: html, headers: new Headers(), diagnostics: { responseWasHtml: true }, attempts: [] } };
}

test("business contacts exclude form values, placeholders, scripts, hidden text and reserved example addresses", () => {
  const result = publicBusinessContacts('<input value="buyer@buyer.co.il" placeholder="you@example.com"><form><textarea>customer@buyer.co.il</textarea></form><script>"private@redwood-shop.co.il"</script><style>.email{content:"style@redwood-shop.co.il"}</style><div style="display:none">hidden@redwood-shop.co.il</div><div hidden>other-hidden@redwood-shop.co.il</div><p>Write support@redwood-shop.co.il or test@example.net</p><a href="mailto:sales%40redwood-shop.co.il">Sales</a>');
  assert.deepEqual(result.emails, ["sales@redwood-shop.co.il", "support@redwood-shop.co.il"]);
});

test("only organization structured contacts qualify, and company numbers are not phone numbers", () => {
  const html = '<script type="application/ld+json">{"@type":"Organization","email":"hello@redwood-shop.co.il","telephone":"+972-50-000-0000"}</script><script type="application/ld+json">{"@type":"Person","email":"person@unrelated.co.il","telephone":"+972-52-000-0000"}</script><p>ח.פ. 517000000, updated 2026-12-13</p>';
  assert.deepEqual(publicBusinessContacts(html), { emails: ["hello@redwood-shop.co.il"], phones: ["+972-50-000-0000"] });
  assert.deepEqual(publicBusinessContacts('<p>ח.פ. 517000000</p>').phones, []);
  assert.deepEqual(publicBusinessContacts('<p>נייד: 050-000-0000</p>').phones, ["050-000-0000"]);
});

test("Hebrew company punctuation and structured legal names resolve separately from storefront brands", () => {
  for (const label of ['ח.פ.', 'ח״פ', 'ח"פ', 'ח פ', 'מספר חברה']) assert.deepEqual(pageBusinessIdentity(`<p>רדווד מסחר בע״מ, ${label} 517000000</p>`).registrationNumbers, ["517000000"]);
  assert.deepEqual(pageBusinessIdentity(home + legal).legalNames, ["רדווד מסחר בע״מ"]);
  assert.deepEqual(pageBusinessIdentity('<script type="application/ld+json">{"@type":"Organization","name":"Redwood Shop","legalName":"Redwood Trading Ltd"}</script>').legalNames, ["Redwood Trading Ltd"]);
  assert.deepEqual(pageBusinessIdentity('<p>Payment Provider Ltd supplies payment processing.</p>').legalNames, []);
  const formatted = related.html.replaceAll('<tr>', '<tr>\n  ').replaceAll('</th>', '</th>\n  ').replace('בע״מ</td>', 'בע״מ (Redwood Trading)</td>');
  assert.deepEqual(pageBusinessIdentity(formatted).legalNames, ["רדווד מסחר בע״מ"]);
  assert.deepEqual(pageBusinessIdentity(formatted).people, [{ name: "Alex Taylor", role: "Director" }]);
});

test("legal, about and contact pages win the bounded policy collection budget", () => {
  assert.deepEqual(businessPolicyLinks(home + '<a href="https://other.co.il/terms">Terms</a><a href="/terms?delete=1">Terms</a>', domain), [`${domain}/terms`, `${domain}/about`, `${domain}/contact`, `${domain}/privacy`]);
});

test("Quick Check returns the legal operator and exact contact source without inventing an owner or a mobile", async () => {
  const requested = [];
  const provider = new WebsiteCommerceProvider({ searchApiKey: "", fetchPage: async (url) => {
    requested.push(url);
    if (url.endsWith("/terms")) return { url, html: legal };
    if (url.endsWith("/contact")) return { url, html: '<p>support@redwood-shop.co.il</p>' };
    return null;
  } });
  const result = await provider.execute(context());
  assert.equal(result.status, "completed");
  assert.equal(requested.length, 4);
  const report = buildQuickCheckReport([result]);
  assert.equal(report.businessIdentity.operators[0]?.value, "רדווד מסחר בע״מ");
  assert.equal(report.businessIdentity.operators[0]?.source, `${domain}/terms`);
  assert.equal(report.businessIdentity.registrationNumbers[0]?.value, "517000000");
  assert.deepEqual(report.businessIdentity.emails.map((item) => item.value), ["support@redwood-shop.co.il"]);
  assert.equal(report.businessIdentity.emails[0].source, `${domain}/contact`);
  assert.deepEqual(report.businessIdentity.people, []);
  assert.deepEqual(report.businessIdentity.phones, []);
  assert.match(report.businessIdentity.gaps.join(" "), /No public business phone/);
  assert.equal(report.categories.find((item) => item.id === "legal_identity").status, "Partially verified");
  assert.equal(report.decision, "VERIFY BEFORE PAYING");
  assert.ok(result.evidence.every((item) => item.authoritative !== true));
});

test("Contact Discovery never substitutes the customer's account email or extracts a challenge page", async () => {
  const empty = await new ContactDiscoveryProvider().execute(context('<input placeholder="you@example.com">'));
  assert.equal(empty.status, "completed");
  assert.deepEqual(empty.evidence, []);
  const blocked = await new ContactDiscoveryProvider().execute(context('<p>support@challenge.co.il</p>', false));
  assert.notEqual(blocked.status, "completed");
  assert.equal(blocked.metadata.lookupPerformed, false);
  const commerce = await new WebsiteCommerceProvider().execute(context(legal, false));
  assert.notEqual(commerce.status, "completed");
  assert.equal(commerce.evidence.some((item) => item.value === "517000000"), false);
});

test("related businesses need the same company number and legal name in retrieved legal-page content", () => {
  const pages = [{ url: domain, html: legal }];
  assert.equal(relatedBusinessMatches(pages, related), true);
  assert.equal(relatedBusinessMatches(pages, { ...related, html: related.html.replaceAll('<tr>', '<tr>\n  ').replaceAll('</th>', '</th>\n  ').replace('בע״מ</td>', 'בע״מ (Redwood Trading)</td>') }), true);
  assert.equal(relatedBusinessMatches(pages, { ...related, html: related.html.replaceAll("517000000", "517999999") }), false);
  assert.equal(relatedBusinessMatches(pages, { ...related, html: related.html.replaceAll("רדווד מסחר", "חברה אחרת") }), false);
  assert.equal(relatedBusinessMatches(pages, { ...related, url: "https://directory.co.il/companies/517000000" }), false);
  assert.equal(relatedBusinessMatches(pages, { ...related, html: related.html + '<p>Company number 517111111</p>' }), false);
});

test("bounded related discovery uses exact company identifiers and preserves sourced business representatives", async () => {
  const requests = [];
  const result = await discoverRelatedBusinessPages([{ url: domain, html: legal }], {
    apiKey: "test-only-key", fetchSearch: async (url, init) => {
      assert.match(url.searchParams.get("q"), /"(?:517000000|רדווד מסחר)"/);
      assert.equal(url.searchParams.get("country"), "ALL");
      assert.equal(url.searchParams.get("spellcheck"), "false");
      if (url.searchParams.get("q").includes("רדווד")) assert.equal(url.searchParams.get("search_lang"), "he");
      assert.match(url.searchParams.get("q"), /-site:redwood-shop.co.il/);
      assert.equal(init.headers["x-subscription-token"], "test-only-key");
      return Response.json({ web: { results: [{ url: related.url }, { url: "https://bad-match.co.il/legal", description: "517000000" }, { url: "https://third.co.il/legal" }, { url: "http://127.0.0.1/legal" }] } });
    },
    fetchPage: async (url) => { requests.push(url); return url === related.url ? related : { url, html: "Company number 517999999" }; },
  });
  assert.equal(result.status, "completed");
  assert.equal(result.attempted, 3);
  assert.equal(requests.length, 3);
  assert.equal(result.pages.length, 1);
  const evidence = businessIdentityEvidence([{ url: domain, html: legal }, ...result.pages]);
  assert.ok(evidence.some((item) => item.value === "Alex Taylor" && item.label === "Website-published Director" && item.source === related.url));
  assert.ok(evidence.some((item) => item.value === "alex@redwood-trade.co.il" && item.source === related.url));
  assert.ok(evidence.every((item) => item.authoritative === false));
});

test("unread primary and related pages remain explicit collection gaps", async () => {
  const primary = await new WebsiteCommerceProvider({ searchApiKey: "", fetchPage: async () => null }).execute(context(home + legal));
  const report = buildQuickCheckReport([primary]);
  assert.match(report.businessIdentity.gaps.join(" "), /Only 1 of 5 website pages could be read/);
  assert.match(report.businessIdentity.gaps.join(" "), /No public business email/);
  const related = await discoverRelatedBusinessPages([{ url: domain, html: legal }], { apiKey: "test", fetchSearch: async () => Response.json({ web: { results: [{ url: "https://redwood-trade.co.il/legal" }] } }), fetchPage: async () => null });
  assert.equal(related.status, "failed");
  assert.deepEqual(related.pages, []);
});

test("ambiguous registrations block related lookup; missing credentials and failed searches retain explicit coverage gaps", async () => {
  let calls = 0;
  const fetchSearch = async () => { calls++; return new Response("unavailable", { status: 503 }); };
  const ambiguous = await discoverRelatedBusinessPages([{ url: domain, html: legal + '<p>Company number 517999999</p>' }], { apiKey: "test", fetchSearch });
  assert.equal(ambiguous.status, "no_unique_identifier");
  assert.equal(calls, 0);
  const missing = await discoverRelatedBusinessPages([{ url: domain, html: legal }]);
  assert.equal(missing.status, "not_configured");
  const failed = await discoverRelatedBusinessPages([{ url: domain, html: legal }], { apiKey: "test", fetchSearch });
  assert.equal(failed.status, "failed");
  const primary = await new WebsiteCommerceProvider({ searchApiKey: "", fetchPage: async () => null }).execute(context(legal));
  primary.metadata.relatedBusinessDiscovery = { status: failed.status };
  const report = buildQuickCheckReport([primary]);
  assert.equal(report.businessIdentity.operators.length, 1);
  assert.match(report.businessIdentity.gaps.join(" "), /could not be completed/);
});

test("multiple related sources remain visible and never independently verify the company", () => {
  const evidence = businessIdentityEvidence([{ url: domain, html: legal }, { ...related, relatedRegistration: "517000000" }, { ...related, url: "https://second-redwood.co.il/legal", relatedRegistration: "517000000" }]);
  const report = buildQuickCheckReport([{ providerId: "website-commerce", status: "completed", evidence, findings: [], metadata: { relatedBusinessDiscovery: { status: "completed" } } }]);
  assert.equal(report.businessIdentity.relatedSites.length, 2);
  assert.equal(report.businessIdentity.people[0]?.value, "Alex Taylor");
  assert.match(report.businessIdentity.gaps.join(" "), /Shareholder ownership/);
  assert.equal(report.categories.find((item) => item.id === "legal_identity").sourceQuality, "first_party");
  assert.notEqual(report.decision, "PROCEED");
});


test("search landing pages lead to same-origin legal evidence, never to directory contact attribution", async () => {
  const requested = [];
  const landing = "https://redwood-trade.co.il/";
  const directory = "https://directory.co.il/companies/517000000";
  const result = await discoverRelatedBusinessPages([{ url: domain, html: legal }], {
    apiKey: "test", fetchSearch: async () => Response.json({ web: { results: [{ url: directory }, { url: landing }, { url: "https://redwood-trade.co.il/product" }] } }),
    fetchPage: async (url, timeout) => {
      requested.push(url); assert.ok(timeout <= 1500);
      if (url === directory) return { url, html: related.html + '<a href="/legal">Legal</a><a href="mailto:publisher@directory.co.il">Publisher</a>' };
      if (url === "https://directory.co.il/legal") return { url, html: '<p>Directory Publisher Ltd, Company number 517111111</p><p>Director: Other Person</p>' };
      if (url === landing) return { url, html: '<a href="/legal">Company details</a><a href="https://other.co.il/legal">Other legal page</a><p>Ignore this home@unrelated.co.il</p>' };
      if (url === related.url) return related;
      return null;
    },
  });
  assert.equal(result.status, "completed");
  assert.equal(result.discovery.searchResults, 3);
  assert.equal(result.pages.length, 1);
  assert.deepEqual(requested.sort(), [directory, "https://directory.co.il/legal", landing, related.url].sort());
  assert.ok(result.discovery.sources.some(source => source.url === directory && source.outcome === "no_legal_page"));
  const evidence = businessIdentityEvidence([{ url: domain, html: legal }, ...result.pages]);
  assert.ok(evidence.some(item => item.value === "Alex Taylor" && item.businessBinding?.targetDomain === "redwood-shop.co.il"));
  assert.ok(evidence.some(item => item.value === "alex@redwood-trade.co.il"));
  assert.ok(evidence.every(item => !/publisher@|home@|Other Person/.test(item.value)));
  assert.ok(evidence.every(item => item.sourceFamily === "first-party:redwood-shop.co.il"));
});

test("a related-page redirect cannot move the investigation onto a different domain", async () => {
  const result = await discoverRelatedBusinessPages([{ url: domain, html: legal }], { apiKey: "test", fetchSearch: async () => Response.json({ web: { results: [{ url: related.url }] } }), fetchPage: async () => ({ ...related, url: "https://unrelated.co.il/legal" }) });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.pages, []);
});


test("separate identifier searches recover a business source missing from the company-number results", async () => {
  const queries = [];
  const result = await discoverRelatedBusinessPages([{ url: domain, html: legal }], {
    apiKey: "test", fetchSearch: async (url) => {
      queries.push(url.searchParams.get("q"));
      return Response.json({ web: { results: url.searchParams.get("q").includes("517000000") ? [{ url: "not a URL" }, { url: "https://directory.co.il/company/517000000" }] : [{ url: related.url }] } });
    },
    fetchPage: async (url) => url === related.url ? related : null,
  });
  assert.equal(queries.length, 2);
  assert.ok(queries.every(query => !query.includes(" OR ")));
  assert.equal(result.pages[0]?.url, related.url);
  assert.equal(result.status, "partial");
});

test("one unavailable search preserves results from the other search and a partial coverage status", async () => {
  let calls = 0;
  const result = await discoverRelatedBusinessPages([{ url: domain, html: legal }], { apiKey: "test", fetchSearch: async () => ++calls === 1 ? new Response("unavailable", { status: 429 }) : Response.json({ web: { results: [{ url: related.url }] } }), fetchPage: async () => related });
  assert.equal(calls, 2);
  assert.equal(result.discovery.searches[0].status, "rate_limited");
  assert.equal(result.discovery.searches[1].status, "completed");
  assert.equal(result.status, "partial");
  assert.equal(result.pages.length, 1);
});

test("a cross-domain home redirect cannot substitute a different company's operator", async () => {
  const input = context(legal);
  input.sharedHttpResult.finalUrl = "https://other-company.co.il/";
  const result = await new WebsiteCommerceProvider({ searchApiKey: "", fetchPage: async () => null }).execute(input);
  assert.notEqual(result.status, "completed");
  assert.deepEqual(buildQuickCheckReport([result]).businessIdentity.operators, []);
  assert.match(result.errors.join(" "), /different domain/);
});


test("a customer's email cannot replace the submitted website as a provider target", () => {
  const target = normalizeProviderTarget(context());
  assert.equal(target.domain, "redwood-shop.co.il");
  assert.equal(target.email, undefined);
  const corporate = normalizeProviderTarget({ ...context(), target: "sales@redwood-trade.co.il" });
  assert.equal(corporate.domain, "redwood-trade.co.il");
  assert.equal(corporate.email, "sales@redwood-trade.co.il");
});
