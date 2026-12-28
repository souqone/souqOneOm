'use client'

import { useTranslations } from 'next-intl'
import { RotateCw, TriangleAlert } from 'lucide-react'

/** Shown in place of a list whose request failed. */
export function ListingsLoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('listings')

  return (
    <div role="alert" className="flex flex-col items-center justify-center py-16 text-center border border-outline-variant/30 rounded-xl bg-background mt-4">
      <div className="w-16 h-16 rounded-full bg-surface-container flex items-center justify-center mb-4">
        <TriangleAlert size={30} className="text-on-surface-variant/40" />
      </div>
      <h3 className="text-[15px] font-medium text-on-surface mb-4">{t('loadError')}</h3>
      <button
        onClick={onRetry}
        className="flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-primary text-on-primary text-[13px] font-medium hover:bg-primary/90 shadow-sm"
      >
        <RotateCw size={15} />
        {t('retry')}
      </button>
    </div>
  )
}
