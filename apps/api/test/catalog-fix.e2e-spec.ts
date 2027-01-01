import { CatalogFixOps, runCatalogFix } from '../src/cars/catalog-fix/catalog-fix';
import { clearCatalogCache } from '../src/cars/catalog-fix/catalog-fix.standalone';
import { RedisService } from '../src/redis/redis.service';
import { closeTestApp, createTestApp, getPrisma, registerUser, uniqueId } from './setup';

const run = uniqueId();
const OLD_NAME = `Fixbrand Old ${run}`;
const NEW_NAME = `Fixbrand-New ${run}`;
const KEPT_NAME = `Fixbrand Kept ${run}`;
const SRC = `Fixmodel Src ${run}`;
const DST = `Fixmodel Dst ${run}`;
const OTHER = `Fixmodel Other ${run}`;

const opsWith = (changes: Partial<CatalogFixOps>): CatalogFixOps => ({
  newBrands: [],
  brandRenames: [],
  brandDeletesIfEmpty: [],
  trimDeletes: [],
  trimRenames: [],
  trimMoves: [],
  modelSplits: [],
  modelDeletes: [],
  modelMoves: [],
  modelAdds: [],
  trimAdds: [],
  expected: { brands: 0, models: 0, trims: 0 },
  ...changes,
});

const renameOps = opsWith({
  brandRenames: [{ from: OLD_NAME, to: NEW_NAME, nameAr: 'فيكس', originCountry: 'Japan' }],
});

const moveOps = (fromModel: string, toBrand: string, toModel: string) =>
  opsWith({ modelMoves: [{ fromBrand: SRC, fromModel, toBrand, toModel, toModelAr: toModel }] });

describe('live car catalog fix (e2e)', () => {
  let sellerId: string;

  const addPart = (compatibleMakes: string[], compatibleModels: string[] = []) =>
    getPrisma().sparePart.create({
      data: {
        title: 'Brake pads',
        slug: `catalog-fix-part-${uniqueId()}`,
        description: 'Fits the brand under test',
        partCategory: 'BRAKES',
        compatibleMakes,
        compatibleModels,
        price: 20,
        sellerId,
      },
    });

  const fitOf = (id: string) =>
    getPrisma().sparePart.findUniqueOrThrow({
      where: { id },
      select: { compatibleMakes: true, compatibleModels: true },
    });

  const makesOf = async (id: string) => (await fitOf(id)).compatibleMakes;

  beforeAll(async () => {
    await createTestApp();
    sellerId = (await registerUser()).user.id;
    await getPrisma().brand.createMany({
      data: [
        { name: OLD_NAME, slug: `fixbrand-old-${run}` },
        { name: KEPT_NAME, slug: `fixbrand-kept-${run}` },
        { name: SRC, slug: `fixmodel-src-${run}` },
        { name: DST, slug: `fixmodel-dst-${run}` },
        { name: OTHER, slug: `fixmodel-other-${run}` },
      ],
    });
    const brandId = async (name: string) =>
      (await getPrisma().brand.findUniqueOrThrow({ where: { name } })).id;
    const [src, dst] = [await brandId(SRC), await brandId(DST)];
    await getPrisma().carModel.createMany({
      data: [
        ...['Rav 4', 'Yuxan', 'Swift', 'Joyear X'].map((name) => ({
          name,
          slug: 'test-model',
          brandId: src,
        })),
        { name: 'Joyear', slug: 'test-model', brandId: dst },
      ],
    });
  });

  afterAll(async () => {
    await getPrisma().brand.deleteMany({
      where: { name: { in: [OLD_NAME, NEW_NAME, KEPT_NAME, SRC, DST, OTHER] } },
    });
    await closeTestApp();
  });

  it('a renamed brand is renamed on the parts that fit it, and nothing else on them changes', async () => {
    const part = await addPart([OLD_NAME, 'all']);

    await runCatalogFix(getPrisma(), renameOps, { apply: true });

    expect(await makesOf(part.id)).toEqual([NEW_NAME, 'all']);
  });

  it('a part saved with the old name after the rename is renamed by the next run', async () => {
    const late = await addPart([OLD_NAME]);

    const report = await runCatalogFix(getPrisma(), renameOps, { apply: true });

    expect(await makesOf(late.id)).toEqual([NEW_NAME]);
    expect(report.lines).toContain(`~ brand ${OLD_NAME} -> ${NEW_NAME} on 1 part(s)`);
  });

  it('a dry run leaves the parts as they are', async () => {
    const part = await addPart([OLD_NAME]);

    await runCatalogFix(getPrisma(), renameOps, { apply: false });

    expect(await makesOf(part.id)).toEqual([OLD_NAME]);
  });

  it('a brand with no models left is kept while parts still fit it', async () => {
    await addPart([KEPT_NAME]);

    const report = await runCatalogFix(getPrisma(), opsWith({ brandDeletesIfEmpty: [KEPT_NAME] }), {
      apply: true,
    });

    expect(await getPrisma().brand.findUnique({ where: { name: KEPT_NAME } })).not.toBeNull();
    expect(report.kept).toContain(`brand ${KEPT_NAME} (0 model(s), 0 listing(s), 1 part(s))`);
  });

  it('a renamed model is renamed on the parts of its brand, not on another brand that has a model of that name', async () => {
    const ofBrand = await addPart([SRC], ['Rav 4', 'Corolla']);
    const ofOther = await addPart([OTHER], ['Rav 4']);

    await runCatalogFix(getPrisma(), moveOps('Rav 4', SRC, 'Rav4'), { apply: true });

    expect(await fitOf(ofBrand.id)).toEqual({
      compatibleMakes: [SRC],
      compatibleModels: ['Rav4', 'Corolla'],
    });
    expect(await fitOf(ofOther.id)).toEqual({
      compatibleMakes: [OTHER],
      compatibleModels: ['Rav 4'],
    });
  });

  it('a part that already names the model the new way keeps that name once', async () => {
    const part = await addPart([SRC], ['Yuxan', 'Yuxuan']);

    await runCatalogFix(getPrisma(), moveOps('Yuxan', SRC, 'Yuxuan'), { apply: true });

    expect((await fitOf(part.id)).compatibleModels).toEqual(['Yuxuan']);
  });

  it.each([
    ['moved', 'Swift', 'Swift'],
    ['merged into a model of that brand', 'Joyear X', 'Joyear'],
  ])('a model %s to another brand adds that brand to the part', async (_, fromModel, toModel) => {
    const part = await addPart([SRC], [fromModel]);

    await runCatalogFix(getPrisma(), moveOps(fromModel, DST, toModel), { apply: true });

    expect(await fitOf(part.id)).toEqual({
      compatibleMakes: [SRC, DST],
      compatibleModels: [toModel],
    });
  });

  it('clearing the catalog cache drops the cars keys and no others', async () => {
    // The test app replaces Redis with an in-memory stand-in; the live run talks to the real one.
    const redis = new RedisService();
    await redis.onModuleInit();
    await redis.set(`cars:brands:${run}`, ['stale'], 600);
    await redis.set(`other:${run}`, 'kept', 600);

    const cleared = await clearCatalogCache(new RedisService());

    expect(cleared).toBe(true);
    expect(await redis.get(`cars:brands:${run}`)).toBeNull();
    expect(await redis.get(`other:${run}`)).toBe('kept');
    await redis.del(`other:${run}`);
    await redis.close();
  });
});
