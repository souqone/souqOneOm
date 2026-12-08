import type { Metadata } from 'next';

const IOS_APP_STORE_URL = 'https://apps.apple.com/app/id6841647801';
const OG_IMAGE_URL = 'https://souqoneom.com/logo.png';
const KNOWN_SHARE_TYPES = new Set([
  'car',
  'bus',
  'equipment',
  'operator',
  'part',
  'service',
  'seller',
]);

interface SharePageParams {
  params: Promise<{
    locale: string;
    type: string;
    id: string;
  }>;
}

export async function generateMetadata({ params }: SharePageParams): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === 'ar';
  const title = isArabic ? 'سوق ون — افتح الرابط في التطبيق' : 'Souqone — Open Link in App';
  const description = isArabic
    ? 'يُفتح هذا الرابط مباشرة داخل تطبيق سوق ون.'
    : 'This link opens directly inside the Souqone app.';

  return {
    title,
    description,
    robots: {
      index: false,
      follow: false,
    },
    openGraph: {
      type: 'website',
      title,
      description,
      images: [
        {
          url: OG_IMAGE_URL,
          alt: 'سوق ون — Souqone',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [OG_IMAGE_URL],
    },
  };
}

export default async function ShareFallbackPage({ params }: SharePageParams) {
  const { type } = await params;
  const isKnownType = KNOWN_SHARE_TYPES.has(type);
  const isIosAppLive = process.env.NEXT_PUBLIC_IOS_APP_LIVE === 'true';

  return (
    <main
      dir="rtl"
      data-known-share-type={isKnownType ? 'true' : 'false'}
      className="min-h-screen bg-background text-foreground flex items-center justify-center px-4 py-12"
    >
      <section className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm space-y-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <img
            src="/logo.png"
            alt="سوق ون — Souqone"
            width={64}
            height={64}
            className="h-16 w-16 rounded-2xl object-contain"
          />
          <h1 className="text-2xl font-extrabold tracking-tight">سوق ون</h1>
          <p className="text-sm font-medium text-muted-foreground" dir="ltr">
            Souqone
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-base leading-relaxed font-medium">
            يُفتح هذا الرابط مباشرة داخل تطبيق سوق ون.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground" dir="ltr">
            This link opens directly inside the Souqone app.
          </p>
        </div>

        <div className="space-y-3 pt-2">
          {isIosAppLive ? (
            <a
              href={IOS_APP_STORE_URL}
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90"
            >
              تحميل التطبيق من App Store — Download on the App Store
            </a>
          ) : (
            <div
              role="status"
              className="inline-flex w-full flex-col items-center justify-center rounded-xl border border-border bg-muted px-5 py-3 text-sm font-bold text-foreground"
            >
              <span>قريباً على App Store</span>
              <span dir="ltr" className="text-xs font-medium text-muted-foreground">
                Coming soon on the App Store
              </span>
            </div>
          )}

          <div className="rounded-xl bg-muted/50 px-4 py-3 text-xs leading-relaxed text-muted-foreground space-y-1">
            <p>التطبيق متوفر حالياً على iPhone أولاً وقريباً على أندرويد.</p>
            <p dir="ltr">
              The app is available on iPhone first, with Android coming soon.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
