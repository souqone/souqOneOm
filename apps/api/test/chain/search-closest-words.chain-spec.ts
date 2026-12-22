import { INestApplication } from '@nestjs/common';
import type { MeiliSearch } from 'meilisearch';
import { closeTestApp, createTestApp } from '../setup';
import { MEILI_CLIENT } from '../../src/search/meili.provider';
import { SearchService } from '../../src/search/search.service';
import { SEARCHABLE_INDEXES } from '../../src/search/search-visibility';
import { waitForMeiliTasks } from './chain-helpers';

/** «فيتارا» and «فيوز» are what Meilisearch forgives as a misspelled «فيات». */
const ADS = [
  { id: 'closest-fiat', title: 'فيات', status: 'ACTIVE' },
  { id: 'closest-vitara', title: 'فيتارا', status: 'ACTIVE' },
  { id: 'closest-fuse', title: 'فيوز', status: 'ACTIVE' },
  { id: 'closest-toyota', title: 'تويوتا', status: 'ACTIVE' },
];

describe('Chain Test — a section list keeps the ads closest to the typed words (Real Meilisearch)', () => {
  let app: INestApplication;
  let meili: MeiliSearch;
  let search: SearchService;

  beforeAll(async () => {
    app = await createTestApp({ useRealMeili: true });
    meili = app.get<MeiliSearch>(MEILI_CLIENT);
    search = app.get(SearchService);
    await search.configureIndexes();
    for (const index of SEARCHABLE_INDEXES) await meili.index(index).addDocuments(ADS);
    await waitForMeiliTasks(meili);
  });

  afterAll(async () => {
    for (const index of SEARCHABLE_INDEXES) await meili.index(index).deleteDocuments(ADS.map(({ id }) => id));
    await waitForMeiliTasks(meili);
    await closeTestApp();
  });

  it.each(SEARCHABLE_INDEXES)('%s: a short name shows its own ads, and not the look-alikes', async (index) => {
    expect(await search.matchingIds(index, 'فيات')).toEqual(['closest-fiat']);
  });

  it.each(SEARCHABLE_INDEXES)('%s: a misspelled name still finds its ads', async (index) => {
    expect(await search.matchingIds(index, 'تويتا')).toEqual(['closest-toyota']);
  });
});
