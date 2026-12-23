import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { closeTestApp, createTestApp } from './setup';

const LISTS: [string, string][] = [
  ['listings', 'sortBy'],
  ['buses', 'sort'],
  ['equipment', 'sortBy'],
  ['operators', 'sortBy'],
  ['parts', 'sortBy'],
  ['services', 'serviceType'],
  ['search', 'sortBy'],
];

describe('a list asked for something it cannot give (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(closeTestApp);

  const statusOf = async (path: string) => (await request(app.getHttpServer()).get(`/api/${path}`)).status;

  describe.each(LISTS)('/%s', (list, choice) => {
    it.each(['page=0', 'page=99999999999999', 'governorateId=1e30', `${choice}=hacked`])('refuses %s', async (query) => {
      expect(await statusOf(`${list}?${query}`)).toBe(400);
    });

    it('answers a page far past the last one', async () => {
      expect(await statusOf(`${list}?page=100000`)).toBe(200);
    });
  });

  it.each(['listings', 'buses'])('/%s refuses a fuel type that does not exist', async (list) => {
    expect(await statusOf(`${list}?fuelType=PETROL,WATER`)).toBe(400);
    expect(await statusOf(`${list}?fuelType=PETROL,DIESEL`)).toBe(200);
  });

  it('/operators refuses an unclear yes or no', async () => {
    expect(await statusOf('operators?availableNow=maybe')).toBe(400);
  });

  it.each(['ASC', 'DESC'])('/parts takes %s in capitals, as the installed app sends it', async (direction) => {
    expect(await statusOf(`parts?sortBy=price&sortOrder=${direction}`)).toBe(200);
  });

  it('/listings refuses a price in letters', async () => {
    expect(await statusOf('listings?priceMin=abc')).toBe(400);
  });
});
