import { Prisma, PrismaClient } from '@prisma/client';
import { makeSlug, trimCodeOf } from '../catalog-names';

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
  /** A row that is really a trim (or an edition) of another model, e.g. Golf GTI -> Golf / GTI. */
  modelsToTrims: {
    brand: string;
    model: string;
    toModel: string;
    toModelAr: string;
    trim: string;
    /** Its own trims that stay, by their name under the target (Golf GTI / S -> Golf / GTI S). */
    keepTrims?: Record<string, string>;
  }[];
  /** A brand that sells another brand's cars under its name; its models move in `modelMoves`. */
  brandMerges: { from: string; into: string }[];
  modelAdds: { brand: string; model: string; nameAr: string }[];
  /** Real trims, from sources, for models that came from old trims and had none. */
  trimAdds: { brand: string; model: string; trims: string[] }[];
  /** Arabic names to correct; a row without `model` names the brand. */
  arabicNames?: { brand: string; model?: string; nameAr: string }[];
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
type BrandRow = { id: string; name: string };
type ModelRow = { id: string; name: string };
type Place = { brand: BrandRow; model: ModelRow };
type TrimRow = { id: string; name: string };

class DryRunRollback extends Error {}

/**
 * Parts keep a brand by its name (PartMakesNormalizer), so a renamed or merged brand is renamed on
 * them too, once (a part that already lists the new name just drops the old one). It runs even when
 * the brand is already renamed: a part saved with the old name while the API still held the old brand
 * list is caught by the next run.
 */
function renameBrandOnParts(tx: Tx, from: string, to: string): Promise<number> {
  return tx.$executeRaw`
    UPDATE "spare_parts"
    SET "compatibleMakes" = CASE
          WHEN ${to} = ANY("compatibleMakes") THEN array_remove("compatibleMakes", ${from})
          ELSE array_replace("compatibleMakes", ${from}, ${to})
        END
    WHERE ${from} = ANY("compatibleMakes")`;
}

/**
 * A part keeps its models by name next to its brands. When a model of one of its brands is renamed,
 * merged or moved, the part names the model the new way, and lists the model's brand if it moved.
 */
function followModelOnParts(tx: Tx, from: Place, to: Place): Promise<number> {
  return tx.$executeRaw`
    UPDATE "spare_parts"
    SET "compatibleModels" = CASE
          WHEN ${to.model.name} <> ${from.model.name} AND ${to.model.name} = ANY("compatibleModels")
            THEN array_remove("compatibleModels", ${from.model.name})
          ELSE array_replace("compatibleModels", ${from.model.name}, ${to.model.name})
        END,
        "compatibleMakes" = CASE
          WHEN ${to.brand.name} = ANY("compatibleMakes") THEN "compatibleMakes"
          ELSE array_append("compatibleMakes", ${to.brand.name})
        END
    WHERE ${from.brand.name} = ANY("compatibleMakes")
      AND ${from.model.name} = ANY("compatibleModels")`;
}

/** Listings on a model, directly or through one of its trims. */
function onModel(modelId: string): Prisma.ListingWhereInput {
  return { OR: [{ carModelId: modelId }, { carTrim: { modelId } }] };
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

/** The steps, in the order they must run. Steps 2 to 5 use the old model names, 8 and 9 the new ones. */
class CatalogFixRun {
  private readonly renamedTo: Map<string, string>;
  private readonly renamedFrom: Map<string, string>;

  constructor(
    private readonly tx: Tx,
    private readonly ops: CatalogFixOps,
    private readonly report: CatalogFixReport,
  ) {
    this.renamedTo = new Map(ops.brandRenames.map((r) => [r.to, r.from]));
    this.renamedFrom = new Map(ops.brandRenames.map((r) => [r.from, r.to]));
  }

  async runAll(): Promise<void> {
    await this.addNewBrands();
    await this.deleteWrongTrims();
    await this.fixTrimSpellings();
    await this.moveTrimsToTheirModel();
    await this.splitSeries();
    await this.deleteNonModels();
    await this.moveOrRenameModels();
    await this.turnModelsIntoTrims();
    await this.mergeBrands();
    await this.fixBrandSpellings();
    for (const a of this.ops.modelAdds) await this.ensureModel(a.brand, a.model, a.nameAr);
    await this.addSourcedTrims();
    await this.fixArabicNames();
    await this.deleteEmptyBrands();
  }

  private count(key: string, n = 1): void {
    this.report.counts[key] = (this.report.counts[key] ?? 0) + n;
  }

  /** A brand by its name, before or after its spelling fix. */
  private async brandByName(name: string) {
    const other = this.renamedTo.get(name) ?? this.renamedFrom.get(name);
    return (
      (await this.tx.brand.findUnique({ where: { name } })) ??
      (other ? await this.tx.brand.findUnique({ where: { name: other } }) : null)
    );
  }

  private async modelOf(brandName: string, modelName: string): Promise<Place | null> {
    const brand = await this.brandByName(brandName);
    if (!brand) return null;
    const model = await this.tx.carModel.findUnique({
      where: { name_brandId: { name: modelName, brandId: brand.id } },
    });
    return model ? { brand, model } : null;
  }

  private trimOf(place: Place | null, name: string) {
    if (!place) return null;
    return this.tx.carTrim.findUnique({
      where: { name_modelId: { name, modelId: place.model.id } },
    });
  }

  private async ensureModel(brandName: string, modelName: string, nameAr: string): Promise<Place> {
    const brand = await this.brandByName(brandName);
    if (!brand) throw new Error(`Brand not found: ${brandName}`);
    const existing = await this.tx.carModel.findUnique({
      where: { name_brandId: { name: modelName, brandId: brand.id } },
    });
    if (existing) return { brand, model: existing };
    const model = await this.tx.carModel.create({
      data: { name: modelName, nameAr, slug: makeSlug(modelName), brandId: brand.id },
    });
    this.report.lines.push(`+ model ${brand.name} / ${modelName}`);
    this.count('models_created');
    return { brand, model };
  }

  private async ensureTrim(place: Place, name: string): Promise<TrimRow> {
    const existing = await this.trimOf(place, name);
    if (existing) return existing;
    // Same defaults as prisma/seeds/import-cars.ts
    const trim = await this.tx.carTrim.create({
      data: {
        name,
        slug: makeSlug(name),
        trimCode: trimCodeOf(name),
        yearFrom: 2000,
        yearTo: 2030,
        modelId: place.model.id,
      },
    });
    this.report.lines.push(`+ trim ${place.brand.name} / ${place.model.name} / ${name}`);
    this.count('trims_created');
    return trim;
  }

  /** The model's years join `into` (a year `into` already has is dropped). */
  private async moveYears(from: Place, into: Place): Promise<void> {
    for (const y of await this.tx.carYear.findMany({ where: { modelId: from.model.id } })) {
      const dup = await this.tx.carYear.findUnique({
        where: { year_modelId: { year: y.year, modelId: into.model.id } },
      });
      if (dup) await this.tx.carYear.delete({ where: { id: y.id } });
      else await this.tx.carYear.update({ where: { id: y.id }, data: { modelId: into.model.id } });
    }
  }

  /** Point every listing on a model (or one trim of it) at a new brand/model. */
  private async repointListings(
    where: Prisma.ListingWhereInput,
    place: Place,
    trim: { id: string | null; name: string | null } | 'keep',
  ): Promise<void> {
    const data: Prisma.ListingUncheckedUpdateManyInput = {
      brandId: place.brand.id,
      make: place.brand.name,
      carModelId: place.model.id,
      model: place.model.name,
    };
    if (trim !== 'keep') {
      data.carTrimId = trim.id;
      data.trim = trim.name;
    }
    const res = await this.tx.listing.updateMany({ where, data });
    if (res.count) {
      this.report.lines.push(
        `  ~ ${res.count} listing(s) -> ${place.brand.name} / ${place.model.name}`,
      );
      this.count('listings_repointed', res.count);
    }
  }

  /** When `place` already has a trim called `name`, the trim's listings join it and the trim goes. */
  private async mergeIntoSameName(trim: TrimRow, place: Place, name: string): Promise<boolean> {
    const same = await this.trimOf(place, name);
    if (!same) return false;
    await this.repointListings({ carTrimId: trim.id }, place, { id: same.id, name: same.name });
    await this.tx.carTrim.delete({ where: { id: trim.id } });
    this.count('trims_merged');
    return true;
  }

  /** The trim keeps its name and moves under `place`. */
  private async moveTrim(trim: TrimRow, place: Place): Promise<void> {
    if (await this.mergeIntoSameName(trim, place, trim.name)) return;
    await this.tx.carTrim.update({ where: { id: trim.id }, data: { modelId: place.model.id } });
    await this.repointListings({ carTrimId: trim.id }, place, 'keep');
    this.count('trims_moved');
  }

  /** The trim becomes `name` under `place` (a spelling fix, or a series trim that is a trim). */
  private async renameTrimInto(trim: TrimRow, place: Place, name: string, countKey: string) {
    if (await this.mergeIntoSameName(trim, place, name)) return;
    await this.tx.carTrim.update({
      where: { id: trim.id },
      data: { modelId: place.model.id, name, slug: makeSlug(name), trimCode: trimCodeOf(name) },
    });
    await this.repointListings({ carTrimId: trim.id }, place, { id: trim.id, name });
    this.count(countKey);
  }

  private listingsOnModel(modelId: string) {
    return this.tx.listing.count({ where: onModel(modelId) });
  }

  /** Deletes a model that no listing uses; otherwise reports it as kept. */
  private async deleteModelIfUnused(place: Place, label: string, note = ''): Promise<void> {
    const used = await this.listingsOnModel(place.model.id);
    if (used) {
      this.report.kept.push(`model ${label} (${used} listing(s))`);
      return;
    }
    await this.tx.carModel.delete({ where: { id: place.model.id } });
    this.report.lines.push(`- model ${label}${note}`);
    this.count('models_deleted');
  }

  // 1) New brands
  private async addNewBrands(): Promise<void> {
    for (const b of this.ops.newBrands) {
      if (await this.tx.brand.findUnique({ where: { name: b.name } })) continue;
      await this.tx.brand.create({
        data: {
          name: b.name,
          nameAr: b.nameAr,
          originCountry: b.originCountry,
          slug: makeSlug(b.name),
        },
      });
      this.report.lines.push(`+ brand ${b.name}`);
      this.count('brands_created');
    }
  }

  // 2) Wrong trims (names of other models, or the model's own name)
  private async deleteWrongTrims(): Promise<void> {
    for (const t of this.ops.trimDeletes) {
      const label = `${t.brand} / ${t.model} / ${t.trim}`;
      const trim = await this.trimOf(await this.modelOf(t.brand, t.model), t.trim);
      if (!trim) {
        this.report.notFound.push(`trim ${label}`);
        continue;
      }
      const used = await this.tx.listing.count({ where: { carTrimId: trim.id } });
      if (used) {
        this.report.kept.push(`trim ${label} (${used} listing(s))`);
        continue;
      }
      await this.tx.carTrim.delete({ where: { id: trim.id } });
      this.report.lines.push(`- trim ${label}`);
      this.count('trims_deleted');
    }
  }

  // 2b) Spelling fixes in trim names
  private async fixTrimSpellings(): Promise<void> {
    for (const r of this.ops.trimRenames) {
      const place = await this.modelOf(r.brand, r.model);
      const trim = await this.trimOf(place, r.from);
      if (!place || !trim) {
        this.report.notFound.push(`trim ${r.brand} / ${r.model} / ${r.from}`);
        continue;
      }
      await this.renameTrimInto(trim, place, r.to, 'trims_renamed');
      this.report.lines.push(`~ trim ${r.brand} / ${r.model} / ${r.from} -> ${r.to}`);
    }
  }

  // 3) Trims that belong to another model of the same brand
  private async moveTrimsToTheirModel(): Promise<void> {
    for (const t of this.ops.trimMoves) {
      const trim = await this.trimOf(await this.modelOf(t.brand, t.model), t.trim);
      const to = await this.modelOf(t.brand, t.toModel);
      if (!trim || !to) {
        this.report.notFound.push(`trim move ${t.brand} / ${t.model} / ${t.trim}`);
        continue;
      }
      await this.moveTrim(trim, to);
      this.report.lines.push(`> trim ${t.brand} / ${t.model} / ${t.trim} -> ${t.toModel}`);
    }
  }

  // 4) Series whose trims are really models (e.g. Chery Tiggo -> Tiggo 7 Pro)
  private async splitSeries(): Promise<void> {
    for (const s of this.ops.modelSplits) {
      const found = await this.modelOf(s.brand, s.model);
      if (!found) {
        this.report.notFound.push(`series ${s.brand} / ${s.model}`);
        continue;
      }
      for (const trim of await this.tx.carTrim.findMany({ where: { modelId: found.model.id } })) {
        const dest = s.trimToModel[trim.name];
        if (dest) await this.sendSeriesTrim(s, trim, dest);
      }
      if (!s.keepModel)
        await this.deleteModelIfUnused(found, `${s.brand} / ${s.model}`, ' (series split)');
    }
  }

  private async sendSeriesTrim(
    series: CatalogFixOps['modelSplits'][number],
    trim: TrimRow,
    dest: CatalogFixOps['modelSplits'][number]['trimToModel'][string],
  ): Promise<void> {
    const target = await this.ensureModel(dest.brand, dest.model, dest.nameAr);
    if (dest.trim) {
      // e.g. Mercedes "SE-Class" / SE 500 -> S-Class / SE 500
      await this.renameTrimInto(trim, target, dest.trim, 'trims_moved');
      this.report.lines.push(
        `> trim ${series.brand} / ${series.model} / ${trim.name} -> ${dest.model} / ${dest.trim}`,
      );
      return;
    }
    await this.repointListings({ carTrimId: trim.id }, target, { id: null, name: null });
    await this.tx.carTrim.delete({ where: { id: trim.id } });
    this.count('trims_to_models');
  }

  // 5) Rows that are not car models
  private async deleteNonModels(): Promise<void> {
    for (const d of this.ops.modelDeletes) {
      const found = await this.modelOf(d.brand, d.model);
      if (!found) {
        this.report.notFound.push(`model ${d.brand} / ${d.model}`);
        continue;
      }
      await this.deleteModelIfUnused(found, `${d.brand} / ${d.model}`);
    }
  }

  // 6) Models under the wrong brand, and spelling fixes
  private async moveOrRenameModels(): Promise<void> {
    for (const m of this.ops.modelMoves) {
      const from = await this.modelOf(m.fromBrand, m.fromModel);
      if (!from) {
        this.report.notFound.push(`model ${m.fromBrand} / ${m.fromModel}`);
        continue;
      }
      const toBrand = await this.brandByName(m.toBrand);
      if (!toBrand) throw new Error(`Brand not found: ${m.toBrand}`);
      const target = await this.tx.carModel.findUnique({
        where: { name_brandId: { name: m.toModel, brandId: toBrand.id } },
      });
      if (target && target.id !== from.model.id)
        await this.mergeModel(m, from, { brand: toBrand, model: target });
      else await this.moveModel(m, from, toBrand);
    }
  }

  private async followOnParts(from: Place, to: Place): Promise<void> {
    const parts = await followModelOnParts(this.tx, from, to);
    if (!parts) return;
    this.report.lines.push(`  ~ ${parts} part(s) -> ${to.brand.name} / ${to.model.name}`);
    this.count('parts_followed_model', parts);
  }

  private async mergeModel(m: CatalogFixOps['modelMoves'][number], from: Place, into: Place) {
    for (const trim of await this.tx.carTrim.findMany({ where: { modelId: from.model.id } })) {
      await this.moveTrim(trim, into);
    }
    await this.moveYears(from, into);
    await this.repointListings({ carModelId: from.model.id }, into, 'keep');
    await this.followOnParts(from, into);
    await this.tx.carModel.delete({ where: { id: from.model.id } });
    this.report.lines.push(
      `> merge ${m.fromBrand} / ${m.fromModel} -> ${into.brand.name} / ${into.model.name}`,
    );
    this.count('models_merged');
  }

  private async moveModel(m: CatalogFixOps['modelMoves'][number], from: Place, toBrand: BrandRow) {
    const moved = await this.tx.carModel.update({
      where: { id: from.model.id },
      data: {
        brandId: toBrand.id,
        name: m.toModel,
        nameAr: m.toModelAr,
        slug: makeSlug(m.toModel),
      },
    });
    await this.repointListings({ carModelId: moved.id }, { brand: toBrand, model: moved }, 'keep');
    await this.followOnParts(from, { brand: toBrand, model: moved });
    this.report.lines.push(
      `> move ${m.fromBrand} / ${m.fromModel} -> ${toBrand.name} / ${moved.name}`,
    );
    this.count('models_moved');
  }

  // 6b) Rows that are really a trim of another model: its listings get that trim, whatever trim
  // they had under the old row (e.g. Peugeot "2008 GT LINE" / Active -> 2008 / GT), unless the
  // step keeps that trim under a name of its own (Golf GTI / S -> Golf / GTI S).
  private async turnModelsIntoTrims(): Promise<void> {
    for (const t of this.ops.modelsToTrims) {
      const from = await this.modelOf(t.brand, t.model);
      if (!from) {
        this.report.notFound.push(`model ${t.brand} / ${t.model}`);
        continue;
      }
      const into = await this.ensureModel(t.brand, t.toModel, t.toModelAr);
      await this.keepOwnTrims(from, into, t.keepTrims ?? {});
      const trim = await this.ensureTrim(into, t.trim);
      await this.moveYears(from, into);
      await this.repointListings(onModel(from.model.id), into, { id: trim.id, name: trim.name });
      await this.followOnParts(from, into);
      await this.tx.carModel.delete({ where: { id: from.model.id } });
      this.report.lines.push(`> model ${t.brand} / ${t.model} -> ${t.toModel} / ${t.trim}`);
      this.count('models_to_trims');
    }
  }

  /** The kept trims move under `into` with their new names; their listings follow. */
  private async keepOwnTrims(from: Place, into: Place, names: Record<string, string>) {
    for (const [oldName, newName] of Object.entries(names)) {
      const trim = await this.trimOf(from, oldName);
      if (trim) await this.renameTrimInto(trim, into, newName, 'trims_moved');
    }
  }

  // 6c) A brand that sells another brand's cars (Maruti Suzuki -> Suzuki). Its models moved in
  // step 6; here its parts and any listing left on it follow, and step 10 deletes it.
  private async mergeBrands(): Promise<void> {
    for (const b of this.ops.brandMerges) {
      const into = await this.brandByName(b.into);
      if (!into) throw new Error(`Brand not found: ${b.into}`);
      const parts = await renameBrandOnParts(this.tx, b.from, into.name);
      const listings = await this.moveBrandListings(b.from, into);
      if (parts) this.count('parts_renamed_brand', parts);
      if (listings) this.count('listings_repointed', listings);
      if (parts || listings)
        this.report.lines.push(
          `~ brand ${b.from} -> ${into.name} (${listings} listing(s), ${parts} part(s))`,
        );
    }
  }

  /** Listings still on the brand (those on its models moved with them), e.g. with no model picked. */
  private async moveBrandListings(fromName: string, into: BrandRow): Promise<number> {
    const from = await this.tx.brand.findUnique({ where: { name: fromName } });
    if (!from) return 0;
    const res = await this.tx.listing.updateMany({
      where: { brandId: from.id },
      data: { brandId: into.id, make: into.name },
    });
    return res.count;
  }

  // 7) Brand spelling fixes (listings keep their brandId; their make text is updated)
  private async fixBrandSpellings(): Promise<void> {
    for (const r of this.ops.brandRenames) {
      const brand =
        (await this.tx.brand.findUnique({ where: { name: r.from } })) ??
        (await this.tx.brand.findUnique({ where: { name: r.to } }));
      if (!brand) {
        this.report.notFound.push(`brand ${r.from}`);
        continue;
      }
      const parts = await renameBrandOnParts(this.tx, r.from, r.to);
      if (parts) this.count('parts_renamed_brand', parts);
      const slug = makeSlug(r.to);
      const alreadyFixed =
        brand.name === r.to &&
        brand.slug === slug &&
        brand.nameAr === r.nameAr &&
        brand.originCountry === r.originCountry;
      if (alreadyFixed) {
        if (parts) this.report.lines.push(`~ brand ${r.from} -> ${r.to} on ${parts} part(s)`);
        continue;
      }
      await this.renameBrand(brand, r, slug, parts);
    }
  }

  private async renameBrand(
    brand: { id: string; name: string; slug: string },
    r: CatalogFixOps['brandRenames'][number],
    slug: string,
    parts: number,
  ): Promise<void> {
    const clash = await this.tx.brand.findUnique({ where: { slug } });
    if (clash && clash.id !== brand.id)
      throw new Error(`Slug ${slug} already used by ${clash.name}`);
    await this.tx.brand.update({
      where: { id: brand.id },
      data: { name: r.to, nameAr: r.nameAr, originCountry: r.originCountry, slug },
    });
    const res = await this.tx.listing.updateMany({
      where: { brandId: brand.id },
      data: { make: r.to },
    });
    const listings = res.count ? `, ${res.count} listing(s)` : '';
    const onParts = parts ? `, ${parts} part(s)` : '';
    this.report.lines.push(
      `~ brand ${brand.name} -> ${r.to} (slug ${brand.slug} -> ${slug}${listings}${onParts})`,
    );
    this.count('brands_renamed');
  }

  // 9) Sourced trims for models that had none
  private async addSourcedTrims(): Promise<void> {
    for (const a of this.ops.trimAdds) {
      const found = await this.modelOf(a.brand, a.model);
      if (!found) {
        this.report.notFound.push(`model ${a.brand} / ${a.model} (for trims)`);
        continue;
      }
      for (const name of a.trims) await this.ensureTrim(found, name);
    }
  }

  // 9b) Arabic names (listings do not store them)
  private async fixArabicNames(): Promise<void> {
    for (const a of this.ops.arabicNames ?? []) {
      const label = a.model ? `${a.brand} / ${a.model}` : a.brand;
      const row = a.model
        ? (await this.modelOf(a.brand, a.model))?.model
        : await this.brandByName(a.brand);
      if (!row) {
        this.report.notFound.push(`Arabic name of ${label}`);
        continue;
      }
      const where = { id: row.id, OR: [{ nameAr: null }, { nameAr: { not: a.nameAr } }] };
      const data = { nameAr: a.nameAr };
      const { count } = a.model
        ? await this.tx.carModel.updateMany({ where, data })
        : await this.tx.brand.updateMany({ where, data });
      if (!count) continue;
      this.report.lines.push(`~ Arabic name ${label} -> ${a.nameAr}`);
      this.count('arabic_names_fixed');
    }
  }

  // 10) Brands left empty (DFM, Maruti Suzuki)
  private async deleteEmptyBrands(): Promise<void> {
    for (const name of this.ops.brandDeletesIfEmpty) {
      const brand = await this.tx.brand.findUnique({ where: { name } });
      if (!brand) continue;
      const [models, listings, parts] = await Promise.all([
        this.tx.carModel.count({ where: { brandId: brand.id } }),
        this.tx.listing.count({ where: { brandId: brand.id } }),
        this.tx.sparePart.count({ where: { compatibleMakes: { has: brand.name } } }),
      ]);
      if (models || listings || parts) {
        this.report.kept.push(
          `brand ${name} (${models} model(s), ${listings} listing(s), ${parts} part(s))`,
        );
        continue;
      }
      await this.tx.brand.delete({ where: { id: brand.id } });
      this.report.lines.push(`- brand ${name}`);
      this.count('brands_deleted');
    }
  }
}

/**
 * Runs each step of the fix in order, in one transaction. A step names brands and models as the
 * step before it left them; the totals to expect are those of the last step.
 */
export async function runCatalogFix(
  prisma: PrismaClient,
  steps: CatalogFixOps[],
  options: { apply: boolean },
): Promise<CatalogFixReport> {
  const { expected } = steps[steps.length - 1];
  const report: CatalogFixReport = {
    applied: options.apply,
    lines: [],
    kept: [],
    notFound: [],
    counts: {},
    before: { brands: 0, models: 0, trims: 0, listings: 0 },
    after: { brands: 0, models: 0, trims: 0, listings: 0 },
    expected,
  };

  const body = async (tx: Tx) => {
    report.before = await totals(tx);
    for (const ops of steps) await new CatalogFixRun(tx, ops, report).runAll();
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
  out.push(`kept because listings or parts use them: ${r.kept.length}`);
  r.kept.forEach((k) => out.push(`  KEPT ${k}`));
  out.push(`not found (already fixed or never in this DB): ${r.notFound.length}`);
  r.notFound.forEach((k) => out.push(`  MISSING ${k}`));
  out.push('--- changes ---');
  out.push(...r.lines);
  return out.join('\n');
}
