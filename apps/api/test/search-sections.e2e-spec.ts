import request from 'supertest';
import { closeTestApp, createTestApp, getApp } from './setup';
import { itReadsAllAsTheSectionListsDo, seedMixedSections } from './helpers/search-sections';

beforeAll(async () => {
  await createTestApp();
  await seedMixedSections();
});

afterAll(closeTestApp);

/** Meilisearch is off here, so PostgreSQL matches the text too; the chain test asks the real one. */
describe('GET /api/search?view=sections reads each section as its page does (e2e)', () => {
  itReadsAllAsTheSectionListsDo();
});

describe('GET /api/search/autocomplete (e2e)', () => {
  const suggest = async (query: object) => {
    const { body } = await request(getApp().getHttpServer()).get('/api/search/autocomplete').query(query).expect(200);
    return [...new Set((body as { entityType: string }[]).map(({ entityType }) => entityType))];
  };

  it('suggests from the asked section only', async () => {
    expect((await suggest({ q: 'priced', limit: 20 })).length).toBeGreaterThan(1);
    expect(await suggest({ q: 'priced', limit: 20, entityType: 'parts' })).toEqual(['parts']);
  });

  it('refuses a section that is not searched', async () => {
    await request(getApp().getHttpServer()).get('/api/search/autocomplete?q=x&entityType=jobs').expect(400);
  });
});
