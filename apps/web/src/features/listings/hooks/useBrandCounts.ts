'use client'

import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/auth'

interface BrandCountsResponse {
  items: { make: string; count: number }[]
}

/**
 * Ads per brand for the brand grid. One request however many brands the grid shows: one per
 * brand went over the API's rate limit and left the list next to it empty.
 */
export function useBrandCounts(brands: string[]): Record<string, number> {
  const { data } = useQuery({
    queryKey: ['brand-counts'],
    queryFn: () => apiRequest<BrandCountsResponse>('/listings/brand-counts'),
    enabled: brands.length > 0,
    staleTime: 1000 * 60 * 10,
    gcTime:    1000 * 60 * 30,
  })

  // The list's `make` filter ignores case, so two spellings of a maker are one brand here.
  const totals = new Map<string, number>()
  for (const { make, count } of data?.items ?? []) {
    const key = make.toLowerCase()
    totals.set(key, (totals.get(key) ?? 0) + count)
  }

  const counts: Record<string, number> = {}
  for (const brand of brands) {
    const total = totals.get(brand.toLowerCase())
    if (total !== undefined) counts[brand] = total
  }
  return counts
}
