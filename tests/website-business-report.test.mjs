import assert from "node:assert/strict";
import test from "node:test";
import { businessIdentityEvidence } from "../lib/providers/websiteBusinessEvidence.ts";
import { buildWebsiteBusinessIdentity } from "../lib/quickCheck/report.ts";
import { isolateProviderResults } from "../lib/targetIntegrity.ts";
import { presentReportForEndUser } from "../lib/workspace.ts";

const primary = { url: "https://redwood-shop.co.il/terms", html: '<p>האתר מופעל על ידי רדווד מסחר בע״מ, ח.פ. 517000000.</p>' };
const related = { url: "https://redwood-trade.co.il/legal", relatedRegistration: "517000000", html: '<p>Registered name: רדווד מסחר בע״מ</p><p>Company number: 517000000</p><p>Director: Alex Taylor</p><p>Business email: alex@redwood-trade.co.il</p>' };
function result() { return { providerId: "website-commerce", providerVersion: "1.1.0", status: "completed", startedAt: "2026-12-13T10:00:00.000Z", completedAt: "2026-12-13T10:00:01.000Z", duration: 1000, findings: [], evidence: businessIdentityEvidence([primary, related]), metadata: { domain: "redwood-shop.co.il", relatedBusinessDiscovery: { status: "completed", searchResults: 1, pagesAttempted: 1, matchedPages: 1, sources: [{ url: related.url, outcome: "matched" }] } }, errors: [] }; }
function isolate(providerResult) { return isolateProviderResults({ investigationId: "paid-business-test", submittedTarget: "https://redwood-shop.co.il/", providerResults: [providerResult] }); }

test("the full-report presentation preserves bound representatives and contact sources while removing provider internals", () => {
  const isolated = isolate(result());
  assert.equal(isolated.resolution.rejectedEvidenceCount, 0);
  assert.equal(isolated.resolution.canonicalTarget, "redwood-shop.co.il");
  const identity = buildWebsiteBusinessIdentity(isolated.providerResults[0]);
  const report = presentReportForEndUser({ reportId: "report-fixture", scanMode: "website", providerResults: isolated.providerResults, reportSummary: { message: "Source-backed report", websiteBusinessIdentity: identity, businessIdentityIntelligence: {}, technicalDetails: {} } });
  assert.equal(report.providerResults, undefined);
  assert.equal(report.reportSummary.technicalDetails, undefined);
  assert.equal(report.reportSummary.businessIdentityIntelligence, undefined);
  assert.equal(report.reportSummary.websiteBusinessIdentity.people[0].value, "Alex Taylor");
  assert.equal(report.reportSummary.websiteBusinessIdentity.people[0].source, related.url);
  assert.equal(report.reportSummary.websiteBusinessIdentity.emails[0].value, "alex@redwood-trade.co.il");
  assert.deepEqual(report.reportSummary.websiteBusinessIdentity.phones, []);
  assert.match(report.reportSummary.websiteBusinessIdentity.gaps.join(" "), /independent verification/);
  assert.ok(isolated.providerResults[0].evidence.every(item => item.authoritative === false && item.canonicalTarget === "redwood-shop.co.il"));
});

test("cross-domain scope requires a valid binding to same-page primary legal identity", () => {
  for (const mutate of [
    item => { item.businessBinding.registrationNumber = "517999999"; },
    item => { item.businessBinding.legalName = "Unrelated Company Ltd"; },
    item => { item.businessBinding.targetDomain = "unrelated.co.il"; },
    item => { item.businessBinding.primarySource = "https://redwood-shop.co.il/missing"; },
    item => { item.source = "https://directory.co.il/company/517000000"; },
    item => { item.authoritative = true; },
    item => { item.sourceFamily = "independent:other"; },
  ]) {
    const provider = result();
    const person = provider.evidence.find(item => /business-person/.test(item.id));
    mutate(person);
    const isolated = isolate(provider);
    assert.equal(isolated.resolution.rejectedEvidenceCount, 1);
    assert.equal(buildWebsiteBusinessIdentity(isolated.providerResults[0]).people.length, 0);
  }
  const otherProvider = result(); otherProvider.providerId = "unrelated-provider";
  assert.ok(isolate(otherProvider).resolution.rejectedEvidenceCount > 0);
});

test("related pages cannot claim independent corroboration or supply people without a primary company anchor", () => {
  assert.deepEqual(businessIdentityEvidence([related]), []);
  const provider = result();
  provider.evidence.push({ id: "commerce-observed-registration-number-extra", value: "517999999", source: primary.url, label: "Company number", type: "observation" });
  const isolated = isolate(provider);
  assert.equal(buildWebsiteBusinessIdentity(isolated.providerResults[0]).people.length, 0);
});

test("public contacts published by the target remain visible when their email uses another domain", () => {
  const provider = result();
  provider.evidence.push(...businessIdentityEvidence([{ url: primary.url, html: '<p>Public business email: redwood-trade@gmail.com</p>' }]));
  const isolated = isolate(provider);
  assert.equal(isolated.resolution.rejectedEvidenceCount, 0);
  assert.ok(buildWebsiteBusinessIdentity(isolated.providerResults[0]).emails.some(item => item.value === "redwood-trade@gmail.com"));
  provider.evidence.push({ id: "commerce-contact-email-account", type: "observation", label: "Account email", value: "customer@buyer.co.il", source: "intake", sourceFamily: "first-party:redwood-shop.co.il", authoritative: false });
  assert.equal(isolate(provider).resolution.rejectedEvidenceCount, 1);
});
