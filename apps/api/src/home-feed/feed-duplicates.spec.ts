import { Prisma } from '@prisma/client';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { adFingerprint, pickDuplicateLosers } from './feed-duplicates';

const CAR = {
  id: 'car-1',
  slug: 'car-1',
  title: 'تويوتا كامري 2020',
  description: 'سيارة نظيفة، صيانة وكالة',
  trim: 'GLE',
  mileage: 85000,
  exteriorColor: 'أبيض',
  dealType: 'SALE',
  price: new Prisma.Decimal('4500.00'),
  features: ['كاميرا خلفية', 'مكيف'],
  wilayaId: 11,
  latitude: 23.5512,
  longitude: 58.4023,
  viewCount: 12,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
};

const isSameAd = (changes: object) =>
  adFingerprint(ENTITY_TYPES.LISTING, { ...CAR, ...changes }) === adFingerprint(ENTITY_TYPES.LISTING, CAR);

describe('adFingerprint', () => {
  it('knows an ad posted again', () => {
    expect(
      isSameAd({
        id: 'car-2',
        slug: 'car-2',
        createdAt: new Date('2026-12-20T00:00:00Z'),
        updatedAt: new Date('2026-12-21T00:00:00Z'),
        viewCount: 0,
      }),
    ).toBe(true);
  });

  it.each([
    ['spaces and letter case', { trim: 'gle', title: ' تويوتا  كامري 2020 ', description: 'سيارة نظيفة،\nصيانة وكالة ' }],
    ['the order the features were ticked in', { features: ['مكيف', 'كاميرا خلفية'] }],
    ['how the price is written', { price: new Prisma.Decimal('4500') }],
    ['a pin dropped a few metres away', { latitude: 23.5514, longitude: 58.4021 }],
  ])('looks past %s', (_what, changes) => {
    expect(isSameAd(changes)).toBe(true);
  });

  it.each([
    ['another description', { description: 'سيارة ثانية بنفس السعر' }],
    ['another mileage', { mileage: 90000 }],
    ['another colour', { exteriorColor: 'أسود' }],
    ['a rental of the same car', { dealType: 'RENTAL' }],
    ['another wilaya', { wilayaId: 12 }],
    ['a pin in another part of town', { latitude: 23.6 }],
    ['no pin', { latitude: null, longitude: null }],
    ['a detail this code has never heard of', { sunroof: true }],
  ])('keeps an ad apart with %s', (_what, changes) => {
    expect(isSameAd(changes)).toBe(false);
  });

  it('keeps two sections apart', () => {
    expect(adFingerprint(ENTITY_TYPES.BUS_LISTING, CAR)).not.toBe(adFingerprint(ENTITY_TYPES.LISTING, CAR));
  });
});

describe('pickDuplicateLosers', () => {
  const copy = (id: string, fingerprint: string, baseScore: number, day: string) => ({
    id,
    fingerprint,
    baseScore,
    publishedAt: new Date(day),
  });

  it('keeps the best copy of each ad: highest score, then newest, then smallest id', () => {
    const losers = pickDuplicateLosers([
      copy('low', 'ad-1', 0.4, '2026-12-01'),
      copy('older', 'ad-1', 0.6, '2026-11-01'),
      copy('best', 'ad-1', 0.6, '2026-12-05'),
      copy('twin-b', 'ad-2', 0.5, '2026-12-01'),
      copy('twin-a', 'ad-2', 0.5, '2026-12-01'),
      copy('alone', 'ad-3', 0.1, '2026-12-01'),
    ]);
    expect(losers.sort()).toEqual(['low', 'older', 'twin-b']);
  });
});
