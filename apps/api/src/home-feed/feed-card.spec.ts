import { Prisma } from '@prisma/client';
import { buildFeedCard, toJsonSafe } from './feed-card';
import { withCloudinaryTransform } from './cloudinary-transform';

const dec = (v: string) => new Prisma.Decimal(v);
const CREATED = new Date('2026-12-01T10:00:00Z');
const AVATAR = 'https://res.cloudinary.com/demo/image/upload/v1/carone/users/avatars/u1.jpg';
const OWNER = {
  id: 'owner-1',
  username: 'seller',
  displayName: 'Seller',
  avatarUrl: AVATAR,
  isVerified: true,
  governorate: 'MUSCAT',
  createdAt: CREATED,
};
const LOCATION = {
  governorateId: 3,
  wilayaId: 31,
  governorateRef: { id: 3, nameAr: 'مسقط', nameEn: 'Muscat' },
  wilayaRef: { id: 31, nameAr: 'بوشر', nameEn: 'Bawshar' },
};
const PRIVATE = {
  description: 'long description',
  contactPhone: '+96890000000',
  whatsapp: '+96890000000',
  phone: '+96890000000',
  moderationReason: 'x',
  moderatedAt: CREATED,
  moderatedById: 'admin-1',
};
const IMAGES = {
  images: [
    { id: 'i1', url: 'https://img/first.jpg', order: 0 },
    { id: 'i2', url: 'https://img/2.jpg', order: 1 },
  ],
};

/** Keys no card may carry, in any section. */
const NEVER = [
  'description',
  'contactPhone',
  'whatsapp',
  'phone',
  'phoneE164',
  'moderationReason',
  'moderatedAt',
  'moderatedById',
  'password',
  'passwordHash',
];

function expectClean(card: Record<string, unknown>) {
  for (const key of NEVER) expect(card).not.toHaveProperty(key);
  expect(JSON.parse(JSON.stringify(card))).toEqual(card);
}

describe('buildFeedCard', () => {
  it('cars: the list row without description, contacts or moderation; first image; prices as numbers', () => {
    const row = {
      id: 'l1',
      title: 'Camry',
      slug: 'camry',
      status: 'ACTIVE',
      currency: 'OMR',
      createdAt: CREATED,
      sellerId: 'owner-1',
      seller: OWNER,
      ...LOCATION,
      ...IMAGES,
      _count: { images: 4 },
      make: 'Toyota',
      model: 'Camry',
      year: 2020,
      mileage: 50000,
      transmission: 'AUTOMATIC',
      condition: 'USED',
      listingType: 'RENTAL',
      price: dec('0'),
      dailyPrice: dec('15.5'),
      monthlyPrice: dec('300'),
      isPriceNegotiable: true,
      withDriver: true,
      isPremium: false,
      whatsappEnabled: true,
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      ...PRIVATE,
    };
    const card = buildFeedCard('LISTING', row);

    expectClean(card);
    expect(card).toMatchObject({
      id: 'l1',
      title: 'Camry',
      status: 'ACTIVE',
      currency: 'OMR',
      createdAt: '2026-12-01T10:00:00.000Z',
      make: 'Toyota',
      model: 'Camry',
      year: 2020,
      mileage: 50000,
      transmission: 'AUTOMATIC',
      condition: 'USED',
      listingType: 'RENTAL',
      price: 0,
      dailyPrice: 15.5,
      monthlyPrice: 300,
      isPriceNegotiable: true,
      withDriver: true,
      isPremium: false,
      whatsappEnabled: true,
      sellerId: 'owner-1',
      governorateId: 3,
      wilayaId: 31,
      governorateRef: LOCATION.governorateRef,
      wilayaRef: LOCATION.wilayaRef,
      _count: { images: 4 },
    });
    expect(card.images).toEqual([{ id: 'i1', url: 'https://img/first.jpg', order: 0 }]);
    expect(card.seller).toEqual({
      ...OWNER,
      createdAt: '2026-12-01T10:00:00.000Z',
      avatarUrl:
        'https://res.cloudinary.com/demo/image/upload/w_96,f_auto,q_auto/v1/carone/users/avatars/u1.jpg',
    });
    // The input row is not changed.
    expect(row.images).toHaveLength(2);
    expect(row.description).toBe('long description');
  });

  it('buses: also drops the contract fields, like the buses list', () => {
    const card = buildFeedCard('BUS_LISTING', {
      id: 'b1',
      title: 'Coaster',
      userId: 'owner-1',
      user: OWNER,
      ...LOCATION,
      ...IMAGES,
      _count: { images: 2 },
      busListingType: 'BUS_SALE_WITH_CONTRACT',
      busType: 'COASTER',
      capacity: 30,
      price: dec('9000'),
      contractClient: 'School',
      contractMonthly: dec('800'),
      contractDuration: 12,
      contractExpiry: CREATED,
      ...PRIVATE,
    });
    expectClean(card);
    for (const key of ['contractClient', 'contractMonthly', 'contractDuration', 'contractExpiry']) {
      expect(card).not.toHaveProperty(key);
    }
    expect(card).toMatchObject({
      busListingType: 'BUS_SALE_WITH_CONTRACT',
      capacity: 30,
      price: 9000,
    });
    expect((card.user as Record<string, unknown>).avatarUrl).toContain(
      '/upload/w_96,f_auto,q_auto/',
    );
  });

  it('operators: no images relation, keeps profileImageUrl and arrays', () => {
    const card = buildFeedCard('OPERATOR_LISTING', {
      id: 'o1',
      title: 'Crane operator',
      userId: 'owner-1',
      user: { ...OWNER, avatarUrl: null },
      ...LOCATION,
      operatorType: 'CRANE',
      experienceYears: 8,
      equipmentTypes: ['CRANE'],
      certifications: ['A', 'B'],
      dailyRate: dec('40'),
      hourlyRate: null,
      isPriceNegotiable: false,
      profileImageUrl: 'https://img/p.jpg',
      ...PRIVATE,
    });
    expectClean(card);
    expect(card).toMatchObject({
      operatorType: 'CRANE',
      experienceYears: 8,
      equipmentTypes: ['CRANE'],
      certifications: ['A', 'B'],
      dailyRate: 40,
      hourlyRate: null,
      profileImageUrl: 'https://img/p.jpg',
    });
    expect(card).not.toHaveProperty('images');
    expect((card.user as Record<string, unknown>).avatarUrl).toBeNull();
  });

  it('parts and services: seller under seller / user, price ranges as numbers', () => {
    const part = buildFeedCard('SPARE_PART', {
      id: 'p1',
      sellerId: 'owner-1',
      seller: OWNER,
      ...IMAGES,
      _count: { images: 2 },
      price: dec('40'),
      compatibleMakes: ['Toyota'],
      ...PRIVATE,
    });
    expectClean(part);
    expect(part).toMatchObject({ price: 40, compatibleMakes: ['Toyota'] });
    const service = buildFeedCard('CAR_SERVICE', {
      id: 's1',
      userId: 'owner-1',
      user: OWNER,
      ...IMAGES,
      _count: { images: 2 },
      priceFrom: dec('5'),
      priceTo: dec('9.5'),
      workingDays: ['SAT'],
      ...PRIVATE,
    });
    expectClean(service);
    expect(service).toMatchObject({ priceFrom: 5, priceTo: 9.5, workingDays: ['SAT'] });
  });

  it('owner object never carries phone or email even if a select ever adds them', () => {
    const card = buildFeedCard('EQUIPMENT_LISTING', {
      id: 'e1',
      userId: 'owner-1',
      user: { ...OWNER, phone: '+96890000000', email: 'a@example.test', phoneE164: 'x' },
    });
    expect(card.user).not.toHaveProperty('phone');
    expect(card.user).not.toHaveProperty('email');
    expect(card.user).not.toHaveProperty('phoneE164');
  });
});

describe('toJsonSafe', () => {
  it('turns Decimal into number and Date into ISO, deeply, and drops undefined', () => {
    expect(toJsonSafe({ a: dec('1.25'), b: [CREATED], c: { d: undefined, e: null } })).toEqual({
      a: 1.25,
      b: ['2026-12-01T10:00:00.000Z'],
      c: { e: null },
    });
  });
});

describe('withCloudinaryTransform', () => {
  it('adds the transformation after /upload/ on Cloudinary image URLs only', () => {
    expect(
      withCloudinaryTransform(
        'https://res.cloudinary.com/c/image/upload/v12/a/b.jpg',
        'w_400,f_auto,q_auto',
      ),
    ).toBe('https://res.cloudinary.com/c/image/upload/w_400,f_auto,q_auto/v12/a/b.jpg');
    expect(
      withCloudinaryTransform(
        'https://res.cloudinary.com/c/image/upload/c_fill,h_10/a.jpg',
        'w_96',
      ),
    ).toBe('https://res.cloudinary.com/c/image/upload/w_96/c_fill,h_10/a.jpg');
  });
  it('leaves other URLs, values and already transformed URLs alone', () => {
    const done = 'https://res.cloudinary.com/c/image/upload/w_96/a.jpg';
    expect(withCloudinaryTransform(done, 'w_96')).toBe(done);
    expect(withCloudinaryTransform('https://img.example/a.jpg', 'w_96')).toBe(
      'https://img.example/a.jpg',
    );
    expect(withCloudinaryTransform('http://res.cloudinary.com/c/image/upload/a.jpg', 'w_96')).toBe(
      'http://res.cloudinary.com/c/image/upload/a.jpg',
    );
    expect(withCloudinaryTransform('https://res.cloudinary.com/c/video/upload/a.mp4', 'w_96')).toBe(
      'https://res.cloudinary.com/c/video/upload/a.mp4',
    );
    expect(withCloudinaryTransform('not a url', 'w_96')).toBe('not a url');
    expect(withCloudinaryTransform(null, 'w_96')).toBeNull();
  });
});
