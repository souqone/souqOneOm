import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';

/**
 * Home feed phase 1: the migration that adds the feed tables must stay
 * additive. Merging backend main runs `prisma migrate deploy` on production,
 * so anything that drops, renames or tightens an existing column would hit
 * live data. This spec pins the migration to new tables, new indexes on those
 * tables, and two nullable columns on wilayas.
 */
const MIGRATION = join(
  __dirname,
  '../../prisma/migrations/20261212020000_add_home_feed_tables/migration.sql',
);

const NEW_TABLES = [
  'feed_items',
  'listing_daily_stats',
  'user_interests',
  'user_search_events',
  'feed_device_links',
  'feed_personalization_settings',
  'feed_seller_stats',
];

function statements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

describe('home feed tables migration', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  const stmts = statements(sql);

  it('drops, renames and truncates nothing', () => {
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).not.toMatch(/\bRENAME\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bUPDATE\s+"/i);
    expect(sql).not.toMatch(/ALTER COLUMN/i);
  });

  it('only alters existing tables to add nullable wilaya coordinates', () => {
    const alters = stmts.filter((s) => /^ALTER TABLE/i.test(s));
    const onExisting = alters.filter(
      (s) => !NEW_TABLES.some((t) => s.startsWith(`ALTER TABLE "${t}"`)),
    );
    expect(onExisting).toEqual([
      'ALTER TABLE "wilayas" ADD COLUMN "latitude" DOUBLE PRECISION, ADD COLUMN "longitude" DOUBLE PRECISION',
    ]);
    // Foreign keys exist only on the new tables.
    alters
      .filter((s) => /ADD CONSTRAINT/i.test(s))
      .forEach((s) =>
        expect(NEW_TABLES.some((t) => s.startsWith(`ALTER TABLE "${t}"`))).toBe(true),
      );
  });

  it('creates every new table and indexes only new tables', () => {
    for (const t of NEW_TABLES) {
      expect(sql).toContain(`CREATE TABLE "${t}"`);
    }
    stmts
      .filter((s) => /^CREATE (UNIQUE )?INDEX/i.test(s))
      .forEach((s) => {
        const table = /ON "([^"]+)"/.exec(s)?.[1];
        expect(NEW_TABLES).toContain(table);
      });
  });

  it('matches the Prisma schema the client was generated from', () => {
    const models = Prisma.dmmf.datamodel.models;
    const byDb = new Map(models.map((m) => [m.dbName ?? m.name, m]));
    for (const t of NEW_TABLES) {
      expect(byDb.has(t)).toBe(true);
    }
    const feed = byDb.get('feed_items')!;
    const fields = feed.fields.map((f) => f.name);
    expect(fields).toEqual(
      expect.arrayContaining([
        'entityType',
        'entityId',
        'sellerId',
        'section',
        'publishedAt',
        'baseScore',
        'isVisible',
        'cardPayload',
      ]),
    );
    const wilaya = models.find((m) => m.name === 'Wilaya')!;
    const lat = wilaya.fields.find((f) => f.name === 'latitude')!;
    const lng = wilaya.fields.find((f) => f.name === 'longitude')!;
    expect(lat.isRequired).toBe(false);
    expect(lng.isRequired).toBe(false);
  });
});
