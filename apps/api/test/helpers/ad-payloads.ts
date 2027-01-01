import type { PrismaService } from '../../src/prisma/prisma.service';
import { freshImageUrl } from './test-images';

/** Every ad below is in the location that seedAdLocation stores. */
export const LOCATION = { governorateId: 1, wilayaId: 1 };

export const BUS = {
  title: 'Coaster 2022 for sale', description: 'Clean 30-seat bus ready for operation', dealType: 'SALE',
  busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2022, capacity: 30, mileage: 50000, condition: 'USED',
  price: 18000, get images() { return [freshImageUrl('bus')]; }, ...LOCATION,
};

export const EQUIPMENT = {
  title: 'Excavator for sale', description: 'Excavator in working condition in Muscat', equipmentType: 'EXCAVATOR',
  dealType: 'SALE', make: 'Caterpillar', model: '320D', year: 2022, condition: 'USED', price: 25000,
  get images() { return [freshImageUrl('equipment')]; }, ...LOCATION,
};

export const OPERATOR = {
  title: 'Excavator operator', description: 'Experienced operator available in Muscat', operatorType: 'OPERATOR',
  experienceYears: 5, equipmentTypes: ['EXCAVATOR'], certifications: ['HEAVY_LICENSE'], dailyRate: 35, hourlyRate: 5,
  ...LOCATION,
};

export const PART = {
  title: 'Brake pads', description: 'Original part in its box', partCategory: 'BRAKES', dealType: 'SALE',
  condition: 'NEW', isOriginal: true, price: 45, get images() { return [freshImageUrl('part')]; }, ...LOCATION,
};

export const SERVICE = {
  title: 'Oil change', description: 'Full periodic maintenance and oil change', serviceType: 'MAINTENANCE',
  providerType: 'WORKSHOP', providerName: 'Al Noor Garage', specializations: ['OIL_AND_FILTERS'], priceFrom: 15,
  get images() { return [freshImageUrl('service')]; }, ...LOCATION,
};

export async function seedAdLocation(prisma: PrismaService): Promise<void> {
  await prisma.governorate.upsert({
    where: { id: LOCATION.governorateId },
    update: {},
    create: { id: LOCATION.governorateId, nameAr: 'مسقط', nameEn: 'Muscat' },
  });
  await prisma.wilaya.upsert({
    where: { id: LOCATION.wilayaId },
    update: {},
    create: { id: LOCATION.wilayaId, nameAr: 'السيب', nameEn: 'Seeb', governorateId: LOCATION.governorateId },
  });
}
