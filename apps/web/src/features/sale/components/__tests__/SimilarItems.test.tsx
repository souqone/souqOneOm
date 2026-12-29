import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { apiRequest } from '@/lib/auth'
import { SimilarItems } from '../SimilarItems'

vi.mock('@/lib/auth', () => ({ apiRequest: vi.fn() }))

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

/** A part as the similar route sends it: the list's row with its closeness. */
const part = (id: string, similarity: 'close' | 'related') => ({
  id,
  similarity,
  title: `part ${id}`,
  price: 20,
  compatibleMakes: [],
  images: [],
})

const show = () => render(<SimilarItems type="part" currentId="p1" />, { wrapper })

describe('SimilarItems', () => {
  beforeEach(() => vi.mocked(apiRequest).mockReset())

  it('reads the similar ads of the page’s own section and keeps their order', async () => {
    vi.mocked(apiRequest).mockResolvedValue([part('b', 'close'), part('a', 'related')])

    show()

    const titles = await screen.findAllByText(/^part /)
    expect(titles.map((title) => title.textContent)).toEqual(['part b', 'part a'])
    expect(apiRequest).toHaveBeenCalledWith('/parts/p1/similar?limit=8')
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('إعلانات مشابهة')
  })

  it('does not call a row of related ads similar', async () => {
    vi.mocked(apiRequest).mockResolvedValue([part('a', 'related')])

    show()

    expect(await screen.findByText('part a')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('إعلانات أخرى من القسم')
  })

  it('takes no room when there is nothing to offer', async () => {
    vi.mocked(apiRequest).mockResolvedValue([])

    const { container } = show()

    await vi.waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
