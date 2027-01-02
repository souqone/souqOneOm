import * as fs from 'fs';
import * as path from 'path';
import type { CatalogFixOps } from './catalog-fix';
import { CATALOG_FIX_STEPS } from './catalog-fix.steps';

/** The live-fix steps must end exactly where the corrected seed file is. */
interface SeedRow {
  make_en: string;
  make_ar: string;
  model_en: string;
  model_ar: string;
  trim: string | null;
}
interface Place {
  brand: string;
  model: string;
  trim?: string;
}
const rows: SeedRow[] = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'prisma', 'seeds', 'cars_final_v2.json'),
    'utf8',
  ),
);
const SKIP = new Set(['Standard/Base', 'Base', 'Standard']);
const inSeed = ({ brand, model, trim }: Place) =>
  rows.some(
    (r) => r.make_en === brand && r.model_en === model && (trim === undefined || r.trim === trim),
  );

/** Where a name that one step leaves is after the next step, in the order that step runs. */
function follow(next: CatalogFixOps, place: Place): Place {
  let { brand, model, trim } = place;
  const rename = next.trimRenames.find(
    (r) => r.brand === brand && r.model === model && r.from === trim,
  );
  if (rename) trim = rename.to;
  const series = next.modelSplits.find((s) => s.brand === brand && s.model === model);
  if (trim && series?.trimToModel[trim]) return series.trimToModel[trim];
  const move = next.modelMoves.find((m) => m.fromBrand === brand && m.fromModel === model);
  if (move) [brand, model] = [move.toBrand, move.toModel];
  const row = next.modelsToTrims.find((t) => t.brand === brand && t.model === model);
  if (row) [model, trim] = [row.toModel, trim ? (row.keepTrims?.[trim] ?? row.trim) : row.trim];
  return { brand, model, trim };
}

it('ends with the totals of the seed', () => {
  expect(CATALOG_FIX_STEPS[CATALOG_FIX_STEPS.length - 1].expected).toEqual({
    brands: new Set(rows.map((r) => r.make_en)).size,
    models: new Set(rows.map((r) => `${r.make_en}|${r.model_en}`)).size,
    trims: new Set(
      rows
        .filter((r) => r.trim && !SKIP.has(r.trim))
        .map((r) => `${r.make_en}|${r.model_en}|${r.trim}`),
    ).size,
  });
});

describe.each(
  CATALOG_FIX_STEPS.map((ops, i): [number, CatalogFixOps, CatalogFixOps[]] => [
    i + 1,
    ops,
    CATALOG_FIX_STEPS.slice(i + 1),
  ]),
)('catalog fix step %i matches the corrected seed', (_step, ops, later) => {
  const renamed = new Map(ops.brandRenames.map((r) => [r.from, r.to]));
  const brandNow = (b: string) => renamed.get(b) ?? b;
  /** Gone from the seed under the name this step knows. */
  const has = (b: string, m: string, t?: string) =>
    inSeed({ brand: brandNow(b), model: m, trim: t });
  /** In the seed, under whatever name the later steps give it. */
  const ends = (b: string, m: string, t?: string) =>
    inSeed(
      later.reduce<Place>((p, next) => follow(next, p), { brand: brandNow(b), model: m, trim: t }),
    );

  it('moves every model to a brand/model that is in the seed', () => {
    const missing = ops.modelMoves.filter((m) => !ends(m.toBrand, m.toModel));
    expect(missing).toEqual([]);
  });

  it('sends every series trim to a model (or trim) that is in the seed', () => {
    const missing = ops.modelSplits.flatMap((s) =>
      Object.entries(s.trimToModel)
        .filter(([, d]) => !ends(d.brand, d.model, d.trim))
        .map(([t]) => `${s.brand} / ${s.model} / ${t}`),
    );
    expect(missing).toEqual([]);
  });

  it('adds only models that are in the seed', () => {
    expect(ops.modelAdds.filter((a) => !ends(a.brand, a.model))).toEqual([]);
  });

  it('adds only trims that the importer keeps and the seed has on that model', () => {
    const missing = ops.trimAdds.flatMap((a) =>
      a.trims
        .filter((t) => SKIP.has(t) || !ends(a.brand, a.model, t))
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
      ops.trimRenames.filter((r) => !ends(r.brand, renamedModel(r.brand, r.model), r.to)),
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
    expect(ops.modelsToTrims.filter((t) => !ends(t.brand, t.toModel, t.trim))).toEqual([]);
    const keptMissing = ops.modelsToTrims.flatMap((t) =>
      Object.values(t.keepTrims ?? {}).filter((name) => !ends(t.brand, t.toModel, name)),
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

  it('sets the Arabic names that the seed has', () => {
    const different = (ops.arabicNames ?? []).filter(
      (a) =>
        !rows.some(
          (r) =>
            r.make_en === a.brand &&
            (a.model ? r.model_en === a.model && r.model_ar === a.nameAr : r.make_ar === a.nameAr),
        ),
    );
    expect(different).toEqual([]);
  });
});
