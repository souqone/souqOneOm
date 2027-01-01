/**
 * The web against the API contract: the client version header, the `dealType` fields an ad
 * comes with, and the params the lists accept. The allowed values are read from the file the
 * API publishes them in, so a change there fails here.
 */
import React from 'react';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ar from '@/messages/ar.json';
import serverContract from '../../../api/src/common/options/options-contract.json';
import CarsPage from '@/app/[locale]/cars/page';
import EquipmentPage from '@/app/[locale]/equipment/page';
import EquipmentWantedPage from '@/app/[locale]/equipment/requests/page';
import MyListingsPage from '@/app/[locale]/my-listings/page';
import SaleDetailClient from '@/app/[locale]/sale/[type]/[id]/sale-detail-client';
import { BusesLandingClient } from '@/app/[locale]/buses/buses-landing-client';
import { CarsShell } from '@/app/[locale]/cars/cars-shell';
import { EquipmentShell } from '@/app/[locale]/equipment/equipment-shell';
import SubNavBar from '@/components/layout/SubNavBar';
import { BusFormShell } from '@/features/ads/components/forms/bus/BusFormShell';
import { CarFormShell } from '@/features/ads/components/forms/car/CarFormShell';
import { EquipmentFormShell } from '@/features/ads/components/forms/equipment/EquipmentFormShell';
import { CategoriesSection } from '@/features/home/components/categories-section';
import { UnifiedCard } from '@/features/listings/components/UnifiedCard';
import { FILTERS_CONFIG } from '@/features/listings/config/filters.config';
import { useItemTransformers } from '@/features/listings/hooks/useItemTransformers';
import type { UnifiedListingItem } from '@/features/listings/types/unified-item.types';
import { buildQueryParams, parseUrlFilters } from '@/features/listings/utils/filter-helpers';
import type { BusListingItem } from '@/lib/api/buses';
import type { EquipmentListingItem } from '@/lib/api/equipment';
import type { ListingItem } from '@/lib/api/listings';
import type { SparePartItem } from '@/lib/api/parts';
import { apiRequest, setAuthToken, setRefreshToken } from '@/lib/auth';

const route = vi.hoisted(() => ({ pathname: '/', params: {} as Record<string, string>, replace: vi.fn() }));

vi.mock('next/navigation', () => ({
  useParams: () => route.params,
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: route.replace }),
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  notFound: vi.fn(),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    React.createElement('a', { href, className }, children),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: route.replace }),
  usePathname: () => route.pathname,
}));
vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isAuthenticated: true, isLoading: false }),
}));
vi.mock('@/providers/auth-modal-provider', () => ({ useAuthModal: () => ({ openAuth: vi.fn() }) }));
vi.mock('@/providers/favorites-provider', () => ({
  useFavContext: () => ({ isFav: () => false, toggleFav: { mutate: vi.fn() } }),
}));
// Site chrome and the seller box (it uses rich text the test translator lacks), not under test.
vi.mock('@/features/sale/components/SellerRow', () => ({ SellerRow: () => null }));
vi.mock('@/components/layout/navbar', () => ({ Navbar: () => null }));

// ── Ads as the API returns them ──────────────────────────────────────────────

const base = {
  slug: 'ad', description: 'وصف الإعلان', currency: 'OMR', isPriceNegotiable: false, status: 'ACTIVE',
  viewCount: 0, createdAt: '2026-12-01T00:00:00.000Z', images: [], features: [],
};
const seller = { id: 'u2', username: 'seller', displayName: 'بائع', isVerified: true };
const carSeller = { ...seller, avatarUrl: null, phone: null, governorate: null, createdAt: base.createdAt };

const car = (over: Partial<ListingItem>) => ({
  ...base, id: 'car1', title: 'تويوتا كامري', make: 'Toyota', model: 'Camry', year: 2022, price: '6500',
  dealType: 'SALE', seller: carSeller, ...over,
} satisfies Partial<ListingItem>) as unknown as ListingItem;

const bus = (over: Partial<BusListingItem>) => ({
  ...base, id: 'bus1', title: 'كوستر', busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2021,
  capacity: 30, condition: 'USED', price: '18000', dealType: 'SALE', hasContract: false, user: seller, ...over,
} satisfies Partial<BusListingItem>) as unknown as BusListingItem;

const equipment = (over: Partial<EquipmentListingItem>) => ({
  ...base, id: 'eq1', title: 'حفار', equipmentType: 'EXCAVATOR', condition: 'USED', price: '25000',
  dealType: 'SALE', user: seller, ...over,
} satisfies Partial<EquipmentListingItem>) as unknown as EquipmentListingItem;

const part = (over: Partial<SparePartItem>) => ({
  ...base, id: 'part1', title: 'فحمات', partCategory: 'BRAKES', condition: 'NEW', isOriginal: true, price: '45',
  dealType: 'SALE', compatibleMakes: [], compatibleModels: [], seller, ...over,
} satisfies Partial<SparePartItem>) as unknown as SparePartItem;

const page = <T,>(items: T[]) => ({ items, meta: { total: items.length, page: 1, limit: 20, totalPages: 1 } });

// ── Fake API ─────────────────────────────────────────────────────────────────

type Call = { url: URL; contract: string | null };
let calls: Call[] = [];
let answer: (url: URL) => { status?: number; body: unknown } = () => ({ body: page([]) });

beforeEach(() => {
  calls = [];
  answer = () => ({ body: page([]) });
  route.pathname = '/';
  route.params = {};
  route.replace.mockClear();
  localStorage.clear();
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, contract: new Headers(init?.headers).get('X-Client-Contract') });
    const { status = 200, body } = answer(url);
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function withQueries(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const requested = (path: string) => calls.filter((call) => call.url.pathname === `/api/v1${path}`);

// ── Requests ─────────────────────────────────────────────────────────────────

describe('client contract header', () => {
  it('is sent with a signed-in request and with its retry after a token refresh', async () => {
    setAuthToken('old');
    setRefreshToken('refresh');
    let lists = 0;
    answer = (url) => {
      if (url.pathname.endsWith('/auth/refresh')) return { body: { accessToken: 'new' } };
      return ++lists === 1 ? { status: 401, body: {} } : { body: page([]) };
    };

    await apiRequest('/listings');

    expect(requested('/listings').map((call) => call.contract)).toEqual(['4', '4']);
  });
});

describe('server-rendered pages', () => {
  it.each([
    ['cars', CarsPage, '/listings', ['SALE', 'RENTAL']],
    ['equipment', EquipmentPage, '/equipment', ['SALE', 'RENTAL', 'WANTED']],
  ])('asks for %s by dealType, with the contract header', async (_section, Page, path, dealTypes) => {
    await Page();

    expect(requested(path).map((call) => call.url.searchParams.get('dealType'))).toEqual(dealTypes);
    expect(calls.filter((call) => call.contract !== '4' || call.url.searchParams.has('listingType'))).toEqual([]);
  });

  it('asks for equipment requests as wanted ads', async () => {
    render(withQueries(<EquipmentWantedPage />));

    await waitFor(() => expect(requested('/equipment')).toHaveLength(1));
    expect(requested('/equipment')[0].url.search).toBe('?page=1&limit=12&dealType=WANTED');
  });
});

// ── Filters and the links that set them ──────────────────────────────────────

const SECTIONS = ['cars', 'buses', 'equipment'] as const;

function serverParams(section: (typeof SECTIONS)[number], query: string) {
  const fields = FILTERS_CONFIG[section];
  return buildQueryParams(parseUrlFilters(new URLSearchParams(query), fields), fields);
}

describe('browse filters', () => {
  it.each(SECTIONS)('every %s deal choice is one the API accepts', (section) => {
    const choices = FILTERS_CONFIG[section].find((field) => field.key === 'dealType')!.options!;

    for (const { value } of choices) {
      expect(serverContract.dealTypeBySection[section]).toContain(serverParams(section, `dealType=${value}`).dealType);
    }
  });

  it('asks for buses with a contract as sales that have one', () => {
    expect(serverParams('buses', 'dealType=SALE_WITH_CONTRACT')).toEqual({ dealType: 'SALE', hasContract: 'true' });
  });

  it('offers only body types the API accepts', () => {
    const choices = FILTERS_CONFIG.cars.find((field) => field.key === 'bodyType')!.options!;

    expect(choices.filter(({ value }) => !serverContract.bodyType.includes(value))).toEqual([]);
  });

  it.each([
    ['cars', '/ar/cars', <CarsShell key="cars" saleCars={[]} rentalCars={[car({ dealType: 'RENTAL' })]} services={[]} parts={[]} />],
    ['buses', '/ar/buses', <BusesLandingClient key="buses" buses={[]} totalBuses={0} />],
    ['buses', '/ar/buses', <SubNavBar key="nav" />],
    ['equipment', '/ar/equipment', <EquipmentShell key="eq" saleEquipment={[]} rentalEquipment={[equipment({ dealType: 'RENTAL' })]} operators={[]} requests={[]} />],
    ['cars', '/ar', <CategoriesSection key="home" />],
  ] as const)('the %s links on %s reach a filter the list sends', (section, pathname, node) => {
    route.pathname = pathname;
    route.params = { locale: 'ar' };
    const { container } = render(withQueries(node));
    const queries = [...container.querySelectorAll('a[href*="/browse"]')]
      .map((link) => link.getAttribute('href')!)
      .filter((href) => href.startsWith(section === 'cars' ? '/cars/browse?' : `/browse/${section}?`))
      .map((href) => href.split('?')[1])
      .filter((query) => /type=/i.test(query) && !query.startsWith('busType') && !query.startsWith('equipmentType'));

    for (const query of queries) {
      expect(serverContract.dealTypeBySection[section], query).toContain(serverParams(section, query).dealType);
    }
    expect(queries.length).toBeGreaterThan(0);
  });
});

// ── Cards and pages ──────────────────────────────────────────────────────────

function cards(build: (transform: ReturnType<typeof useItemTransformers>) => UnifiedListingItem[]) {
  return renderHook(() => build(useItemTransformers())).result.current;
}

describe('ad cards', () => {
  it('reads a car rental as a rental', () => {
    const [item] = cards((t) => [t.transformCar(car({ dealType: 'RENTAL', dailyPrice: '20' }))]);
    render(<UnifiedCard item={item} />);

    expect(item).toMatchObject({ price: 20, href: '/rental/car/car1' });
    expect(screen.getByText('للإيجار')).toBeInTheDocument();
  });

  it('sends each bus to its page with its deal', () => {
    const items = cards((t) => [
      t.transformBus(bus({})),
      t.transformBus(bus({ id: 'bus2', hasContract: true })),
      t.transformBus(bus({ id: 'bus3', dealType: 'RENTAL', dailyPrice: '40', price: undefined })),
    ]);

    expect(items.map((item) => [item.primaryBadge?.label, item.href])).toEqual([
      ['للبيع', '/sale/bus/bus1'],
      ['بيع مع عقد', '/sale/bus/bus2'],
      ['للإيجار', '/rental/bus/bus3'],
    ]);
    expect(items[2].price).toBe(40);
  });

  it('shows equipment rentals and wanted ads as such', () => {
    const items = cards((t) => [
      t.transformEquipment(equipment({ dealType: 'RENTAL', dailyPrice: '90' })),
      t.transformEquipment(equipment({ dealType: 'WANTED' })),
    ]);

    expect(items.map((item) => item.primaryBadge?.label)).toEqual(['للإيجار', 'مطلوب']);
    expect(items[0]).toMatchObject({ price: 90, href: '/rental/equipment/eq1' });
  });

  it('marks a wanted part so it does not read as one for sale', () => {
    const [item] = cards((t) => [t.transformPart(part({ dealType: 'WANTED' }))]);
    render(<UnifiedCard item={item} />);

    expect(screen.getByText('مطلوب')).toBeInTheDocument();
  });

  it('groups the buses page by deal', () => {
    render(withQueries(<BusesLandingClient buses={[bus({ hasContract: true })]} totalBuses={1} />));

    expect(screen.getByRole('heading', { name: 'بيع مع عقد تشغيل' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'حافلات للبيع' })).not.toBeInTheDocument();
  });
});

describe('ad detail page', () => {
  const DETAIL_PATHS: Record<string, string> = { car: 'listings', bus: 'buses', part: 'parts' };

  function open(type: string, ad: unknown) {
    route.params = { type, id: 'x' };
    answer = (url) => ({ body: url.pathname === `/api/v1/${DETAIL_PATHS[type]}/x` ? ad : page([]) });
    render(withQueries(<SaleDetailClient />));
  }

  it('moves a rental to the rental page', async () => {
    open('car', car({ id: 'car1', dealType: 'RENTAL', dailyPrice: '20' }));

    await waitFor(() => expect(route.replace).toHaveBeenCalledWith('/rental/car/car1'));
  });

  it.each([
    ['bus', bus({ hasContract: true }), 'بيع مع عقد'],
    ['part', part({ dealType: 'WANTED' }), 'مطلوب'],
  ])('badges a %s ad with its deal', async (type, ad, badge) => {
    open(type, ad);

    expect(await screen.findAllByText(badge)).not.toHaveLength(0);
  });
});

describe('my ads', () => {
  it('shows the budget of a wanted equipment ad', async () => {
    // A bare array is what the page expects here; the API has always wrapped it in `items`,
    // an older bug that would otherwise keep the card from rendering at all.
    const wanted = equipment({ dealType: 'WANTED', price: undefined, budgetMax: '100' });
    answer = (url) => ({ body: url.pathname === '/api/v1/equipment/my' ? [wanted] : page([]) });
    render(withQueries(<MyListingsPage />));

    fireEvent.click(await screen.findByRole('button', { name: /معدات/ }));

    expect(await screen.findByText(/حتى 100/)).toBeInTheDocument();
  });

  it('shows the price of a wanted car ad, which has no budget fields', async () => {
    const wanted = car({ dealType: 'WANTED', price: '6500' });
    answer = (url) => ({ body: page(url.pathname === '/api/v1/listings/my' ? [wanted] : []) });
    render(withQueries(<MyListingsPage />));

    expect(await screen.findByText(/6,500/)).toBeInTheDocument();
  });
});

// ── Edit forms ───────────────────────────────────────────────────────────────

describe('edit forms', () => {
  function edit(path: string, ad: unknown, form: React.ReactElement) {
    answer = (url) => ({ body: url.pathname === path ? ad : [] });
    render(withQueries(form));
  }

  // Edit mode skips the ad type step: what the ad was posted as shows in the price step's fields.
  async function openPriceStep() {
    fireEvent.click(await screen.findByRole('button', { name: /التالي/ }));
    return [...document.querySelectorAll('input[name$="rice"], input[name="contractClient"]')]
      .map((input) => input.getAttribute('name'));
  }

  it('opens a car rental as a rental', async () => {
    edit('/api/v1/listings/car1', car({ dealType: 'RENTAL' }), <CarFormShell mode="edit" id="car1" />);

    expect(await screen.findByText(ar.pages.lfCatRental)).toBeInTheDocument();
  });

  it.each([
    ['sale', { dealType: 'SALE', hasContract: false }, ['price']],
    ['sale with contract', { dealType: 'SALE', hasContract: true }, ['price', 'contractClient']],
    ['rental', { dealType: 'RENTAL', hasContract: false }, ['dailyPrice', 'monthlyPrice']],
  ] as const)('asks for the prices of a bus %s', async (_name, deal, fields) => {
    edit('/api/v1/buses/bus1', bus(deal), <BusFormShell mode="edit" id="bus1" />);

    expect(await openPriceStep()).toEqual(fields);
  });

  it.each([
    ['SALE', ['price']],
    ['RENTAL', ['dailyPrice', 'monthlyPrice']],
  ] as const)('asks for the prices of equipment with a %s deal', async (dealType, fields) => {
    edit('/api/v1/equipment/eq1', equipment({ dealType }), <EquipmentFormShell mode="edit" id="eq1" />);

    expect(await openPriceStep()).toEqual(fields);
  });
});
