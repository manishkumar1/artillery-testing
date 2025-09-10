#!/usr/bin/env node
/**
 * generate-report.js
 * Finds the most recent Artillery JSON output in ./reports/
 * and generates an HTML report alongside it.
 *
 * Usage:  node scripts/generate-report.js [path/to/report.json]
 */

const { execSync } = require("child_process");
const fs   = require("fs");
const path = require("path");

const reportsDir = path.join(__dirname, "..", "reports");

function findLatestReport() {
  if (!fs.existsSync(reportsDir)) {
    console.error("No reports/ directory found. Run a test first.");
    process.exit(1);
  }
  const files = fs
    .readdirSync(reportsDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({
      name: f,
      mtime: fs.statSync(path.join(reportsDir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  if (files.length === 0) {
    console.error("No JSON reports found in reports/. Run a test first.");
    process.exit(1);
  }
  return path.join(reportsDir, files[0].name);
}

const jsonReport  = process.argv[2] || findLatestReport();
const htmlReport  = jsonReport.replace(/\.json$/, ".html");

console.log(`Generating HTML report from: ${jsonReport}`);
execSync(`npx artillery report "${jsonReport}" --output "${htmlReport}"`, {
  stdio: "inherit",
});
console.log(`HTML report written to:      ${htmlReport}`);
