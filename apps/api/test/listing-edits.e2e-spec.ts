import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { closeTestApp, createTestApp, getPrisma, getValidListingPayload, registerUser } from './setup';
import { BUS, EQUIPMENT, LOCATION, OPERATOR, PART, SERVICE, seedAdLocation } from './helpers/ad-payloads';

/** What the owner sends in an edit, and the answer must show. */
const EDITS: [string, object, object][] = [
  ['buses', BUS, {
    title: 'Coaster after the edit', capacity: 28, mileage: 51000, fuelType: 'DIESEL', transmission: 'MANUAL',
    condition: 'LIKE_NEW', features: ['AC'], plateNumber: '123 AB', price: 17500, isPriceNegotiable: true,
    whatsappEnabled: true,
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
    compatibleModels: ['Camry'], yearFrom: 2015, yearTo: 2020, isOriginal: false, price: 30, hasWarranty: true, warrantyDuration: 'SIX_MONTHS',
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
    await seedAdLocation(getPrisma());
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

  async function expectKept(section: string, ad: object, changes: object) {
    const { id, version } = await create(section, ad);

    const { status, body } = await edit(section, id, section === 'operators' ? changes : { ...changes, version });

    expect(status).toBe(200);
    const saved = Object.fromEntries(Object.entries(changes).map(([field, sent]) => [field, asSent(body[field], sent)]));
    expect(saved).toEqual(changes);
  }

  it.each(EDITS)('/%s keeps every field the owner changed', expectKept);

  it('/buses keeps the driver and rent of a rented bus', async () => {
    const rented = { ...BUS, dealType: 'RENTAL', price: undefined, dailyPrice: 40 };

    await expectKept('buses', rented, { dailyPrice: 45, monthlyPrice: 800, withDriver: true });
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
