import {
  cleanFilters,
  cleanSearchQuery,
  filterInterests,
  listingInterests,
  mergeDeltas,
} from '../feed-interests.writer';

describe('home interests helpers', () => {
  it('takes phones and emails out of a search (G24)', () => {
    expect(cleanSearchQuery('كامري 2020 اتصل 9123 4567')).toBe('كامري 2020 اتصل');
    expect(cleanSearchQuery('+968 9123-4567 hilux')).toBe('hilux');
    expect(cleanSearchQuery('٩١٢٣٤٥٦٧ لاندكروزر')).toBe('لاندكروزر');
    expect(cleanSearchQuery('me@example.com')).toBeNull();
    expect(cleanSearchQuery('  ')).toBeNull();
    expect(cleanSearchQuery(undefined)).toBeNull();
  });

  it('keeps only the known filter keys with short values', () => {
    expect(
      cleanFilters({
        make: 'Toyota',
        minPrice: 1000,
        maxPrice: 3000,
        color: 'red',
        governorateId: 3,
        model: { $gt: '' },
        condition: 'x'.repeat(101),
      }),
    ).toEqual({ make: 'Toyota', minPrice: 1000, maxPrice: 3000, governorateId: 3 });
    expect(cleanFilters({ color: 'red' })).toBeNull();
    expect(cleanFilters(['make'])).toBeNull();
  });

  it('builds a listing interest on every dimension the home reads', () => {
    expect(
      listingInterests(
        { section: 'cars', subKey: 'Toyota', modelKey: 'Camry', price: 5500, governorateId: 2 },
        1,
      ),
    ).toEqual([
      { dimension: 'section', key: 'cars', weight: 1 },
      { dimension: 'brand', key: 'Toyota', weight: 1 },
      { dimension: 'model', key: 'cars:Camry', weight: 1 },
      { dimension: 'price_band', key: 'cars:3000', weight: 1 },
      { dimension: 'governorate', key: '2', weight: 1 },
    ]);
    expect(
      listingInterests(
        {
          section: 'services',
          subKey: 'MAINTENANCE',
          modelKey: null,
          price: null,
          governorateId: null,
        },
        2,
      ),
    ).toEqual([
      { dimension: 'section', key: 'services', weight: 2 },
      { dimension: 'service_type', key: 'MAINTENANCE', weight: 2 },
    ]);
  });

  it('builds a filter interest from the brand, type, model, price and governorate picked', () => {
    expect(
      filterInterests(
        'cars',
        { make: 'Nissan', model: 'Patrol', minPrice: 2000, maxPrice: 4000, governorateId: 1 },
        2,
      ),
    ).toEqual([
      { dimension: 'section', key: 'cars', weight: 2 },
      { dimension: 'brand', key: 'Nissan', weight: 2 },
      { dimension: 'model', key: 'cars:Patrol', weight: 2 },
      { dimension: 'price_band', key: 'cars:3000', weight: 2 },
      { dimension: 'governorate', key: '1', weight: 2 },
    ]);
    expect(filterInterests('services', { type: 'TOWING' }, 2)).toEqual([
      { dimension: 'section', key: 'services', weight: 2 },
      { dimension: 'service_type', key: 'TOWING', weight: 2 },
    ]);
  });

  it('adds up the same key and drops zero weights', () => {
    expect(
      mergeDeltas([
        { dimension: 'section', key: 'cars', weight: 1 },
        { dimension: 'section', key: 'cars', weight: 2 },
        { dimension: 'brand', key: 'cars', weight: 1 },
        { dimension: 'brand', key: 'x', weight: 0 },
      ]),
    ).toEqual([
      { dimension: 'section', key: 'cars', weight: 3 },
      { dimension: 'brand', key: 'cars', weight: 1 },
    ]);
  });
});
