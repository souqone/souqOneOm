import {
  BusListing,
  CarService,
  EquipmentListing,
  Listing,
  OperatorListing,
  Prisma,
  SparePart,
} from '@prisma/client';
import { ENTITY_TYPES } from '../../src/common/constants/entity-types.constants';
import { buildFeedCard } from '../../src/home-feed/feed-card';
import { FEED_ENTITY_CONFIG, FeedEntityType } from '../../src/home-feed/home-feed.constants';
import { RankCandidate } from '../../src/home-feed/ranking/feed-personalization';

/** The moment the made-up home below is read at. */
export const HOME_NOW = new Date('2026-12-13T12:00:00.000Z');
const HOUR_MS = 3_600_000;

/** One row of feed_items: what ranking reads, and the stored card. */
export interface FeedAd {
  candidate: RankCandidate;
  card: Record<string, unknown>;
}

const MUSCAT = {
  governorateId: 1,
  wilayaId: 11,
  governorateRef: { id: 1, nameAr: 'مسقط', nameEn: 'Muscat', isActive: true },
  wilayaRef: {
    id: 11, nameAr: 'بوشر', nameEn: 'Bawshar', isActive: true, governorateId: 1, latitude: 23.55, longitude: 58.4,
  },
};
const MUSCAT_POINT = { latitude: 23.5512, longitude: 58.4023 };

const dec = (value: number) => new Prisma.Decimal(value);

/** Columns every listing table has. */
function common(id: string, createdAt: Date) {
  return {
    id,
    slug: `slug-${id}`,
    description: 'وصف الإعلان',
    currency: 'OMR',
    governorateId: MUSCAT.governorateId,
    wilayaId: MUSCAT.wilayaId,
    ...MUSCAT_POINT,
    whatsappEnabled: true,
    status: 'ACTIVE' as const,
    hiddenByOwnerStatus: false,
    hiddenByModeration: false,
    moderationReason: null,
    moderatedAt: null,
    moderatedById: null,
    viewCount: 12,
    createdAt,
    updatedAt: createdAt,
  };
}

const OLD_LOCATION_TEXT = { governorate: 'مسقط', city: 'بوشر' };
const PRIVATE_CONTACT = { contactPhone: '+96800000000', whatsapp: '+96800000000' };
const RENTAL_PRICES = { dailyPrice: null, monthlyPrice: null };
const PREMIUM = { isPremium: false, featuredUntil: null };
const NEGOTIABLE = { isPriceNegotiable: true };
const FEATURES = { features: ['كاميرا خلفية', 'مكيف'] };

type RowOf = (id: string, ownerId: string, createdAt: Date) => object;

const ROW_OF: Record<FeedEntityType, RowOf> = {
  [ENTITY_TYPES.LISTING]: (id, sellerId, createdAt): Listing => ({
    ...common(id, createdAt), ...OLD_LOCATION_TEXT, ...RENTAL_PRICES, ...PREMIUM, ...NEGOTIABLE, ...FEATURES,
    version: 1, sellerId,
    title: 'تويوتا كامري 2020', make: 'Toyota', model: 'Camry', trim: 'GLE', year: 2020, mileage: 85000,
    fuelType: 'PETROL', transmission: 'AUTOMATIC', bodyType: 'SEDAN', exteriorColor: 'أبيض', interior: 'جلد',
    engineSize: '2.5', horsepower: 203, doors: 4, seats: 5, driveType: 'FWD', dealType: 'SALE', price: dec(4500),
    withDriver: false, depositAmount: null, minRentalDays: null, kmLimitPerDay: null, cancellationPolicy: null,
    deliveryAvailable: false, insuranceIncluded: false, condition: 'USED', brandId: 'brand-1', carModelId: 'model-1',
    carTrimId: null,
  }),
  [ENTITY_TYPES.BUS_LISTING]: (id, userId, createdAt): BusListing => ({
    ...common(id, createdAt), ...PREMIUM, ...NEGOTIABLE, ...FEATURES, version: 1, deletedAt: null, userId,
    title: 'تويوتا كوستر 30 راكب', dealType: 'RENTAL', hasContract: true, busType: 'COASTER', make: 'Toyota',
    model: 'Coaster', manufacturerId: null, modelId: null, year: 2018, capacity: 30, mileage: 120000,
    fuelType: 'DIESEL', transmission: 'MANUAL', condition: 'USED', plateNumber: null, price: null,
    contractType: 'SCHOOL', contractClient: 'جهة خاصة', contractMonthly: dec(900), contractDuration: 12,
    contractExpiry: createdAt, dailyPrice: dec(60), monthlyPrice: dec(1200), withDriver: true,
  }),
  [ENTITY_TYPES.EQUIPMENT_LISTING]: (id, userId, createdAt): EquipmentListing => ({
    ...common(id, createdAt), ...OLD_LOCATION_TEXT, ...PRIVATE_CONTACT, ...RENTAL_PRICES, ...PREMIUM, ...NEGOTIABLE,
    ...FEATURES, version: 1, deletedAt: null, userId, title: 'شيول كاتربيلر 950', equipmentType: 'LOADER', dealType: 'SALE', make: 'CAT',
    model: '950', year: 2012, condition: 'USED', capacity: null, power: null, weight: null, hoursUsed: 8000,
    price: dec(25000), withOperator: false, deliveryAvailable: true, budgetMin: null, budgetMax: null,
    rentalDuration: null, startDate: null, endDate: null, quantity: null, siteDetails: null,
  }),
  [ENTITY_TYPES.SPARE_PART]: (id, sellerId, createdAt): SparePart => ({
    ...common(id, createdAt), ...OLD_LOCATION_TEXT, ...PRIVATE_CONTACT, ...NEGOTIABLE, version: 1, deletedAt: null, sellerId,
    title: 'مضخة ماء كامري', partCategory: 'ENGINE', dealType: 'SALE', condition: 'NEW', partNumber: 'PN-16100',
    compatibleMakes: ['Toyota'], compatibleModels: ['Camry'], compatibleVehicleTypes: ['CAR'], yearFrom: 2015,
    yearTo: 2020, isOriginal: true, price: dec(40), hasWarranty: true, warrantyDuration: '6 أشهر', quantity: '2',
  }),
  [ENTITY_TYPES.CAR_SERVICE]: (id, userId, createdAt): CarService => ({
    ...common(id, createdAt), ...PRIVATE_CONTACT, version: 1, deletedAt: null, userId, title: 'غسيل سيارات متنقل',
    serviceType: 'CLEANING', providerType: 'WORKSHOP', providerName: 'مغسلة النور', priceFrom: dec(5), priceTo: dec(15),
    isHomeService: true, workingHoursOpen: '08:00', workingHoursClose: '20:00', workingDays: ['SUN', 'MON'],
    address: 'شارع السلطان قابوس، مبنى 12', website: null, specializations: ['غسيل'],
  }),
  [ENTITY_TYPES.OPERATOR_LISTING]: (id, userId, createdAt): OperatorListing => ({
    ...common(id, createdAt), ...OLD_LOCATION_TEXT, ...PRIVATE_CONTACT, ...NEGOTIABLE, userId, title: 'سائق معدات ثقيلة',
    operatorType: 'OPERATOR', specializations: ['حفر'], experienceYears: 7, equipmentTypes: ['EXCAVATOR'],
    certifications: ['HEAVY_LICENSE'], dailyRate: dec(25), hourlyRate: null, isAvailableForWork: true,
    profileImageUrl: `https://res.cloudinary.com/demo/image/upload/v1/${id}.jpg`,
  }),
};

/** Changes to one ad: ranking columns by name, and columns of its own row under `row`. */
export type FeedAdOptions = Partial<RankCandidate> & { row?: Record<string, unknown> };

/** One feed row, its card built by the same function that fills feed_items. */
export function feedAd(entityType: FeedEntityType, n: number, options: FeedAdOptions = {}): FeedAd {
  const { row: rowChanges, ...ranking } = options;
  const { section, ownerRelation } = FEED_ENTITY_CONFIG[entityType];
  const entityId = `${section}-${n}`;
  const candidate: RankCandidate = {
    key: `${entityType}:${entityId}`,
    entityType,
    entityId,
    sellerId: `seller-of-${entityId}`,
    section,
    subKey: null,
    modelKey: null,
    governorateId: MUSCAT.governorateId,
    wilayaId: MUSCAT.wilayaId,
    ...MUSCAT_POINT,
    price: 100,
    imageCount: 4,
    publishedAt: new Date(HOME_NOW.getTime() - 5 * 24 * HOUR_MS),
    qualityScore: 0.8,
    baseScore: 1 - n / 1000,
    freshSlotEligible: false,
    ...ranking,
  };
  const owner = {
    id: candidate.sellerId,
    username: `user-${entityId}`,
    displayName: 'سالم',
    avatarUrl: 'https://res.cloudinary.com/demo/image/upload/v1/avatar.jpg',
    isVerified: true,
    governorate: 'مسقط',
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
  };
  const images =
    entityType === ENTITY_TYPES.OPERATOR_LISTING
      ? {}
      : {
          images: [{ id: `img-${entityId}`, url: `https://res.cloudinary.com/demo/image/upload/v1/${entityId}.jpg`, order: 0 }],
          _count: { images: candidate.imageCount },
        };
  const card = buildFeedCard(entityType, {
    ...ROW_OF[entityType](entityId, candidate.sellerId, candidate.publishedAt),
    governorateRef: MUSCAT.governorateRef,
    wilayaRef: MUSCAT.wilayaRef,
    [ownerRelation]: owner,
    ...images,
    ...rowChanges,
  });
  return { candidate, card };
}
