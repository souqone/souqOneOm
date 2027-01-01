'use client'

import { useMemo } from 'react'
import { useListings } from '@/lib/api/listings'
import { useBusListings } from '@/lib/api/buses'
import { useEquipmentListings, useOperatorListings } from '@/lib/api/equipment'
import { useParts } from '@/lib/api/parts'
import { useCarServices } from '@/lib/api/services'

import type { ListingCategory } from '../types/category.types'
import type { UnifiedListingItem } from '../types/unified-item.types'
import type { ActiveFilters } from '../types/filters.types'
import { FILTERS_CONFIG } from '../config/filters.config'
import { buildQueryParams } from '../utils/filter-helpers'
import { useItemTransformers } from './useItemTransformers'

// ─── Return type ─────────────────────────────────────────────────────────────

interface UseUnifiedListingsReturn {
  items: UnifiedListingItem[]
  total: number
  isLoading: boolean
  isFetching: boolean
  error: Error | null
  refetch: () => void
  page: number
  totalPages: number
}

// ─── Param builders ───────────────────────────────────────────────────────────

function toParams(filters: ActiveFilters, category: ListingCategory, page: number): Record<string, string> {
  return { ...buildQueryParams(filters, FILTERS_CONFIG[category] ?? []), page: String(page) }
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useUnifiedListings(
  category: ListingCategory,
  filters: ActiveFilters,
  page = 1,
): UseUnifiedListingsReturn {
  const { transformByCategory } = useItemTransformers()
  const p = toParams(filters, category, page)

  const carsQuery      = useListings(p,    category === 'cars')
  const busesQuery     = useBusListings(p, category === 'buses')
  const equipmentQuery = useEquipmentListings(p, category === 'equipment' || category === 'equipment-requests')
  const operatorsQuery = useOperatorListings(p, category === 'operators')
  const partsQuery     = useParts(p,       category === 'parts')
  const servicesQuery  = useCarServices(p, category === 'services')
  const active = {
    cars:                 carsQuery,
    buses:                busesQuery,
    equipment:            equipmentQuery,
    'equipment-requests': equipmentQuery,
    operators:            operatorsQuery,
    parts:                partsQuery,
    services:             servicesQuery,
  }[category]
  const raw = active.data

  const items = useMemo<UnifiedListingItem[]>(() => {
    const list = (raw as any)?.items ?? []
    return list.map((item: unknown) => transformByCategory(category, item))
  }, [raw, category, transformByCategory])

  return {
    items,
    total:      (raw as any)?.meta?.total      ?? 0,
    totalPages: (raw as any)?.meta?.totalPages ?? 0,
    isLoading:  active.isLoading,
    isFetching: active.isFetching,
    error:      active.error,
    refetch:    active.refetch,
    page,
  }
}
