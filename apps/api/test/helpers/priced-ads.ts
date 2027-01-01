import { ListingType, PrismaClient } from '@prisma/client';

/**
 * The same priced cars, buses and equipment for the section lists and for the search, which must read them alike.
 */
interface PricedAd {
  title: string;
  dealType: ListingType;
  price?: number;
  dailyPrice?: number;
  monthlyPrice?: number;
  budgetMin?: number;
  budgetMax?: number;
}

export const RENTS: PricedAd[] = [
  { title: 'day 30', dealType: 'RENTAL', dailyPrice: 30, monthlyPrice: 700 },
  { title: 'day 12', dealType: 'RENTAL', dailyPrice: 12 },
  { title: 'month 450', dealType: 'RENTAL', monthlyPrice: 450 },
  { title: 'month 250', dealType: 'RENTAL', monthlyPrice: 250 },
];
export const SALES: PricedAd[] = [
  { title: 'sale 9000', dealType: 'SALE', price: 9000 },
  { title: 'sale 300', dealType: 'SALE', price: 300 },
];

const written = (ad: PricedAd, section: string, index: number) => ({
  ...ad,
  slug: `price-${section}-${index}`,
  description: 'Priced',
  status: 'ACTIVE' as const,
});

const seedCars = (prisma: PrismaClient, sellerId: string) => {
  const wanted: PricedAd[] = [
    { title: 'wanted without a budget', dealType: 'WANTED', price: 0 },
    { title: 'wanted 4000', dealType: 'WANTED', price: 4000 },
  ];
  return prisma.listing.createMany({
    data: [...SALES, ...RENTS, ...wanted].map((ad, index) => ({
      ...written(ad, 'car', index),
      // The app sends 0 as the price of a rental, and an ad moved from sale to rent keeps its sale price.
      price: ad.price ?? (index % 2) * 8000,
      sellerId,
      make: 'Toyota',
      model: 'Camry',
      year: 2020,
    })),
  });
};

const seedBuses = (prisma: PrismaClient, userId: string) => {
  // New wanted buses are refused today; the column still lets one stand with no price.
  const wanted: PricedAd[] = [
    { title: 'wanted without a price', dealType: 'WANTED' },
    { title: 'wanted at zero', dealType: 'WANTED', price: 0 },
    { title: 'wanted 100', dealType: 'WANTED', price: 100 },
    { title: 'wanted 4000', dealType: 'WANTED', price: 4000 },
  ];
  return prisma.busListing.createMany({
    data: [...SALES, ...RENTS, ...wanted].map((ad, index) => ({
      ...written(ad, 'bus', index),
      // A rental may be stored with the daily rent 0 when only the monthly one is given.
      dailyPrice: ad.title === 'month 450' ? 0 : ad.dailyPrice,
      userId,
      busType: 'COASTER' as const,
      make: 'Toyota',
      model: 'Coaster',
      year: 2020,
      capacity: 30,
    })),
  });
};

const seedEquipment = (prisma: PrismaClient, userId: string) => {
  const wanted: PricedAd[] = [
    { title: 'budget up to 900', dealType: 'WANTED', budgetMin: 100, budgetMax: 900 },
    { title: 'budget from 200', dealType: 'WANTED', budgetMin: 200 },
  ];
  return prisma.equipmentListing.createMany({
    data: [...SALES, ...RENTS, ...wanted].map((ad, index) => ({
      ...written(ad, 'equipment', index),
      userId,
      equipmentType: 'CRANE' as const,
    })),
  });
};

export async function seedPricedAds(prisma: PrismaClient, ownerId: string): Promise<void> {
  await seedCars(prisma, ownerId);
  await seedBuses(prisma, ownerId);
  await seedEquipment(prisma, ownerId);
}

/** The days first and then the months, because a day's rent is never weighed against a month's. */
export const CHEAPEST_RENTS = ['day 12', 'day 30', 'month 250', 'month 450'];
export const DEAREST_RENTS = ['day 30', 'day 12', 'month 450', 'month 250'];

/** The rents whose card shows a price in the range, the cheapest first. */
export const RENTS_IN_RANGE: { range: string; from?: number; to?: number; titles: string[] }[] = [
  { range: 'up to a daily rent', to: 12, titles: ['day 12'] },
  { range: 'just under a daily rent', to: 11, titles: [] },
  { range: 'from a rent that only a month reaches', from: 250, titles: ['month 250', 'month 450'] },
  { range: 'between a day and a month', from: 13, to: 250, titles: ['day 30', 'month 250'] },
];

/**
 * Ads of the sections with one price. The dear ones have the word «Priced» in their title and the cheap ones in
 * their description only, so an order that weighs the text first would open with the dear ones.
 */
export async function seedOnePriceAds(prisma: PrismaClient, ownerId: string, otherOwnerIds: string[]): Promise<void> {
  const { id: wilayaId, governorateId } = await prisma.wilaya.findFirstOrThrow();
  const ad = (title: string) => ({
    title,
    slug: `one-price-${title.replaceAll(' ', '-')}`,
    description: 'Priced',
    status: 'ACTIVE' as const,
    governorateId,
    wilayaId,
  });
  const part = { sellerId: ownerId, partCategory: 'BRAKES' as const };
  await prisma.sparePart.createMany({
    data: [{ ...ad('Priced 90'), ...part, price: 90 }, { ...ad('part 15'), ...part, price: 15 }, { ...ad('Priced 40'), ...part, price: 40 }],
  });
  const service = { userId: ownerId, serviceType: 'TOWING' as const, providerType: 'MOBILE' as const, providerName: 'Owner' };
  await prisma.carService.createMany({
    data: [
      { ...ad('Priced from 60'), ...service, priceFrom: 60 },
      { ...ad('service from 5'), ...service, priceFrom: 5 },
      { ...ad('Priced on request'), ...service },
    ],
  });
  const [secondOwner, thirdOwner, fourthOwner] = otherOwnerIds;
  const operator = { operatorType: 'OPERATOR' as const };
  await prisma.operatorListing.createMany({
    data: [
      { ...ad('Priced 45 a day'), ...operator, userId: ownerId, dailyRate: 45 },
      { ...ad('operator 20 a day'), ...operator, userId: secondOwner, dailyRate: 20 },
      { ...ad('Priced by the hour'), ...operator, userId: thirdOwner, hourlyRate: 3 },
      { ...ad('Priced 10 but busy'), ...operator, userId: fourthOwner, dailyRate: 10, isAvailableForWork: false },
    ],
  });
}
