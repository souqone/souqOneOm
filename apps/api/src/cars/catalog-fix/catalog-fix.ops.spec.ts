import * as fs from 'fs';
import * as path from 'path';
import { CATALOG_FIX_OPS as ops } from './catalog-fix.ops';

/** The live-fix steps must end exactly where the corrected seed file is. */
interface SeedRow {
  make_en: string;
  model_en: string;
  trim: string | null;
}
const rows: SeedRow[] = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'prisma', 'seeds', 'cars_final_v2.json'),
    'utf8',
  ),
);
const SKIP = new Set(['Standard/Base', 'Base', 'Standard']);
const renamed = new Map(ops.brandRenames.map((r) => [r.from, r.to]));
const brandNow = (b: string) => renamed.get(b) ?? b;
const has = (b: string, m: string, t?: string) =>
  rows.some(
    (r) => r.make_en === brandNow(b) && r.model_en === m && (t === undefined || r.trim === t),
  );

describe('catalog fix steps match the corrected seed', () => {
  it('expects the same totals as the seed', () => {
    expect(ops.expected).toEqual({
      brands: new Set(rows.map((r) => r.make_en)).size,
      models: new Set(rows.map((r) => `${r.make_en}|${r.model_en}`)).size,
      trims: new Set(
        rows
          .filter((r) => r.trim && !SKIP.has(r.trim))
          .map((r) => `${r.make_en}|${r.model_en}|${r.trim}`),
      ).size,
    });
  });

  it('moves every model to a brand/model that is in the seed', () => {
    const missing = ops.modelMoves.filter((m) => !has(m.toBrand, m.toModel));
    expect(missing).toEqual([]);
  });

  it('sends every series trim to a model (or trim) that is in the seed', () => {
    const missing = ops.modelSplits.flatMap((s) =>
      Object.entries(s.trimToModel)
        .filter(([, d]) => !has(d.brand, d.model, d.trim))
        .map(([t]) => `${s.brand} / ${s.model} / ${t}`),
    );
    expect(missing).toEqual([]);
  });

  it('adds only models that are in the seed', () => {
    expect(ops.modelAdds.filter((a) => !has(a.brand, a.model))).toEqual([]);
  });

  it('adds only trims that the seed has on that model', () => {
    const missing = ops.trimAdds.flatMap((a) =>
      a.trims
        .filter(
          (t) => !rows.some((r) => r.make_en === a.brand && r.model_en === a.model && r.trim === t),
        )
        .map((t) => `${a.brand} / ${a.model} / ${t}`),
    );
    expect(missing).toEqual([]);
  });

  // Trim renames and deletes run before model renames, so they use the old model name.
  const renamedModel = (brand: string, model: string) =>
    ops.modelMoves.find(
      (m) => m.fromBrand === brand && m.fromModel === model && m.toBrand === brand,
    )?.toModel ?? model;

  it('renames trims only to names that the seed has, and away from names it dropped', () => {
    expect(
      ops.trimRenames.filter((r) => !has(r.brand, renamedModel(r.brand, r.model), r.to)),
    ).toEqual([]);
    expect(
      ops.trimRenames.filter((r) => has(r.brand, renamedModel(r.brand, r.model), r.from)),
    ).toEqual([]);
  });

  it('deletes each trim once, and none that the seed still has', () => {
    const keys = ops.trimDeletes.map((t) => `${t.brand}|${t.model}|${t.trim}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      ops.trimDeletes.filter((t) => has(t.brand, renamedModel(t.brand, t.model), t.trim)),
    ).toEqual([]);
  });

  it('deletes no model that is still in the seed', () => {
    expect(ops.modelDeletes.filter((d) => has(d.brand, d.model))).toEqual([]);
  });

  it('turns each row into a trim that the seed has, and the row itself is gone from the seed', () => {
    expect(ops.modelsToTrims.filter((t) => !has(t.brand, t.toModel, t.trim))).toEqual([]);
    const keptMissing = ops.modelsToTrims.flatMap((t) =>
      Object.values(t.keepTrims ?? {}).filter((name) => !has(t.brand, t.toModel, name)),
    );
    expect(keptMissing).toEqual([]);
    expect(ops.modelsToTrims.filter((t) => has(t.brand, t.model))).toEqual([]);
  });

  it('merges only into a brand that the seed has, from one it no longer has', () => {
    const seedBrands = new Set(rows.map((r) => r.make_en));
    expect(
      ops.brandMerges.filter((b) => seedBrands.has(b.from) || !seedBrands.has(b.into)),
    ).toEqual([]);
    expect(ops.brandMerges.filter((b) => !ops.brandDeletesIfEmpty.includes(b.from))).toEqual([]);
  });

  it('creates every new brand that the seed uses', () => {
    const seedBrands = new Set(rows.map((r) => r.make_en));
    expect(ops.newBrands.filter((b) => !seedBrands.has(b.name))).toEqual([]);
  });
});
