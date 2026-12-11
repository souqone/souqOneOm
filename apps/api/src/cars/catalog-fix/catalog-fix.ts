import { Prisma, PrismaClient } from '@prisma/client';

/**
 * One-time fix of the live car catalog (brands -> models -> trims) so it matches
 * the corrected seed file (prisma/seeds/cars_final_v2.json).
 *
 * Safety:
 * - Everything runs in ONE transaction. Dry run (the default) rolls it back at the end,
 *   so it prints exactly what would change and changes nothing.
 * - A model or trim is only deleted when no listing points to it; otherwise it is kept
 *   and reported as "kept".
 * - Listings on a moved/merged model are re-pointed (brandId, carModelId, carTrimId,
 *   and the make/model text), never deleted.
 */

export interface CatalogFixOps {
  newBrands: { name: string; nameAr: string; originCountry: string }[];
  brandRenames: { from: string; to: string; nameAr: string; originCountry: string }[];
  trimDeletes: { brand: string; model: string; trim: string }[];
  /** Spelling fixes in trim names (listings follow the trim). */
  trimRenames: { brand: string; model: string; from: string; to: string }[];
  trimMoves: { brand: string; model: string; trim: string; toModel: string }[];
  modelSplits: {
    brand: string;
    model: string;
    /** A series trim becomes a model, or (with `trim`) a trim of the right model. */
    trimToModel: Record<string, { brand: string; model: string; nameAr: string; trim?: string }>;
    keepModel: boolean;
  }[];
  modelDeletes: { brand: string; model: string }[];
  modelMoves: {
    fromBrand: string;
    fromModel: string;
    toBrand: string;
    toModel: string;
    toModelAr: string;
  }[];
  modelAdds: { brand: string; model: string; nameAr: string }[];
  /** Real trims, from sources, for models that came from old trims and had none. */
  trimAdds: { brand: string; model: string; trims: string[] }[];
  brandDeletesIfEmpty: string[];
  expected: { brands: number; models: number; trims: number };
}

export interface CatalogFixReport {
  applied: boolean;
  lines: string[];
  kept: string[];
  notFound: string[];
  counts: Record<string, number>;
  before: { brands: number; models: number; trims: number; listings: number };
  after: { brands: number; models: number; trims: number; listings: number };
  expected: CatalogFixOps['expected'];
}

type Tx = Prisma.TransactionClient;

class DryRunRollback extends Error {}

export function makeSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

async function totals(tx: Tx) {
  const [brands, models, trims, listings] = await Promise.all([
    tx.brand.count(),
    tx.carModel.count(),
    tx.carTrim.count(),
    tx.listing.count(),
  ]);
  return { brands, models, trims, listings };
}

export async function runCatalogFix(
  prisma: PrismaClient,
  ops: CatalogFixOps,
  options: { apply: boolean },
): Promise<CatalogFixReport> {
  const report: CatalogFixReport = {
    applied: options.apply,
    lines: [],
    kept: [],
    notFound: [],
    counts: {},
    before: { brands: 0, models: 0, trims: 0, listings: 0 },
    after: { brands: 0, models: 0, trims: 0, listings: 0 },
    expected: ops.expected,
  };
  const count = (k: string, n = 1) => (report.counts[k] = (report.counts[k] ?? 0) + n);
  const renamedTo = new Map(ops.brandRenames.map((r) => [r.to, r.from]));
  const renamedFrom = new Map(ops.brandRenames.map((r) => [r.from, r.to]));

  const body = async (tx: Tx) => {
    report.before = await totals(tx);

    const brandByName = async (name: string) =>
      (await tx.brand.findUnique({ where: { name } })) ??
      (renamedTo.has(name)
        ? await tx.brand.findUnique({ where: { name: renamedTo.get(name)! } })
        : null) ??
      (renamedFrom.has(name)
        ? await tx.brand.findUnique({ where: { name: renamedFrom.get(name)! } })
        : null);

    const modelOf = async (brandName: string, modelName: string) => {
      const brand = await brandByName(brandName);
      if (!brand) return null;
      const model = await tx.carModel.findUnique({
        where: { name_brandId: { name: modelName, brandId: brand.id } },
      });
      return model ? { brand, model } : null;
    };

    const ensureModel = async (brandName: string, modelName: string, nameAr: string) => {
      const brand = await brandByName(brandName);
      if (!brand) throw new Error(`Brand not found: ${brandName}`);
      const existing = await tx.carModel.findUnique({
        where: { name_brandId: { name: modelName, brandId: brand.id } },
      });
      if (existing) return { brand, model: existing };
      const model = await tx.carModel.create({
        data: { name: modelName, nameAr, slug: makeSlug(modelName), brandId: brand.id },
      });
      report.lines.push(`+ model ${brand.name} / ${modelName}`);
      count('models_created');
      return { brand, model };
    };

    /** Point every listing on a model (or one trim of it) at a new brand/model. */
    const repointListings = async (
      where: Prisma.ListingWhereInput,
      brand: { id: string; name: string },
      model: { id: string; name: string },
      trim: { id: string | null; name: string | null } | 'keep',
    ) => {
      const data: Prisma.ListingUncheckedUpdateManyInput = {
        brandId: brand.id,
        make: brand.name,
        carModelId: model.id,
        model: model.name,
      };
      if (trim !== 'keep') {
        data.carTrimId = trim.id;
        data.trim = trim.name;
      }
      const res = await tx.listing.updateMany({ where, data });
      if (res.count) {
        report.lines.push(`  ~ ${res.count} listing(s) -> ${brand.name} / ${model.name}`);
        count('listings_repointed', res.count);
      }
    };

    /** Move one trim (and its listings) under another model, merging with a same-name trim. */
    const moveTrim = async (
      trim: { id: string; name: string },
      target: { brand: { id: string; name: string }; model: { id: string; name: string } },
    ) => {
      const same = await tx.carTrim.findUnique({
        where: { name_modelId: { name: trim.name, modelId: target.model.id } },
      });
      if (same) {
        await repointListings({ carTrimId: trim.id }, target.brand, target.model, {
          id: same.id,
          name: same.name,
        });
        await tx.carTrim.delete({ where: { id: trim.id } });
        count('trims_merged');
      } else {
        await tx.carTrim.update({ where: { id: trim.id }, data: { modelId: target.model.id } });
        await repointListings({ carTrimId: trim.id }, target.brand, target.model, 'keep');
        count('trims_moved');
      }
    };

    const listingsOnModel = (modelId: string) =>
      tx.listing.count({ where: { OR: [{ carModelId: modelId }, { carTrim: { modelId } }] } });

    // 1) New brands
    for (const b of ops.newBrands) {
      if (await tx.brand.findUnique({ where: { name: b.name } })) continue;
      await tx.brand.create({
        data: {
          name: b.name,
          nameAr: b.nameAr,
          originCountry: b.originCountry,
          slug: makeSlug(b.name),
        },
      });
      report.lines.push(`+ brand ${b.name}`);
      count('brands_created');
    }

    // 2) Wrong trims (names of other models, or the model's own name)
    for (const t of ops.trimDeletes) {
      const found = await modelOf(t.brand, t.model);
      const trim = found
        ? await tx.carTrim.findUnique({
            where: { name_modelId: { name: t.trim, modelId: found.model.id } },
          })
        : null;
      if (!trim) {
        report.notFound.push(`trim ${t.brand} / ${t.model} / ${t.trim}`);
        continue;
      }
      const used = await tx.listing.count({ where: { carTrimId: trim.id } });
      if (used) {
        report.kept.push(`trim ${t.brand} / ${t.model} / ${t.trim} (${used} listing(s))`);
        continue;
      }
      await tx.carTrim.delete({ where: { id: trim.id } });
      report.lines.push(`- trim ${t.brand} / ${t.model} / ${t.trim}`);
      count('trims_deleted');
    }

    // 2b) Spelling fixes in trim names
    for (const r of ops.trimRenames) {
      const found = await modelOf(r.brand, r.model);
      const trim = found
        ? await tx.carTrim.findUnique({
            where: { name_modelId: { name: r.from, modelId: found.model.id } },
          })
        : null;
      if (!found || !trim) {
        report.notFound.push(`trim ${r.brand} / ${r.model} / ${r.from}`);
        continue;
      }
      const same = await tx.carTrim.findUnique({
        where: { name_modelId: { name: r.to, modelId: found.model.id } },
      });
      if (same) {
        await repointListings({ carTrimId: trim.id }, found.brand, found.model, {
          id: same.id,
          name: same.name,
        });
        await tx.carTrim.delete({ where: { id: trim.id } });
        count('trims_merged');
      } else {
        await tx.carTrim.update({
          where: { id: trim.id },
          data: {
            name: r.to,
            slug: makeSlug(r.to),
            trimCode: r.to.toLowerCase().replace(/\s+/g, '_'),
          },
        });
        await repointListings({ carTrimId: trim.id }, found.brand, found.model, {
          id: trim.id,
          name: r.to,
        });
        count('trims_renamed');
      }
      report.lines.push(`~ trim ${r.brand} / ${r.model} / ${r.from} -> ${r.to}`);
    }

    // 3) Trims that belong to another model of the same brand
    for (const t of ops.trimMoves) {
      const from = await modelOf(t.brand, t.model);
      const to = await modelOf(t.brand, t.toModel);
      const trim = from
        ? await tx.carTrim.findUnique({
            where: { name_modelId: { name: t.trim, modelId: from.model.id } },
          })
        : null;
      if (!trim || !to) {
        report.notFound.push(`trim move ${t.brand} / ${t.model} / ${t.trim}`);
        continue;
      }
      await moveTrim(trim, to);
      report.lines.push(`> trim ${t.brand} / ${t.model} / ${t.trim} -> ${t.toModel}`);
    }

    // 4) Series whose trims are really models (e.g. Chery Tiggo -> Tiggo 7 Pro)
    for (const s of ops.modelSplits) {
      const found = await modelOf(s.brand, s.model);
      if (!found) {
        report.notFound.push(`series ${s.brand} / ${s.model}`);
        continue;
      }
      const trims = await tx.carTrim.findMany({ where: { modelId: found.model.id } });
      for (const trim of trims) {
        const dest = s.trimToModel[trim.name];
        if (!dest) continue;
        const target = await ensureModel(dest.brand, dest.model, dest.nameAr);
        if (dest.trim) {
          // e.g. Mercedes "SE-Class" / SE 500 -> S-Class / SE 500
          const same = await tx.carTrim.findUnique({
            where: { name_modelId: { name: dest.trim, modelId: target.model.id } },
          });
          if (same) {
            await repointListings({ carTrimId: trim.id }, target.brand, target.model, {
              id: same.id,
              name: same.name,
            });
            await tx.carTrim.delete({ where: { id: trim.id } });
            count('trims_merged');
          } else {
            await tx.carTrim.update({
              where: { id: trim.id },
              data: {
                modelId: target.model.id,
                name: dest.trim,
                slug: makeSlug(dest.trim),
                trimCode: dest.trim.toLowerCase().replace(/\s+/g, '_'),
              },
            });
            await repointListings({ carTrimId: trim.id }, target.brand, target.model, {
              id: trim.id,
              name: dest.trim,
            });
            count('trims_moved');
          }
          report.lines.push(
            `> trim ${s.brand} / ${s.model} / ${trim.name} -> ${dest.model} / ${dest.trim}`,
          );
          continue;
        }
        await repointListings({ carTrimId: trim.id }, target.brand, target.model, {
          id: null,
          name: null,
        });
        await tx.carTrim.delete({ where: { id: trim.id } });
        count('trims_to_models');
      }
      if (s.keepModel) continue;
      const used = await listingsOnModel(found.model.id);
      if (used) {
        report.kept.push(`model ${s.brand} / ${s.model} (${used} listing(s))`);
        continue;
      }
      await tx.carModel.delete({ where: { id: found.model.id } });
      report.lines.push(`- model ${s.brand} / ${s.model} (series split)`);
      count('models_deleted');
    }

    // 5) Rows that are not car models
    for (const d of ops.modelDeletes) {
      const found = await modelOf(d.brand, d.model);
      if (!found) {
        report.notFound.push(`model ${d.brand} / ${d.model}`);
        continue;
      }
      const used = await listingsOnModel(found.model.id);
      if (used) {
        report.kept.push(`model ${d.brand} / ${d.model} (${used} listing(s))`);
        continue;
      }
      await tx.carModel.delete({ where: { id: found.model.id } });
      report.lines.push(`- model ${d.brand} / ${d.model}`);
      count('models_deleted');
    }

    // 6) Models under the wrong brand, and spelling fixes
    for (const m of ops.modelMoves) {
      const from = await modelOf(m.fromBrand, m.fromModel);
      if (!from) {
        report.notFound.push(`model ${m.fromBrand} / ${m.fromModel}`);
        continue;
      }
      const toBrand = await brandByName(m.toBrand);
      if (!toBrand) throw new Error(`Brand not found: ${m.toBrand}`);
      const target = await tx.carModel.findUnique({
        where: { name_brandId: { name: m.toModel, brandId: toBrand.id } },
      });
      if (target && target.id !== from.model.id) {
        for (const trim of await tx.carTrim.findMany({ where: { modelId: from.model.id } })) {
          await moveTrim(trim, { brand: toBrand, model: target });
        }
        for (const y of await tx.carYear.findMany({ where: { modelId: from.model.id } })) {
          const dup = await tx.carYear.findUnique({
            where: { year_modelId: { year: y.year, modelId: target.id } },
          });
          if (dup) await tx.carYear.delete({ where: { id: y.id } });
          else await tx.carYear.update({ where: { id: y.id }, data: { modelId: target.id } });
        }
        await repointListings({ carModelId: from.model.id }, toBrand, target, 'keep');
        await tx.carModel.delete({ where: { id: from.model.id } });
        report.lines.push(
          `> merge ${m.fromBrand} / ${m.fromModel} -> ${toBrand.name} / ${target.name}`,
        );
        count('models_merged');
      } else {
        const moved = await tx.carModel.update({
          where: { id: from.model.id },
          data: {
            brandId: toBrand.id,
            name: m.toModel,
            nameAr: m.toModelAr,
            slug: makeSlug(m.toModel),
          },
        });
        await repointListings({ carModelId: moved.id }, toBrand, moved, 'keep');
        report.lines.push(
          `> move ${m.fromBrand} / ${m.fromModel} -> ${toBrand.name} / ${moved.name}`,
        );
        count('models_moved');
      }
    }

    // 7) Brand spelling fixes (listings keep their brandId; their make text is updated)
    for (const r of ops.brandRenames) {
      const brand =
        (await tx.brand.findUnique({ where: { name: r.from } })) ??
        (await tx.brand.findUnique({ where: { name: r.to } }));
      if (!brand) {
        report.notFound.push(`brand ${r.from}`);
        continue;
      }
      const slug = makeSlug(r.to);
      if (
        brand.name === r.to &&
        brand.slug === slug &&
        brand.nameAr === r.nameAr &&
        brand.originCountry === r.originCountry
      ) {
        continue; // already fixed
      }
      const clash = await tx.brand.findUnique({ where: { slug } });
      if (clash && clash.id !== brand.id)
        throw new Error(`Slug ${slug} already used by ${clash.name}`);
      await tx.brand.update({
        where: { id: brand.id },
        data: { name: r.to, nameAr: r.nameAr, originCountry: r.originCountry, slug },
      });
      const res = await tx.listing.updateMany({
        where: { brandId: brand.id },
        data: { make: r.to },
      });
      report.lines.push(
        `~ brand ${brand.name} -> ${r.to} (slug ${brand.slug} -> ${slug}${res.count ? `, ${res.count} listing(s)` : ''})`,
      );
      count('brands_renamed');
    }

    // 8) Missing models (sourced)
    for (const a of ops.modelAdds) await ensureModel(a.brand, a.model, a.nameAr);

    // 9) Sourced trims for models that had none
    for (const a of ops.trimAdds) {
      const found = await modelOf(a.brand, a.model);
      if (!found) {
        report.notFound.push(`model ${a.brand} / ${a.model} (for trims)`);
        continue;
      }
      for (const name of a.trims) {
        const exists = await tx.carTrim.findUnique({
          where: { name_modelId: { name, modelId: found.model.id } },
        });
        if (exists) continue;
        // Same defaults as prisma/seeds/import-cars.ts
        await tx.carTrim.create({
          data: {
            name,
            slug: makeSlug(name),
            trimCode: name.toLowerCase().replace(/\s+/g, '_'),
            yearFrom: 2000,
            yearTo: 2030,
            modelId: found.model.id,
          },
        });
        report.lines.push(`+ trim ${found.brand.name} / ${a.model} / ${name}`);
        count('trims_created');
      }
    }

    // 10) Brands left empty (DFM)
    for (const name of ops.brandDeletesIfEmpty) {
      const brand = await tx.brand.findUnique({ where: { name } });
      if (!brand) continue;
      const [models, listings] = await Promise.all([
        tx.carModel.count({ where: { brandId: brand.id } }),
        tx.listing.count({ where: { brandId: brand.id } }),
      ]);
      if (models || listings) {
        report.kept.push(`brand ${name} (${models} model(s), ${listings} listing(s))`);
        continue;
      }
      await tx.brand.delete({ where: { id: brand.id } });
      report.lines.push(`- brand ${name}`);
      count('brands_deleted');
    }

    report.after = await totals(tx);
    if (report.after.listings !== report.before.listings) {
      throw new Error('Listing count changed; aborting');
    }
    if (!options.apply) throw new DryRunRollback();
  };

  try {
    await prisma.$transaction(body, { maxWait: 60_000, timeout: 15 * 60_000 });
  } catch (e) {
    if (!(e instanceof DryRunRollback)) throw e;
  }
  return report;
}

export function formatReport(r: CatalogFixReport): string {
  const out: string[] = [];
  out.push(r.applied ? '=== APPLIED (committed) ===' : '=== DRY RUN (nothing changed) ===');
  out.push(`before: ${JSON.stringify(r.before)}`);
  out.push(`after:  ${JSON.stringify(r.after)}`);
  out.push(`expected from seed: ${JSON.stringify(r.expected)}`);
  out.push(`counts: ${JSON.stringify(r.counts)}`);
  out.push(`kept because listings use them: ${r.kept.length}`);
  r.kept.forEach((k) => out.push(`  KEPT ${k}`));
  out.push(`not found (already fixed or never in this DB): ${r.notFound.length}`);
  r.notFound.forEach((k) => out.push(`  MISSING ${k}`));
  out.push('--- changes ---');
  out.push(...r.lines);
  return out.join('\n');
}
