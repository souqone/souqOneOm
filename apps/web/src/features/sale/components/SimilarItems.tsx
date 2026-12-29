/**
 * Similar items section with slider arrows (desktop) and swipe (mobile).
 * Shows the ads the server ranks as similar to this one.
 */

'use client';

import { memo, useRef, useState, useCallback } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useSimilarListings } from '@/lib/api/similar';
import { useTranslations } from 'next-intl';
import type { SaleEntityType } from '../types/unified.types';
import { UnifiedCard } from '@/features/listings/components/UnifiedCard';
import { useItemTransformers } from '@/features/listings/hooks/useItemTransformers';
import type { ListingCategory } from '@/features/listings/types/category.types';

interface SimilarItemsProps {
  type: SaleEntityType;
  currentId: string;
}

const ENTITY_TO_CATEGORY: Record<SaleEntityType, ListingCategory> = {
  car: 'cars', bus: 'buses', equipment: 'equipment', part: 'parts', service: 'services',
};

export const SimilarItems = memo(function SimilarItems({ type, currentId }: SimilarItemsProps) {
  const { data: items = [], isLoading } = useSimilarListings(type, currentId);
  const ts = useTranslations('sale');
  const { transformByCategory } = useItemTransformers();
  const category = ENTITY_TO_CATEGORY[type];

  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sl = Math.abs(el.scrollLeft);
    setCanScrollLeft(sl > 4);
    setCanScrollRight(sl + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const scroll = useCallback((dir: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const amount = el.clientWidth * 0.75;
    el.scrollBy({ left: dir === 'left' ? -amount : amount, behavior: 'smooth' });
  }, []);

  // A row made only of related ads is not offered as similar ones.
  const title = items.length > 0 && items.every((item) => item.similarity === 'related')
    ? ts('otherInSectionTitle')
    : ts('similarTitle');

  if (isLoading) {
    return (
      <div className="mt-10 pt-6 border-t border-outline-variant/30">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold text-on-surface">{title}</h2>
        </div>
        <div className="flex gap-3 overflow-hidden -mx-4 px-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="w-[calc(50%-6px)] md:w-[calc(33.333%-8px)] lg:w-[calc(25%-9px)] flex-shrink-0 h-48 bg-surface-container rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (items.length === 0) return null;

  return (
    <div className="mt-10 pt-6 border-t border-outline-variant/30">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-bold text-on-surface">{title}</h2>
        <div className="flex items-center gap-2">
          {/* Arrows — desktop only */}
          <div className="hidden sm:flex items-center gap-1.5">
            <button
              onClick={() => scroll('left')}
              disabled={!canScrollLeft}
              className="w-8 h-8 rounded-full border border-outline-variant/30 flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-primary disabled:opacity-30 disabled:cursor-default transition-colors cursor-pointer"
              aria-label="Previous"
            >
              <ChevronRight size={18} />
            </button>
            <button
              onClick={() => scroll('right')}
              disabled={!canScrollRight}
              className="w-8 h-8 rounded-full border border-outline-variant/30 flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-primary disabled:opacity-30 disabled:cursor-default transition-colors cursor-pointer"
              aria-label="Next"
            >
              <ChevronLeft size={18} />
            </button>
          </div>
          <a
            href={`/browse/${ENTITY_TO_CATEGORY[type]}`}
            className="text-[12px] font-medium text-primary hover:underline underline-offset-2"
          >
            {ts('viewAll')}
          </a>
        </div>
      </div>

      {/* Slider row: 2 mobile / 3 tablet / 4 desktop */}
      <div
        ref={scrollRef}
        onScroll={checkScroll}
        className="flex gap-3 overflow-x-auto scroll-smooth snap-x snap-mandatory scrollbar-hide -mx-4 px-4 pb-2"
      >
        {items.map((item) => (
          <div key={item.id} className="w-[calc(50%-6px)] md:w-[calc(33.333%-8px)] lg:w-[calc(25%-9px)] flex-shrink-0 snap-start">
            <UnifiedCard item={transformByCategory(category, item)} className="h-full" />
          </div>
        ))}
      </div>
    </div>
  );
});
