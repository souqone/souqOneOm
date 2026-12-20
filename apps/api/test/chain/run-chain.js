const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

/**
 * Runs every *.chain-spec.ts file in its own Jest process.
 *
 * Why one process per spec file:
 * meilisearch v0.57 is ESM-only and is dynamically imported under Jest with
 * NODE_OPTIONS=--experimental-vm-modules. Running multiple chain specs in a
 * single Jest --runInBand process triggers an intermittent Jest VM teardown
 * error on the second suite. Isolating each spec file in its own process
 * avoids cross-suite ESM module teardown while still executing every spec
 * and reporting all failures at the end.
 */
const chainDir = __dirname;
const apiRoot = path.resolve(chainDir, '../..');
const specFiles = fs
  .readdirSync(chainDir)
  .filter((file) => file.endsWith('.chain-spec.ts'))
  .sort();

if (specFiles.length === 0) {
  console.error('No *.chain-spec.ts files found in', chainDir);
  process.exit(1);
}

const failed = [];
const passed = [];

for (const file of specFiles) {
  const relPath = path.join('test/chain', file);
  const resultsFile = path.join(os.tmpdir(), `chain-${process.pid}-${file}.json`);
  process.stdout.write(`\n=== Running chain spec: ${relPath} ===\n`);
  const result = spawnSync(
    'npx',
    [
      'jest',
      '--config',
      'jest-chain.config.js',
      '--runInBand',
      '--forceExit',
      '--json',
      `--outputFile=${resultsFile}`,
      relPath,
    ],
    {
      cwd: apiRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );

  // A skipped or todo test hides a failure, so it fails the run like one.
  const results = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : null;
  if (results) fs.unlinkSync(resultsFile);
  const skipped = results ? results.numPendingTests + results.numTodoTests : 0;
  if (result.status === 0 && results && results.numTotalTests > 0 && skipped === 0) {
    passed.push(file);
  } else {
    const reason = !results ? 'no results' : skipped > 0 ? `${skipped} skipped` : results.numTotalTests === 0 ? 'no tests' : '';
    failed.push({ file, status: result.status ?? 1, reason });
  }
}

process.stdout.write(
  `\n=== Chain summary: ${passed.length}/${specFiles.length} passed, ${failed.length} failed ===\n`,
);

if (failed.length > 0) {
  for (const item of failed) {
    process.stderr.write(`  FAILED: ${item.file} (exit ${item.status}${item.reason ? `, ${item.reason}` : ''})\n`);
  }
  process.exit(1);
}
