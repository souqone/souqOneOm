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
const LOCAL_ARM = `Fixbrand Local ${run}`;
const MAKER = `Fixbrand Maker ${run}`;
const STEPPED = `Fixbrand Stepped ${run}`;
const NAMED = `Fixbrand Named ${run}`;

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
  modelsToTrims: [],
  brandMerges: [],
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

  const brandIdOf = async (name: string) =>
    (await getPrisma().brand.findUniqueOrThrow({ where: { name } })).id;

  const modelIn = async (brand: string, name: string) =>
    getPrisma().carModel.findUnique({
      where: { name_brandId: { name, brandId: await brandIdOf(brand) } },
    });

  const addListing = async (brand: string, model: string | null, trimName?: string) => {
    const carModel = model ? await modelIn(brand, model) : null;
    const carTrim =
      carModel && trimName
        ? await getPrisma().carTrim.findUniqueOrThrow({
            where: { name_modelId: { name: trimName, modelId: carModel.id } },
          })
        : null;
    const id = uniqueId();
    return getPrisma().listing.create({
      data: {
        title: `Catalog fix car ${id}`,
        slug: `catalog-fix-car-${id}`,
        description: 'Car on a catalog row under test',
        make: brand,
        model: model ?? 'Other',
        trim: carTrim?.name,
        dealType: 'SALE',
        condition: 'USED',
        year: 2020,
        price: 5000,
        governorateId: 1,
        wilayaId: 1,
        brandId: await brandIdOf(brand),
        carModelId: carModel?.id,
        carTrimId: carTrim?.id,
        sellerId,
        status: 'ACTIVE',
      },
    });
  };

  const placeOf = (id: string) =>
    getPrisma().listing.findUniqueOrThrow({
      where: { id },
      select: {
        brandId: true,
        make: true,
        carModelId: true,
        model: true,
        carTrimId: true,
        trim: true,
      },
    });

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
        { name: LOCAL_ARM, slug: `fixbrand-local-${run}` },
        { name: MAKER, slug: `fixbrand-maker-${run}` },
      ],
    });
    const [src, dst] = [await brandIdOf(SRC), await brandIdOf(DST)];
    const [localArm, maker] = [await brandIdOf(LOCAL_ARM), await brandIdOf(MAKER)];
    await getPrisma().carModel.createMany({
      data: [
        ...['Rav 4', 'Yuxan', 'Swift', 'Joyear X', 'Golf', 'Golf GTI', 'Golf R'].map((name) => ({
          name,
          slug: 'test-model',
          brandId: src,
        })),
        { name: 'Joyear', slug: 'test-model', brandId: dst },
        { name: 'Alto', slug: 'test-model', brandId: localArm },
        { name: 'Alto', slug: 'test-model', brandId: maker },
      ],
    });
    const trimRow = async (model: string, name: string) => ({
      name,
      slug: name.toLowerCase(),
      yearFrom: 2015,
      yearTo: 2020,
      modelId: (await modelIn(SRC, model))!.id,
    });
    await getPrisma().carTrim.createMany({
      data: [
        await trimRow('Golf GTI', 'Autobahn'),
        await trimRow('Golf R', 'Performance'),
        await trimRow('Golf R', 'Base'),
      ],
    });
  });

  afterAll(async () => {
    await getPrisma().listing.deleteMany({ where: { sellerId } });
    await getPrisma().brand.deleteMany({
      where: {
        name: {
          in: [OLD_NAME, NEW_NAME, KEPT_NAME, SRC, DST, OTHER, LOCAL_ARM, MAKER, STEPPED, NAMED],
        },
      },
    });
    await closeTestApp();
  });

  it('a renamed brand is renamed on the parts that fit it, and nothing else on them changes', async () => {
    const part = await addPart([OLD_NAME, 'all']);

    await runCatalogFix(getPrisma(), [renameOps], { apply: true });

    expect(await makesOf(part.id)).toEqual([NEW_NAME, 'all']);
  });

  it('a part saved with the old name after the rename is renamed by the next run', async () => {
    const late = await addPart([OLD_NAME]);

    const report = await runCatalogFix(getPrisma(), [renameOps], { apply: true });

    expect(await makesOf(late.id)).toEqual([NEW_NAME]);
    expect(report.lines).toContain(`~ brand ${OLD_NAME} -> ${NEW_NAME} on 1 part(s)`);
  });

  it('a dry run leaves the parts as they are', async () => {
    const part = await addPart([OLD_NAME]);

    await runCatalogFix(getPrisma(), [renameOps], { apply: false });

    expect(await makesOf(part.id)).toEqual([OLD_NAME]);
  });

  it('a brand with no models left is kept while parts still fit it', async () => {
    await addPart([KEPT_NAME]);

    const report = await runCatalogFix(
      getPrisma(),
      [opsWith({ brandDeletesIfEmpty: [KEPT_NAME] })],
      {
        apply: true,
      },
    );

    expect(await getPrisma().brand.findUnique({ where: { name: KEPT_NAME } })).not.toBeNull();
    expect(report.kept).toContain(`brand ${KEPT_NAME} (0 model(s), 0 listing(s), 1 part(s))`);
  });

  it('a renamed model is renamed on the parts of its brand, not on another brand that has a model of that name', async () => {
    const ofBrand = await addPart([SRC], ['Rav 4', 'Corolla']);
    const ofOther = await addPart([OTHER], ['Rav 4']);

    await runCatalogFix(getPrisma(), [moveOps('Rav 4', SRC, 'Rav4')], { apply: true });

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

    await runCatalogFix(getPrisma(), [moveOps('Yuxan', SRC, 'Yuxuan')], { apply: true });

    expect((await fitOf(part.id)).compatibleModels).toEqual(['Yuxuan']);
  });

  it.each([
    ['moved', 'Swift', 'Swift'],
    ['merged into a model of that brand', 'Joyear X', 'Joyear'],
  ])('a model %s to another brand adds that brand to the part', async (_, fromModel, toModel) => {
    const part = await addPart([SRC], [fromModel]);

    await runCatalogFix(getPrisma(), [moveOps(fromModel, DST, toModel)], { apply: true });

    expect(await fitOf(part.id)).toEqual({
      compatibleMakes: [SRC, DST],
      compatibleModels: [toModel],
    });
  });

  it('a row that is really a trim gives its listings that trim under the real model, whatever trim they had, and its parts follow', async () => {
    const onTrim = await addListing(SRC, 'Golf GTI', 'Autobahn');
    const onModel = await addListing(SRC, 'Golf GTI');
    const part = await addPart([SRC], ['Golf GTI']);
    const ops = opsWith({
      modelsToTrims: [
        { brand: SRC, model: 'Golf GTI', toModel: 'Golf', toModelAr: 'Golf', trim: 'GTI' },
      ],
    });

    await runCatalogFix(getPrisma(), [ops], { apply: true });

    const golf = await modelIn(SRC, 'Golf');
    const gti = await getPrisma().carTrim.findUniqueOrThrow({
      where: { name_modelId: { name: 'GTI', modelId: golf!.id } },
    });
    const expected = {
      brandId: await brandIdOf(SRC),
      make: SRC,
      carModelId: golf!.id,
      model: 'Golf',
      carTrimId: gti.id,
      trim: 'GTI',
    };
    expect(await placeOf(onTrim.id)).toEqual(expected);
    expect(await placeOf(onModel.id)).toEqual(expected);
    expect(await modelIn(SRC, 'Golf GTI')).toBeNull();
    expect((await fitOf(part.id)).compatibleModels).toEqual(['Golf']);
  });

  it('a trim that the step keeps moves under its new name, and its listings keep it', async () => {
    const onKept = await addListing(SRC, 'Golf R', 'Performance');
    const onOther = await addListing(SRC, 'Golf R', 'Base');
    const ops = opsWith({
      modelsToTrims: [
        {
          brand: SRC,
          model: 'Golf R',
          toModel: 'Golf',
          toModelAr: 'Golf',
          trim: 'R',
          keepTrims: { Performance: 'R Performance' },
        },
      ],
    });

    await runCatalogFix(getPrisma(), [ops], { apply: true });

    expect(await placeOf(onKept.id)).toMatchObject({ model: 'Golf', trim: 'R Performance' });
    expect(await placeOf(onOther.id)).toMatchObject({ model: 'Golf', trim: 'R' });
    expect(await modelIn(SRC, 'Golf R')).toBeNull();
  });

  it("a brand that sells another brand's cars joins it: its models, listings and parts move, and it goes", async () => {
    const onModel = await addListing(LOCAL_ARM, 'Alto');
    const onBrandOnly = await addListing(LOCAL_ARM, null);
    const both = await addPart([LOCAL_ARM, MAKER], ['Alto']);
    const localOnly = await addPart([LOCAL_ARM]);
    const ops = opsWith({
      modelMoves: [
        {
          fromBrand: LOCAL_ARM,
          fromModel: 'Alto',
          toBrand: MAKER,
          toModel: 'Alto',
          toModelAr: 'Alto',
        },
      ],
      brandMerges: [{ from: LOCAL_ARM, into: MAKER }],
      brandDeletesIfEmpty: [LOCAL_ARM],
    });

    await runCatalogFix(getPrisma(), [ops], { apply: true });

    const makerId = await brandIdOf(MAKER);
    const alto = await modelIn(MAKER, 'Alto');
    expect(await placeOf(onModel.id)).toMatchObject({
      brandId: makerId,
      make: MAKER,
      carModelId: alto!.id,
    });
    expect(await placeOf(onBrandOnly.id)).toMatchObject({
      brandId: makerId,
      make: MAKER,
      carModelId: null,
    });
    expect(await makesOf(both.id)).toEqual([MAKER]);
    expect(await makesOf(localOnly.id)).toEqual([MAKER]);
    expect(await getPrisma().brand.findUnique({ where: { name: LOCAL_ARM } })).toBeNull();
  });

  const addBrandWithModel = async (brand: string, model: string, modelAr?: string) => {
    const { id } = await getPrisma().brand.create({
      data: { name: brand, slug: `catalog-fix-${uniqueId()}` },
    });
    await getPrisma().carModel.create({
      data: { name: model, nameAr: modelAr, slug: 'test-model', brandId: id },
    });
  };

  it('runs the steps in order, a later one under the names the earlier one left', async () => {
    await addBrandWithModel(STEPPED, 'Dasheng');
    const rename = opsWith({
      modelMoves: [
        {
          fromBrand: STEPPED,
          fromModel: 'Dasheng',
          toBrand: STEPPED,
          toModel: 'Dashing',
          toModelAr: 'Dashing',
        },
      ],
    });
    const arabic = opsWith({
      arabicNames: [
        { brand: STEPPED, model: 'Dashing', nameAr: 'داشينج' },
        { brand: STEPPED, nameAr: 'ستيبد' },
      ],
      expected: { brands: 1, models: 1, trims: 0 },
    });

    const report = await runCatalogFix(getPrisma(), [rename, arabic], { apply: true });

    expect((await modelIn(STEPPED, 'Dashing'))?.nameAr).toBe('داشينج');
    const brand = await getPrisma().brand.findUniqueOrThrow({ where: { name: STEPPED } });
    expect(brand.nameAr).toBe('ستيبد');
    expect(report.counts.arabic_names_fixed).toBe(2);
    expect(report.notFound).toEqual([]);
    expect(report.expected).toEqual(arabic.expected);
  });

  it('leaves an Arabic name that is already right, and reports one it cannot place', async () => {
    await addBrandWithModel(NAMED, 'Silvia', 'سيلفيا');
    const ops = opsWith({
      arabicNames: [
        { brand: NAMED, model: 'Silvia', nameAr: 'سيلفيا' },
        { brand: NAMED, model: 'Missing', nameAr: 'ناقص' },
      ],
    });

    const report = await runCatalogFix(getPrisma(), [ops], { apply: true });

    expect(report.counts.arabic_names_fixed).toBeUndefined();
    expect(report.notFound).toEqual([`Arabic name of ${NAMED} / Missing`]);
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
