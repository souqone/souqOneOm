import { Prisma } from '@prisma/client';
import {
  baseScore,
  dedupeKey,
  feedImageCount,
  feedPrice,
  freshnessScore,
  penaltyMultiplier,
  qualityScore,
  SCORE_WEIGHTS,
  QUALITY_WEIGHTS,
} from './feed-scoring';

const dec = (v: string) => new Prisma.Decimal(v);
const LONG = 'x'.repeat(80);

describe('feed scoring', () => {
  it('weights add up to 1', () => {
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(SCORE_WEIGHTS)).toBeCloseTo(1, 10);
    expect(sum(QUALITY_WEIGHTS)).toBeCloseTo(1, 10);
  });

  describe('feedPrice', () => {
    it('takes the first positive price field, in OMR', () => {
      expect(feedPrice({ price: dec('0'), dailyPrice: dec('15.5') })).toBe(15.5);
      expect(feedPrice({ price: dec('1200') })).toBe(1200);
      expect(feedPrice({ priceFrom: dec('5'), priceTo: dec('9') })).toBe(5);
      expect(feedPrice({ dailyRate: null, hourlyRate: dec('7') })).toBe(7);
      expect(feedPrice({ budgetMin: dec('300') })).toBe(300);
    });
    it('is null when there is no positive price', () => {
      expect(feedPrice({ price: null, dailyPrice: dec('0') })).toBeNull();
      expect(feedPrice({})).toBeNull();
    });
  });

  describe('feedImageCount', () => {
    it('prefers _count.images, then the images array, then the operator photo', () => {
      expect(feedImageCount({ images: [{}], _count: { images: 7 } })).toBe(7);
      expect(feedImageCount({ images: [{}, {}] })).toBe(2);
      expect(feedImageCount({ profileImageUrl: 'https://x/y.jpg' })).toBe(1);
      expect(feedImageCount({})).toBe(0);
    });
  });

  describe('qualityScore', () => {
    const fullCar = {
      _count: { images: 6 },
      price: dec('5000'),
      description: LONG,
      make: 'Toyota',
      model: 'Camry',
      year: 2020,
      mileage: 1000,
      transmission: 'AUTOMATIC',
      fuelType: 'PETROL',
      condition: 'USED',
      governorateId: 3,
    };

    it('is 1 for a complete listing', () => {
      expect(qualityScore('LISTING', fullCar)).toBe(1);
    });

    it('counts each part with its weight', () => {
      expect(qualityScore('LISTING', { ...fullCar, _count: { images: 3 } })).toBeCloseTo(
        1 - 0.35 / 2,
        4,
      );
      expect(qualityScore('LISTING', { ...fullCar, price: null })).toBeCloseTo(0.85, 4);
      expect(qualityScore('LISTING', { ...fullCar, description: 'short' })).toBeCloseTo(0.85, 4);
      expect(
        qualityScore('LISTING', { ...fullCar, governorateId: null, wilayaId: null }),
      ).toBeCloseTo(0.85, 4);
      // 2 of 7 car spec fields missing.
      expect(qualityScore('LISTING', { ...fullCar, mileage: null, fuelType: null })).toBeCloseTo(
        1 - 0.2 * (2 / 7),
        4,
      );
    });

    it('treats empty strings and empty arrays as not filled', () => {
      const service = {
        _count: { images: 6 },
        priceFrom: dec('5'),
        description: LONG,
        governorateId: 1,
        serviceType: 'WASH',
        providerType: 'COMPANY',
        providerName: '  ',
        workingDays: [],
        workingHoursOpen: '08:00',
        workingHoursClose: '20:00',
      };
      expect(qualityScore('CAR_SERVICE', service)).toBeCloseTo(1 - 0.2 * (2 / 6), 4);
    });

    it('is 0 for an empty row', () => {
      expect(qualityScore('OPERATOR_LISTING', {})).toBe(0);
    });
  });

  describe('freshnessScore', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    it('is 1 when new and halves every section half-life', () => {
      expect(freshnessScore('LISTING', now, now)).toBe(1);
      expect(freshnessScore('LISTING', new Date(now.getTime() - 72 * 3_600_000), now)).toBe(0.5);
      expect(freshnessScore('SPARE_PART', new Date(now.getTime() - 168 * 3_600_000), now)).toBe(
        0.5,
      );
      expect(freshnessScore('CAR_SERVICE', new Date(now.getTime() - 480 * 3_600_000), now)).toBe(
        0.25,
      );
    });
    it('never goes above 1 for a date in the future', () => {
      expect(freshnessScore('BUS_LISTING', new Date(now.getTime() + 3_600_000), now)).toBe(1);
    });
  });

  describe('baseScore', () => {
    it('applies the plan weights', () => {
      expect(
        baseScore({ freshness: 1, quality: 1, trust: 1, popularity: 1, penaltyFlags: [] }),
      ).toBe(1);
      expect(
        baseScore({ freshness: 1, quality: 0, trust: 0, popularity: 0, penaltyFlags: [] }),
      ).toBe(0.4);
      expect(
        baseScore({ freshness: 0, quality: 1, trust: 0.5, popularity: 0, penaltyFlags: [] }),
      ).toBe(0.325);
    });
    it('multiplies the penalties and ignores unknown flags', () => {
      expect(penaltyMultiplier(['OPEN_REPORT', 'NO_REPLY'])).toBeCloseTo(0.4, 10);
      expect(
        baseScore({
          freshness: 1,
          quality: 1,
          trust: 1,
          popularity: 1,
          penaltyFlags: ['STALE', 'DUPLICATE'],
        }),
      ).toBe(0.6);
    });
    it('clamps inputs to 0..1', () => {
      expect(
        baseScore({ freshness: 2, quality: -1, trust: NaN, popularity: 1, penaltyFlags: [] }),
      ).toBe(0.6);
    });
  });

  describe('dedupeKey', () => {
    it('matches the same seller, title (case and spaces ignored) and price', () => {
      expect(dedupeKey('u1', ' Toyota  Camry ', 5000)).toBe(dedupeKey('u1', 'toyota camry', 5000));
    });
    it('differs on seller or price', () => {
      expect(dedupeKey('u1', 'Camry', 5000)).not.toBe(dedupeKey('u2', 'Camry', 5000));
      expect(dedupeKey('u1', 'Camry', 5000)).not.toBe(dedupeKey('u1', 'Camry', null));
    });
  });
});
