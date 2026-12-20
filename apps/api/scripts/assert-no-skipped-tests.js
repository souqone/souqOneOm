#!/usr/bin/env node
/**
 * CI gate: fails when a Jest run (written with --json --outputFile) skipped,
 * left as todo, or ran no tests. A skipped test hides a failure, so none is allowed.
 * Usage: node scripts/assert-no-skipped-tests.js <jest-results.json> [...more]
 */
const fs = require('fs');

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: assert-no-skipped-tests.js <jest-results.json> [...more]');
  process.exit(2);
}

let failed = false;
for (const file of files) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const skippedSuites = r.testResults
    .filter((s) => s.assertionResults.some((a) => a.status === 'pending' || a.status === 'skipped' || a.status === 'todo'))
    .map((s) => s.name);
  console.log(
    `${file}: ${r.numTotalTests} tests, ${r.numPassedTests} passed, ${r.numFailedTests} failed, ` +
      `${r.numPendingTests} skipped, ${r.numTodoTests} todo`,
  );
  if (r.numTotalTests === 0) {
    console.error(`  no tests ran`);
    failed = true;
  }
  if (r.numPendingTests > 0 || r.numTodoTests > 0) {
    failed = true;
    for (const name of skippedSuites) console.error(`  skipped or todo tests in ${name}`);
  }
}
process.exit(failed ? 1 : 0);
