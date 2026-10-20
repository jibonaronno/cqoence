#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const matrixPath = path.resolve(__dirname, "../conformance/feature-matrix.json");
const casesPath = path.resolve(__dirname, "../conformance/cases.js");
const reportDir = path.resolve(__dirname, "../conformance/reports");

const matrix = JSON.parse(fs.readFileSync(matrixPath, "utf8"));
const cases = require(casesPath);

const byId = new Map();
for (const feature of matrix.features) byId.set(feature.id, feature);

const caseResults = [];
for (const testCase of cases) {
  const feature = byId.get(testCase.featureId);
  if (!feature) {
    caseResults.push({
      id: testCase.id,
      featureId: testCase.featureId,
      title: testCase.title,
      status: "ERROR",
      message: "Unknown featureId in conformance case"
    });
    continue;
  }
  if (feature.status === "unsupported") {
    caseResults.push({
      id: testCase.id,
      featureId: testCase.featureId,
      title: testCase.title,
      status: "SKIP",
      message: "Feature marked unsupported"
    });
    continue;
  }
  try {
    testCase.run();
    caseResults.push({
      id: testCase.id,
      featureId: testCase.featureId,
      title: testCase.title,
      status: "PASS"
    });
  } catch (error) {
    caseResults.push({
      id: testCase.id,
      featureId: testCase.featureId,
      title: testCase.title,
      status: "FAIL",
      message: error && error.message ? error.message : String(error)
    });
  }
}

function summarizeFeature(feature) {
  const related = caseResults.filter(r => r.featureId === feature.id);
  if (feature.status === "unsupported") {
    return {
      featureId: feature.id,
      title: feature.title,
      status: "UNSUPPORTED",
      counts: { pass: 0, fail: 0, skip: related.length, total: related.length },
      notes: feature.notes
    };
  }
  if (related.length === 0) {
    return {
      featureId: feature.id,
      title: feature.title,
      status: "NO_TESTS",
      counts: { pass: 0, fail: 0, skip: 0, total: 0 },
      notes: feature.notes
    };
  }
  const pass = related.filter(r => r.status === "PASS").length;
  const fail = related.filter(r => r.status === "FAIL" || r.status === "ERROR").length;
  const skip = related.filter(r => r.status === "SKIP").length;
  return {
    featureId: feature.id,
    title: feature.title,
    status: fail > 0 ? "FAIL" : "PASS",
    counts: { pass, fail, skip, total: related.length },
    notes: feature.notes
  };
}

const featureResults = matrix.features.map(summarizeFeature);

const totals = {
  features: featureResults.length,
  pass: featureResults.filter(r => r.status === "PASS").length,
  fail: featureResults.filter(r => r.status === "FAIL").length,
  unsupported: featureResults.filter(r => r.status === "UNSUPPORTED").length,
  noTests: featureResults.filter(r => r.status === "NO_TESTS").length,
  cases: caseResults.length,
  casePass: caseResults.filter(r => r.status === "PASS").length,
  caseFail: caseResults.filter(r => r.status === "FAIL" || r.status === "ERROR").length,
  caseSkip: caseResults.filter(r => r.status === "SKIP").length
};

const report = {
  suite: matrix.suite,
  version: matrix.version,
  generatedAt: new Date().toISOString(),
  totals,
  featureResults,
  caseResults
};

if (!fs.existsSync(reportDir)) fs.mkdirSync(reportDir, { recursive: true });
const latestPath = path.join(reportDir, "latest.json");
fs.writeFileSync(latestPath, JSON.stringify(report, null, 2));

const args = new Set(process.argv.slice(2));
const jsonOnly = args.has("--json");

if (jsonOnly) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} else {
  console.log("Conformance Suite: " + matrix.suite + " v" + matrix.version);
  console.log("Generated: " + report.generatedAt);
  console.log("");

  for (const feature of featureResults) {
    console.log("[" + feature.status + "] " + feature.featureId + " - " + feature.title);
    console.log("  cases: " + feature.counts.pass + " pass, " + feature.counts.fail + " fail, " + feature.counts.skip + " skip (" + feature.counts.total + " total)");
  }

  console.log("");
  console.log("Feature totals: pass=" + totals.pass + " fail=" + totals.fail + " unsupported=" + totals.unsupported + " no-tests=" + totals.noTests + " / " + totals.features);
  console.log("Case totals: pass=" + totals.casePass + " fail=" + totals.caseFail + " skip=" + totals.caseSkip + " / " + totals.cases);
  console.log("JSON report: conformance/reports/latest.json");
}

const shouldFail = totals.fail > 0 || totals.noTests > 0 || totals.caseFail > 0;
process.exit(shouldFail ? 1 : 0);
