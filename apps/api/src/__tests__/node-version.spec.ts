import * as fs from 'fs';
import * as path from 'path';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

interface RootPackageJson {
  engines?: {
    node?: string;
  };
}

function readRootPackageJson(): RootPackageJson {
  const raw = fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid root package.json');
  }
  return parsed;
}

describe('Single source of truth for Node version', () => {
  it('matches package.json engines.node to .nvmrc and removes .node-version', () => {
    const nvmrc = fs.readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8').trim();
    const major = nvmrc.replace(/^v/, '').split('.')[0];
    expect(major).toMatch(/^\d+$/);

    const pkg = readRootPackageJson();
    expect(pkg.engines?.node).toBe(`${major}.x`);
    expect(fs.existsSync(path.join(REPO_ROOT, '.node-version'))).toBe(false);
  });

  it('uses node-version-file: .nvmrc for every actions/setup-node step in .github/workflows/', () => {
    const workflowsDir = path.join(REPO_ROOT, '.github', 'workflows');
    const files = fs
      .readdirSync(workflowsDir)
      .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'));

    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
      const setupNodeCount = (content.match(/uses:\s*actions\/setup-node/g) ?? []).length;
      const nvmrcCount = (content.match(/node-version-file:\s*\.nvmrc/g) ?? []).length;
      const literalCount = (content.match(/node-version:/g) ?? []).length;

      expect(nvmrcCount).toBe(setupNodeCount);
      expect(literalCount).toBe(0);
    }
  });
});
