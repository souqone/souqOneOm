/**
 * The brand grid's numbers and what a list shows when its request fails: one request per brand
 * went over the API's rate limit, and the refused list read as a list with no ads.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ar from '@/messages/ar.json';
import { CarsShell } from '@/app/[locale]/cars/cars-shell';
import { ListingsPageShell } from '@/features/listings/components/ListingsPageShell';

vi.mock('next/navigation', () => ({
  useParams: () => ({ locale: 'ar' }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/ar/cars/browse',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    React.createElement('a', { href, className }, children),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/cars/browse',
}));
// Site chrome, not under test.
vi.mock('@/components/layout/navbar', () => ({ Navbar: () => null }));

const car = {
  id: 'car1', slug: 'camry', title: 'كامري', description: 'وصف', make: 'Toyota', model: 'Camry',
  year: 2022, price: '6500', currency: 'OMR', images: [], createdAt: '2026-12-01T00:00:00.000Z',
};
const page = <T,>(items: T[]) => ({ items, meta: { total: items.length, page: 1, limit: 20, totalPages: 1 } });
const LIMITED = { status: 429, body: { code: 'RATE_LIMITED' } };

let calls: URL[] = [];
let answer: (url: URL) => { status?: number; body: unknown };

beforeEach(() => {
  calls = [];
  answer = () => ({ body: page([]) });
  localStorage.clear();
  for (const observer of ['IntersectionObserver', 'ResizeObserver']) {
    vi.stubGlobal(observer, class { observe() {} unobserve() {} disconnect() {} });
  }
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    // The car filters' maker picker reads this one as a bare array.
    const { status = 200, body } = url.pathname === '/api/v1/cars/brands' ? { body: [] } : answer(url);
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function open(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const requested = (path: string) => calls.filter((url) => url.pathname === `/api/v1${path}`);
const brandCard = (name: string) => screen.getByRole('img', { name }).closest('button')!;

describe('brand grid numbers', () => {
  const COUNTS = { items: [{ make: 'Toyota', count: 2 }, { make: 'toyota', count: 1 }, { make: 'Nissan', count: 7 }] };

  beforeEach(() => {
    answer = (url) => ({ body: url.pathname === '/api/v1/listings/brand-counts' ? COUNTS : page([]) });
  });

  it.each([
    ['the car list', <ListingsPageShell key="list" category="cars" />],
    ['the cars page', <CarsShell key="home" saleCars={[]} rentalCars={[]} services={[]} parts={[]} />],
  ])('come to %s in one request, whatever the spelling of a maker', async (_name, node) => {
    open(node);

    await waitFor(() => expect(brandCard('تويوتا')).toHaveTextContent('3'));
    expect(brandCard('نيسان')).toHaveTextContent('7');
    expect(requested('/listings/brand-counts')).toHaveLength(1);
    expect(requested('/listings').filter((url) => url.searchParams.has('make'))).toEqual([]);
  });

  it('are not asked for by a list with no brand grid', async () => {
    open(<ListingsPageShell category="parts" />);

    expect(await screen.findByText(ar.listings.noListingsYet.replace('{category}', 'قطع غيار'))).toBeInTheDocument();
    expect(requested('/listings/brand-counts')).toEqual([]);
  });
});

describe('a list whose request failed', () => {
  it.each(['cars', 'buses', 'equipment', 'parts', 'services', 'operators'] as const)(
    'says so on the %s list instead of saying there are no ads',
    async (category) => {
      answer = () => LIMITED;
      open(<ListingsPageShell category={category} />);

      expect(await screen.findByRole('alert')).toHaveTextContent(ar.listings.loadError);
      expect(screen.queryByText(ar.listings.beFirst)).not.toBeInTheDocument();
      expect(screen.queryByText(new RegExp(`^0 ${ar.listings.advertisement}`))).not.toBeInTheDocument();
    },
  );

  it('loads the ads when asked to try again', async () => {
    let refused = true;
    answer = (url) => {
      if (url.pathname !== '/api/v1/listings') return { body: { items: [] } };
      return refused ? LIMITED : { body: page([car]) };
    };
    open(<ListingsPageShell category="cars" />);
    const retry = await screen.findByRole('button', { name: ar.listings.retry });
    refused = false;

    fireEvent.click(retry);

    expect(await screen.findByText('Toyota Camry 2022')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
