import * as fs from 'fs';
import * as path from 'path';

function readApiWatchPatterns(): string[] {
  const filePath = path.join(REPO_ROOT, '.railway', 'api-watch-patterns.ts');
  const content = fs.readFileSync(filePath, 'utf8');
  const match = /export const apiWatchPatterns[^=]*=\s*\[([\s\S]*?)\];/.exec(content);
  if (!match) {
    throw new Error('Could not find apiWatchPatterns array in .railway/api-watch-patterns.ts');
  }
  const entries: string[] = [];
  const itemPattern = /['"]([^'"]+)['"]/g;
  let item: RegExpExecArray | null = itemPattern.exec(match[1]);
  while (item !== null) {
    entries.push(item[1]);
    item = itemPattern.exec(match[1]);
  }
  return entries;
}

interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const REPO_ROOT = path.resolve(__dirname, '../../../..');

function readPackageJson(dir: string): PackageJson {
  const raw = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`Invalid package.json in ${dir}`);
  }
  return parsed;
}

function getWorkspaceDeps(pkg: PackageJson): string[] {
  const names = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ];
  return names.filter((name) => name.startsWith('@carone/'));
}

function findPackageDirMap(): Map<string, string> {
  const packagesRoot = path.join(REPO_ROOT, 'packages');
  const map = new Map<string, string>();
  for (const entry of fs.readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgPath = path.join(packagesRoot, entry.name);
    if (!fs.existsSync(path.join(pkgPath, 'package.json'))) continue;
    const pkg = readPackageJson(pkgPath);
    if (pkg.name) {
      map.set(pkg.name, entry.name);
    }
  }
  return map;
}

function collectTransitiveWorkspaceDirs(startPkgDir: string): string[] {
  const pkgDirMap = findPackageDirMap();
  const visitedNames = new Set<string>();
  const dirs = new Set<string>();
  const queue = getWorkspaceDeps(readPackageJson(startPkgDir));

  while (queue.length > 0) {
    const depName = queue.shift();
    if (!depName || visitedNames.has(depName)) continue;
    visitedNames.add(depName);

    const dirName = pkgDirMap.get(depName);
    if (!dirName) {
      throw new Error(`Workspace dependency ${depName} not found under packages/`);
    }
    dirs.add(dirName);

    const nestedPkg = readPackageJson(path.join(REPO_ROOT, 'packages', dirName));
    for (const nestedDep of getWorkspaceDeps(nestedPkg)) {
      if (!visitedNames.has(nestedDep)) {
        queue.push(nestedDep);
      }
    }
  }

  return Array.from(dirs).sort();
}

describe('Railway @carone/api watch patterns', () => {
  it('covers apps/api, root build files, and every transitive @carone/* workspace dependency', () => {
    const apiWatchPatterns = readApiWatchPatterns();
    const required = [
      '/apps/api/**',
      '/package.json',
      '/package-lock.json',
      '/.nvmrc',
    ];
    for (const pattern of required) {
      expect(apiWatchPatterns).toContain(pattern);
    }

    const depDirs = collectTransitiveWorkspaceDirs(path.join(REPO_ROOT, 'apps', 'api'));
    for (const dir of depDirs) {
      expect(apiWatchPatterns).toContain(`/packages/${dir}/**`);
    }
  });

  it('has no duplicate entries', () => {
    const apiWatchPatterns = readApiWatchPatterns();
    expect(new Set(apiWatchPatterns).size).toBe(apiWatchPatterns.length);
  });
});
