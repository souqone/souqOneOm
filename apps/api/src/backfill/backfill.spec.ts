import { forEachCursorPage } from './backfill.utils';
import {
  buildBrandLookupIndex,
  mapPartCompatibleMakes,
} from './parts-makes.standalone';
import {
  matchWilayaFromText,
  GovernorateRef,
  WilayaRef,
} from './wilaya-ids.standalone';
import { mapCancellationPolicyForBackfill } from './cancellation-policy.standalone';
import { mapEquipmentMakeForBackfill } from './equipment-makes.standalone';
import { mapBodyTypeForBackfill } from './body-type.standalone';

describe('F13 (D-554) backfill standalone scripts & cursor paging', () => {
  describe('forEachCursorPage', () => {
    it('reads rows in pages ordered by id using cursor until exhausted', async () => {
      const allRows = [
        { id: 'row-1' },
        { id: 'row-2' },
        { id: 'row-3' },
        { id: 'row-4' },
        { id: 'row-5' },
      ];
      const cursorsSeen: Array<string | undefined> = [];
      const pagesSeen: string[][] = [];

      const scanned = await forEachCursorPage(
        async (cursorId, take) => {
          cursorsSeen.push(cursorId);
          const startIdx = cursorId ? allRows.findIndex((r) => r.id === cursorId) + 1 : 0;
          return allRows.slice(startIdx, startIdx + take);
        },
        async (page) => {
          pagesSeen.push(page.map((r) => r.id));
        },
        2,
      );

      expect(scanned).toBe(5);
      expect(cursorsSeen).toEqual([undefined, 'row-2', 'row-4']);
      expect(pagesSeen).toEqual([['row-1', 'row-2'], ['row-3', 'row-4'], ['row-5']]);
    });

    it('stops immediately on an empty table', async () => {
      const onPage = jest.fn();
      const scanned = await forEachCursorPage(async () => [], onPage, 500);
      expect(scanned).toBe(0);
      expect(onPage).not.toHaveBeenCalled();
    });
  });

  describe('parts-makes: mapPartCompatibleMakes', () => {
    const index = buildBrandLookupIndex([
      { id: 'cuid-toyota', name: 'Toyota', nameAr: 'تويوتا', slug: 'toyota' },
      { id: 'cuid-merc', name: 'Mercedes-Benz', nameAr: 'مرسيدس بنز', slug: 'mercedes-benz' },
    ]);

    it('normalizes cuid, slug, case-insensitive name, and nameAr to Brand.name and is idempotent', () => {
      const first = mapPartCompatibleMakes(['cuid-toyota', 'mercedes-benz', 'تويوتا'], index);
      expect(first).toEqual({
        next: ['Toyota', 'Mercedes-Benz'],
        changed: true,
        unknown: [],
      });

      const second = mapPartCompatibleMakes(first.next, index);
      expect(second).toEqual({
        next: ['Toyota', 'Mercedes-Benz'],
        changed: false,
        unknown: [],
      });
    });

    it('collapses valid makes with all into ["all"]', () => {
      const res = mapPartCompatibleMakes(['ALL', 'Toyota'], index);
      expect(res).toEqual({ next: ['all'], changed: true, unknown: [] });
      expect(mapPartCompatibleMakes(res.next, index).changed).toBe(false);
    });

    it('lists unknown values without dropping or mutating them', () => {
      const res = mapPartCompatibleMakes(['UnknownBrand'], index);
      expect(res).toEqual({
        next: ['UnknownBrand'],
        changed: false,
        unknown: ['UnknownBrand'],
      });
    });
  });

  describe('wilaya-ids: matchWilayaFromText', () => {
    const governorates: GovernorateRef[] = [
      { id: 1, nameAr: 'مسقط', nameEn: 'Muscat' },
      { id: 4, nameAr: 'البريمي', nameEn: 'Al Buraimi' },
      { id: 7, nameAr: 'جنوب الباطنة', nameEn: 'Al Batinah South' },
    ];
    const wilayas: WilayaRef[] = [
      { id: 1, governorateId: 1, nameAr: 'مسقط', nameEn: 'Muscat' },
      { id: 2, governorateId: 1, nameAr: 'السيب', nameEn: 'As Seeb' },
      { id: 21, governorateId: 4, nameAr: 'البريمي', nameEn: 'Al Buraimi' },
      { id: 39, governorateId: 7, nameAr: 'الرستاق', nameEn: 'Rustaq' },
    ];

    it('matches Arabic and English city inside matched governorate, normalizing أ/إ/آ and ة/ه', () => {
      expect(matchWilayaFromText('السيب', 'مسقط', governorates, wilayas)).toEqual({
        matched: true,
        governorateId: 1,
        wilayaId: 2,
      });

      expect(matchWilayaFromText('  rustaq ', 'جنوب الباطنه', governorates, wilayas)).toEqual({
        matched: true,
        governorateId: 7,
        wilayaId: 39,
      });
    });

    it('returns unmatched when governorate or city is unknown', () => {
      expect(matchWilayaFromText('مدينة غير موجودة', 'مسقط', governorates, wilayas)).toEqual({
        matched: false,
        unmatchedKey: 'مسقط/مدينة غير موجودة',
      });

      expect(matchWilayaFromText('مسقط', 'محافظة وهمية', governorates, wilayas)).toEqual({
        matched: false,
        unmatchedKey: 'gov:محافظة وهمية',
      });
    });
  });

  describe('cancellation-policy: mapCancellationPolicyForBackfill (D9)', () => {
    it('sets FREE (any case) to null and is idempotent', () => {
      const first = mapCancellationPolicyForBackfill('FREE');
      expect(first).toEqual({ next: null, changed: true });

      const lower = mapCancellationPolicyForBackfill(' free ');
      expect(lower).toEqual({ next: null, changed: true });

      const second = mapCancellationPolicyForBackfill(first.next);
      expect(second).toEqual({ next: null, changed: false });
    });

    it('keeps canonical policies unchanged and reports unknown values without changing them', () => {
      expect(mapCancellationPolicyForBackfill('FLEXIBLE')).toEqual({
        next: 'FLEXIBLE',
        changed: false,
      });
      expect(mapCancellationPolicyForBackfill('LEGACY_CUSTOM')).toEqual({
        next: 'LEGACY_CUSTOM',
        changed: false,
        unknown: 'LEGACY_CUSTOM',
      });
    });
  });

  describe('equipment-makes: mapEquipmentMakeForBackfill', () => {
    it('maps aliases (CAT, cat, كاتربيلر) to canonical key and is idempotent', () => {
      const first = mapEquipmentMakeForBackfill('CAT');
      expect(first).toEqual({ next: 'Caterpillar', changed: true });

      const ar = mapEquipmentMakeForBackfill('كاتربيلر');
      expect(ar).toEqual({ next: 'Caterpillar', changed: true });

      const second = mapEquipmentMakeForBackfill(first.next);
      expect(second).toEqual({ next: 'Caterpillar', changed: false });
    });

    it('leaves custom seller-typed makes unchanged and lists them in unknown', () => {
      expect(mapEquipmentMakeForBackfill('CustomLocalMaker')).toEqual({
        next: 'CustomLocalMaker',
        changed: false,
        unknown: 'CustomLocalMaker',
      });
    });
  });

  describe('body-type: mapBodyTypeForBackfill', () => {
    it('maps PICKUP -> TRUCK, keeps CONVERTIBLE canonical unchanged, and is idempotent', () => {
      const pickup = mapBodyTypeForBackfill('PICKUP');
      expect(pickup).toEqual({ next: 'TRUCK', changed: true });
      expect(mapBodyTypeForBackfill(pickup.next)).toEqual({ next: 'TRUCK', changed: false });

      const convertible = mapBodyTypeForBackfill('CONVERTIBLE');
      expect(convertible).toEqual({ next: 'CONVERTIBLE', changed: false });

      const lower = mapBodyTypeForBackfill('convertible');
      expect(lower).toEqual({ next: 'CONVERTIBLE', changed: true });
    });

    it('lists unknown values without changing them', () => {
      expect(mapBodyTypeForBackfill('MINIVAN')).toEqual({
        next: 'MINIVAN',
        changed: false,
        unknown: 'MINIVAN',
      });
    });
  });
});
