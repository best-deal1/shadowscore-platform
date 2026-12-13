import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { buildQuickCheckReport } from "../lib/quickCheck/report.ts";

const componentPath = new URL("../components/quick-check/QuickCheckResult.tsx", import.meta.url);
const source = readFileSync(componentPath, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText;
const compiledModule = { exports: {} };
new Function("require", "module", "exports", compiled)(createRequire(componentPath), compiledModule, compiledModule.exports);
const QuickCheckResult = compiledModule.exports.default;

function render(evidence) {
  const report = buildQuickCheckReport([{ providerId: "website-commerce", status: "completed", evidence, findings: [], metadata: { relatedBusinessDiscovery: { status: "not_configured" } } }]);
  return renderToStaticMarkup(React.createElement(QuickCheckResult, { target: "https://redwood-shop.co.il", report }));
}

test("the rendered preview exposes operator, company number, public contacts and source links before payment", () => {
  const html = render([
    { id: "commerce-observed-legal-name-1", label: "Legal operator", value: "רדווד מסחר בע״מ", source: "https://redwood-shop.co.il/terms" },
    { id: "commerce-observed-registration-number-2", label: "Company number", value: "517000000", source: "https://redwood-shop.co.il/terms" },
    { id: "commerce-contact-email-3", label: "Public business email", value: "support@redwood-shop.co.il", source: "https://redwood-shop.co.il/contact" },
  ]);
  assert.match(html, /Who is behind this website\?/);
  assert.match(html, /רדווד מסחר בע״מ/);
  assert.match(html, /517000000/);
  assert.match(html, /support@redwood-shop.co.il/);
  assert.match(html, /href="https:\/\/redwood-shop.co.il\/terms"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /No public business phone was found/);
  assert.match(html, /Shareholder ownership and officer appointments require independent verification/);
  assert.match(html, /<details[^>]*><summary/);
  assert.match(html, /<bdi dir="auto">רדווד/);
});

test("untrusted source URLs render as text and never create script or credential links", () => {
  const html = render([
    { id: "commerce-observed-legal-name-1", label: "Legal operator", value: '<img src=x onerror="alert(1)">', source: "javascript:alert(1)" },
    { id: "commerce-contact-email-2", label: "Public business email", value: "support@redwood-shop.co.il", source: "https://user:password@untrusted.co.il/contact" },
  ]);
  assert.doesNotMatch(html, /href="javascript:|href="https:\/\/user:|<img/);
  assert.match(html, /&lt;img/);
});

test("an empty check states missing identities and contacts without fabricating a person or phone", () => {
  const html = render([]);
  assert.match(html, /Legal operator was not identified/);
  assert.match(html, /No business representative was identified/);
  assert.match(html, /No public business phone was found/);
  assert.match(html, /VERIFY BEFORE PAYING/);
});

test("source coverage distinguishes unmatched discovery pages from linked company evidence", () => {
  const report = buildQuickCheckReport([{ providerId: "website-commerce", status: "completed", evidence: [], findings: [], metadata: { relatedBusinessDiscovery: { status: "completed", searchResults: 3, pagesAttempted: 2, matchedPages: 0, searches: [{ kind: "company_number", status: "completed", resultCount: 3 }, { kind: "legal_name", status: "timed_out", resultCount: 0 }], sources: [{ url: "https://directory.co.il/company/517000000", outcome: "no_legal_page" }] } } }]);
  const html = renderToStaticMarkup(React.createElement(compiledModule.exports.BusinessIdentity, { identity: report.businessIdentity, light: true }));
  assert.match(html, /Related-source coverage/);
  assert.match(html, /3 search results reviewed. 2 public pages checked. 0 matching legal pages found/);
  assert.match(html, /Discovery page, company link not established/);
  assert.match(html.replace(/<[^>]*>/g, ""), /Company number search: 3 results/);
  assert.match(html.replace(/<[^>]*>/g, ""), /Legal name search: Search timed out/);
  assert.match(html, /text-cyan-800/);
  assert.doesNotMatch(html, /text-white|text-emerald-200|text-zinc-/);
});
