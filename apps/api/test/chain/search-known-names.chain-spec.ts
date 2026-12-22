import { INestApplication } from '@nestjs/common';
import type { MeiliSearch } from 'meilisearch';
import { closeTestApp, createTestApp } from '../setup';
import { MEILI_CLIENT } from '../../src/search/meili.provider';
import { SearchService } from '../../src/search/search.service';
import { SEARCHABLE_INDEXES } from '../../src/search/search-visibility';
import { waitForMeiliTasks } from './chain-helpers';

/** Meilisearch would take «كيس» and «سيارة» for a misspelled «كيا». */
const ADS = [
  { id: 'names-kia-ar', title: 'كيا', status: 'ACTIVE' },
  { id: 'names-kia-en', title: 'Kia', status: 'ACTIVE' },
  { id: 'names-bag', title: 'كيس', status: 'ACTIVE' },
  { id: 'names-car', title: 'سيارة', status: 'ACTIVE' },
  { id: 'names-toyota', title: 'تويوتا', status: 'ACTIVE' },
];

describe('Chain Test — a known name is not a misspelled one (Real Meilisearch)', () => {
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

  it.each([
    ['a make shows its own ads in both languages, and no look-alikes', 'كيا', ['names-kia-ar', 'names-kia-en']],
    ['a make with no ads shows none', 'فورد', []],
    ['the start of a name still finds it', 'تويو', ['names-toyota']],
    ['a misspelled name still finds its ads', 'تويتا', ['names-toyota']],
  ])('%s, in every section', async (_case, text, found) => {
    const answers = await Promise.all(SEARCHABLE_INDEXES.map((index) => search.matchingIds(index, text)));

    expect(answers.map((ids) => ids?.sort())).toEqual(SEARCHABLE_INDEXES.map(() => found));
  });
});
