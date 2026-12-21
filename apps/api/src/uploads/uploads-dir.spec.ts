import * as path from 'path';

describe('UPLOADS_DIR', () => {
  const originalCwd = process.cwd();

  afterEach(() => {
    process.chdir(originalCwd);
    jest.resetModules();
  });

  it('resolves to apps/api/uploads and does not depend on process.cwd()', () => {
    const expected = path.resolve(__dirname, '..', '..', 'uploads');

    const loadedFromApi = jest.requireActual<{ UPLOADS_DIR: string }>('./uploads-dir');
    expect(loadedFromApi.UPLOADS_DIR).toBe(expected);

    process.chdir(path.resolve(__dirname, '..', '..', '..', '..'));
    jest.resetModules();
    const loadedFromRepoRoot = jest.requireActual<{ UPLOADS_DIR: string }>('./uploads-dir');
    expect(loadedFromRepoRoot.UPLOADS_DIR).toBe(expected);
  });
});
