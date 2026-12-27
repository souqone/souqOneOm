import request from 'supertest';
import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from './setup';

interface MadeBus {
  title: string;
  make: string;
  isPicked?: boolean;
}

/** The app's form keeps the catalog's Arabic name, and other writers its English one. */
const BUSES: MadeBus[] = [
  { title: 'picked, in Arabic', make: 'هايجر', isPicked: true },
  { title: 'in English', make: 'higer' },
  { title: 'in Arabic', make: 'هايجر' },
  { title: 'typed by hand', make: 'Foton' },
];

describe('GET /buses by maker (e2e)', () => {
  beforeAll(async () => {
    await createTestApp();
    const prisma = getPrisma();
    const userId = (await registerUser()).user.id;
    const higer = await prisma.busManufacturer.upsert({
      where: { name: 'Higer' },
      update: { nameAr: 'هايجر' },
      create: { name: 'Higer', nameAr: 'هايجر', country: 'CN' },
    });
    await prisma.busListing.createMany({
      data: BUSES.map(({ title, make, isPicked }, index) => ({
        title,
        make,
        manufacturerId: isPicked ? higer.id : null,
        slug: `bus-make-${index}`,
        description: 'By maker',
        dealType: 'SALE' as const,
        busType: 'LARGE_BUS' as const,
        model: 'X',
        year: 2020,
        capacity: 45,
        price: 1000,
        status: 'ACTIVE' as const,
        userId,
      })),
    });
  });

  afterAll(closeTestApp);

  const titlesOf = async (make: string) => {
    const { body } = await request(getApp().getHttpServer()).get('/api/buses').query({ make }).expect(200);
    return body.items.map(({ title }: MadeBus) => title).sort();
  };

  it.each(['Higer', 'higer', 'هايجر'])('a catalog maker asked for as «%s» finds its buses under either name', async (make) => {
    expect(await titlesOf(make)).toEqual(['in Arabic', 'in English', 'picked, in Arabic']);
  });

  it('«Other» finds the buses whose maker is not in the catalog', async () => {
    expect(await titlesOf('Other')).toEqual(['typed by hand']);
  });

  it('a maker the catalog does not know is matched by its words', async () => {
    expect(await titlesOf('foto')).toEqual(['typed by hand']);
  });
});
