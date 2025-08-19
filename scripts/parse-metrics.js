#!/usr/bin/env node
/**
 * parse-metrics.js
 * Reads an Artillery JSON report and prints a clean metrics summary
 * to stdout. Useful in CI pipelines where you need a text summary
 * without opening a browser.
 *
 * Usage:
 *   node scripts/parse-metrics.js reports/load-20250615_143000.json
 *   node scripts/parse-metrics.js          # picks the latest report
 */

const fs   = require("fs");
const path = require("path");

// ── Helpers ──────────────────────────────────────────────────────────────

const RESET  = "\x1b[0m";
const GREEN  = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RED    = "\x1b[31m";
const BOLD   = "\x1b[1m";
const CYAN   = "\x1b[36m";

function colour(value, warnThreshold, errorThreshold, unit = "") {
  const v = parseFloat(value);
  let c = GREEN;
  if (v >= errorThreshold) c = RED;
  else if (v >= warnThreshold) c = YELLOW;
  return `${c}${value}${unit}${RESET}`;
}

function findLatestReport() {
  const dir = path.join(__dirname, "..", "reports");
  if (!fs.existsSync(dir)) {
    console.error("No reports/ directory. Run a test first.\n  npm run load");
    process.exit(1);
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ name: f, mt: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mt - a.mt);
  if (!files.length) {
    console.error("No JSON reports found. Run: npm run load");
    process.exit(1);
  }
  return path.join(dir, files[0].name);
}

// ── Load report ──────────────────────────────────────────────────────────

const reportPath = process.argv[2] || findLatestReport();
console.log(`\n${BOLD}${CYAN}Artillery Metrics Summary${RESET}`);
console.log(`Report: ${reportPath}\n`);

let report;
try {
  report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
} catch (e) {
  console.error(`Failed to parse report: ${e.message}`);
  process.exit(1);
}

const agg = report.aggregate;
if (!agg) {
  console.error("No aggregate data in report.");
  process.exit(1);
}

const counters  = agg.counters  || {};
const summaries = agg.summaries || {};
const rates     = agg.rates     || {};
const durations = agg.durations || {};

// ── Response Times ────────────────────────────────────────────────────────

const rt = summaries["http.response_time"] || {};
const p50  = rt.p50  || 0;
const p95  = rt.p95  || 0;
const p99  = rt.p99  || 0;
const mean = rt.mean || 0;
const min  = rt.min  || 0;
const max  = rt.max  || 0;

console.log(`${BOLD}Response Times (ms)${RESET}`);
console.log(`  min    : ${colour(min,  500, 1000, "ms")}`);
console.log(`  mean   : ${colour(Math.round(mean), 500, 1500, "ms")}`);
console.log(`  p50    : ${colour(p50,  500, 1000, "ms")}`);
console.log(`  p95    : ${colour(p95, 1500, 2500, "ms")}  ${p95 > 2000 ? `${YELLOW}⚠ exceeds 2000ms SLA${RESET}` : ""}`);
console.log(`  p99    : ${colour(p99, 2000, 3500, "ms")}  ${p99 > 3000 ? `${RED}✗ exceeds 3000ms threshold${RESET}` : ""}`);
console.log(`  max    : ${colour(max, 3000, 5000, "ms")}`);

// ── Throughput ────────────────────────────────────────────────────────────

const rps = rates["http.request_rate"] || 0;
const totalRequests  = counters["http.requests"]        || 0;
const totalResponses = counters["http.responses"]       || 0;
const codes2xx       = counters["http.codes.2xx"]       || 0;
const codes4xx       = counters["http.codes.4xx"]       || 0;
const codes5xx       = counters["http.codes.5xx"]       || 0;
const timeouts       = counters["http.request_timeout"] || 0;

const errorRate = totalRequests > 0
  ? (((codes5xx + timeouts) / totalRequests) * 100).toFixed(2)
  : "0.00";

console.log(`\n${BOLD}Throughput${RESET}`);
console.log(`  requests/sec : ${BOLD}${rps.toFixed(2)}${RESET}`);
console.log(`  total requests   : ${totalRequests.toLocaleString()}`);
console.log(`  total responses  : ${totalResponses.toLocaleString()}`);

console.log(`\n${BOLD}HTTP Status Codes${RESET}`);
console.log(`  2xx  : ${GREEN}${codes2xx.toLocaleString()}${RESET}`);
console.log(`  4xx  : ${YELLOW}${codes4xx.toLocaleString()}${RESET}`);
console.log(`  5xx  : ${RED}${codes5xx.toLocaleString()}${RESET}`);
console.log(`  timeouts : ${colour(timeouts, 1, 5, "")}`);

console.log(`\n${BOLD}Error Rate${RESET}`);
const errFloat = parseFloat(errorRate);
console.log(`  ${colour(errorRate, 1, 5, "%")}  ${errFloat >= 5 ? `${RED}✗ above 5% threshold${RESET}` : errFloat >= 1 ? `${YELLOW}⚠ watch this${RESET}` : `${GREEN}✓ within threshold${RESET}`}`);

// ── Custom Metrics ────────────────────────────────────────────────────────

const tokensCaptured = counters["custom.auth.token_captured"]  || 0;
const tokensMissing  = counters["custom.auth.token_missing"]   || 0;
const slowResponses  = counters["custom.http.slow_response"]   || 0;
const scenariosOk    = counters["custom.scenario_completed"]   || 0;
const validationOk   = counters["custom.validation.user_list_ok"] || 0;

if (tokensCaptured + tokensMissing + slowResponses + scenariosOk > 0) {
  console.log(`\n${BOLD}Custom Metrics${RESET}`);
  console.log(`  scenarios completed    : ${scenariosOk}`);
  console.log(`  auth tokens captured   : ${GREEN}${tokensCaptured}${RESET}`);
  console.log(`  auth tokens missing    : ${RED}${tokensMissing}${RESET}`);
  console.log(`  slow responses (>1.5s) : ${colour(slowResponses, 5, 20, "")}`);
  console.log(`  user list validations  : ${validationOk}`);
}

// ── Duration ──────────────────────────────────────────────────────────────

const testDuration = durations["vusers.session_length"]
  ? `${(durations["vusers.session_length"].mean / 1000).toFixed(2)}s avg session`
  : "";
if (testDuration) {
  console.log(`\n${BOLD}Session Length${RESET}`);
  console.log(`  ${testDuration}`);
}

// ── Final Verdict ─────────────────────────────────────────────────────────

console.log(`\n${BOLD}─────────────────────────────────────${RESET}`);
const pass = p95 <= 2000 && p99 <= 3000 && errFloat < 5;
if (pass) {
  console.log(`${GREEN}${BOLD}✓ PASS — All thresholds met${RESET}`);
} else {
  console.log(`${RED}${BOLD}✗ FAIL — One or more thresholds exceeded${RESET}`);
  if (p95 > 2000) console.log(`  ${RED}p95 ${p95}ms > 2000ms SLA${RESET}`);
  if (p99 > 3000) console.log(`  ${RED}p99 ${p99}ms > 3000ms threshold${RESET}`);
  if (errFloat >= 5) console.log(`  ${RED}Error rate ${errorRate}% >= 5%${RESET}`);
}
console.log(`${BOLD}─────────────────────────────────────${RESET}\n`);

process.exit(pass ? 0 : 1);
