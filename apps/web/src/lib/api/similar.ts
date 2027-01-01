import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../auth';
import type { SaleEntityType } from '@/features/sale/types/unified.types';

const SECTION_PATHS: Record<SaleEntityType, string> = {
  car: 'listings',
  bus: 'buses',
  equipment: 'equipment',
  part: 'parts',
  service: 'services',
};

/** A row of the section's list, saying how close it is to the opened ad. */
export interface SimilarItem {
  id: string;
  similarity: 'close' | 'related';
}

export function useSimilarListings(type: SaleEntityType, id: string) {
  return useQuery<SimilarItem[]>({
    queryKey: ['similar', type, id],
    queryFn: () => apiRequest(`/${SECTION_PATHS[type]}/${id}/similar?limit=8`),
  });
}
