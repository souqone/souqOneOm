import { spawnSync } from 'child_process';
import { join } from 'path';
import { assertLocalDatabase } from '../../../scripts/assert-local-database';

const API_ROOT = join(__dirname, '../../..');

describe('assertLocalDatabase', () => {
  it.each(['localhost:5432', '127.0.0.1:5432', '[::1]:5432'])('lets a seed write to %s', (address) => {
    expect(() => assertLocalDatabase(`postgresql://user:secret@${address}/souqone_test`)).not.toThrow();
  });

  it.each([
    ['a hosted database', 'postgresql://user:secret@db.example.com:5432/railway'],
    ['a host that only starts like a local one', 'postgresql://user:secret@localhost.example.com/railway'],
    ['a local name in the user part', 'postgresql://localhost:secret@db.example.com/railway'],
    ['a text that is not an address', 'not-an-address'],
    ['no address', undefined],
  ])('refuses %s and never prints the password', (_case, databaseUrl) => {
    expect(() => assertLocalDatabase(databaseUrl)).toThrow(/Nothing was written/);
    expect(() => assertLocalDatabase(databaseUrl)).not.toThrow(/secret/);
  });
});

it('prisma/seed.ts stops on a hosted database before it connects', () => {
  const run = spawnSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: 'postgresql://user:secret@db.example.invalid:5432/railway' },
    encoding: 'utf8',
  });

  expect(run.status).toBe(1);
  expect(run.stderr).toContain('DATABASE_URL points at db.example.invalid. Nothing was written.');
});
