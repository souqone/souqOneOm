import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { closeTestApp, createTestApp, getPrisma, getValidListingPayload, registerUser } from './setup';
import { testImageUrl } from './helpers/test-images';

const LOCATION = { governorateId: 1, wilayaId: 1 };

const BUS = {
  title: 'Coaster 2022 for sale', description: 'Clean 30-seat bus ready for operation', dealType: 'SALE',
  busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2022, capacity: 30, mileage: 50000, condition: 'USED',
  price: 18000, images: [testImageUrl('bus')], ...LOCATION,
};

const EQUIPMENT = {
  title: 'Excavator for sale', description: 'Excavator in working condition in Muscat', equipmentType: 'EXCAVATOR',
  dealType: 'SALE', make: 'Caterpillar', model: '320D', year: 2022, condition: 'USED', price: 25000,
  images: [testImageUrl('equipment')], ...LOCATION,
};

const OPERATOR = {
  title: 'Excavator operator', description: 'Experienced operator available in Muscat', operatorType: 'OPERATOR',
  experienceYears: 5, equipmentTypes: ['EXCAVATOR'], certifications: ['HEAVY_LICENSE'], dailyRate: 35, hourlyRate: 5,
  ...LOCATION,
};

const PART = {
  title: 'Brake pads', description: 'Original part in its box', partCategory: 'BRAKES', dealType: 'SALE',
  condition: 'NEW', isOriginal: true, price: 45, images: [testImageUrl('part')], ...LOCATION,
};

const SERVICE = {
  title: 'Oil change', description: 'Full periodic maintenance and oil change', serviceType: 'MAINTENANCE',
  providerType: 'WORKSHOP', providerName: 'Al Noor Garage', specializations: ['OIL_AND_FILTERS'], priceFrom: 15,
  images: [testImageUrl('service')], ...LOCATION,
};

/** What the owner sends in an edit, and the answer must show. */
const EDITS: [string, object, object][] = [
  ['buses', BUS, {
    title: 'Coaster after the edit', capacity: 28, mileage: 51000, fuelType: 'DIESEL', transmission: 'MANUAL',
    condition: 'LIKE_NEW', features: ['AC'], plateNumber: '123 AB', price: 17500, isPriceNegotiable: true,
    withDriver: true, whatsappEnabled: true,
  }],
  ['equipment', EQUIPMENT, {
    title: 'Excavator after the edit', hoursUsed: 900, capacity: '20 ton', features: ['GPS'], price: 24000,
    withOperator: true, deliveryAvailable: true, siteDetails: 'Seeb',
  }],
  ['operators', OPERATOR, {
    title: 'Driver after the edit', operatorType: 'DRIVER', specializations: ['حفر'], experienceYears: 6,
    equipmentTypes: ['CRANE'], certifications: ['CRANE_LICENSE'], dailyRate: 40, hourlyRate: null,
    isPriceNegotiable: true, whatsappEnabled: true,
  }],
  ['parts', PART, {
    title: 'Brake pads after the edit', partCategory: 'ENGINE', condition: 'USED', partNumber: '04465',
    compatibleModels: ['Camry'], yearFrom: 2015, yearTo: 2020, isOriginal: false, price: 30, hasWarranty: true,
    compatibleVehicleTypes: ['CAR'],
  }],
  ['services', SERVICE, {
    title: 'Oil change after the edit', providerName: 'Al Noor Center', priceFrom: 10, priceTo: 20,
    isHomeService: true, workingHoursOpen: '08:00', workingHoursClose: '20:00', address: 'Seeb', website: 'x.om',
  }],
];

describe('editing an ad (e2e)', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    await getPrisma().governorate.upsert({
      where: { id: 1 }, update: {}, create: { id: 1, nameAr: 'مسقط', nameEn: 'Muscat' },
    });
    await getPrisma().wilaya.upsert({
      where: { id: 1 }, update: {}, create: { id: 1, nameAr: 'السيب', nameEn: 'Seeb', governorateId: 1 },
    });
  });

  // One owner a test: an owner has a single operator card.
  beforeEach(async () => {
    token = (await registerUser()).accessToken;
  });

  afterAll(closeTestApp);

  async function create(section: string, ad: object): Promise<{ id: string; version: number }> {
    const { status, body } = await request(app.getHttpServer())
      .post(`/api/${section}`)
      .set('Authorization', `Bearer ${token}`)
      .send(ad);
    expect(status).toBe(201);
    return body;
  }

  const edit = (section: string, id: string, changes: object) =>
    request(app.getHttpServer()).patch(`/api/${section}/${id}`).set('Authorization', `Bearer ${token}`).send(changes);

  /** Prices come back as decimal strings. */
  const asSent = (field: unknown, sent: unknown) => (typeof sent === 'number' ? Number(field) : field);

  it.each(EDITS)('/%s keeps every field the owner changed', async (section, ad, changes) => {
    const { id, version } = await create(section, ad);

    const { status, body } = await edit(section, id, section === 'operators' ? changes : { ...changes, version });

    expect(status).toBe(200);
    const saved = Object.fromEntries(Object.entries(changes).map(([field, sent]) => [field, asSent(body[field], sent)]));
    expect(saved).toEqual(changes);
  });

  it('an operator cannot be left with no rate at all', async () => {
    const { id } = await create('operators', OPERATOR);

    const { status, body } = await edit('operators', id, { dailyRate: null, hourlyRate: null });

    expect(status).toBe(400);
    expect(body.fieldErrors).toEqual([{ field: 'dailyRate', code: 'REQUIRED' }]);
  });

  it('a bus maker that is not in the catalog is refused', async () => {
    const { id, version } = await create('buses', BUS);

    const { status, body } = await edit('buses', id, { manufacturerId: 'nobody', version });

    expect(status).toBe(400);
    expect(body.fieldErrors).toEqual([{ field: 'manufacturerId', code: 'INVALID_CHOICE' }]);
  });

  it('a deleted bus cannot be edited', async () => {
    const { id, version } = await create('buses', BUS);
    await getPrisma().busListing.update({ where: { id }, data: { deletedAt: new Date() } });

    expect((await edit('buses', id, { title: 'Back again', version })).status).toBe(404);
  });

  it('a required field sent as null is refused, whichever the section', async () => {
    const { id, version } = await create('listings', await getValidListingPayload(LOCATION));

    const { status, body } = await edit('listings', id, { features: null, version });

    expect(status).toBe(400);
    expect(body.fieldErrors).toEqual([{ field: 'features', code: 'REQUIRED' }]);
  });
});
