import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { LegalHeader } from '@/components/legal/LegalHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { LEGAL_CONFIG } from '@/lib/legal-config';

interface SupportFaqItem {
  id: string;
  question: string;
  answer: string;
}

interface SupportMessages {
  title: string;
  subtitle: string;
  intro: string;
  emailCardTitle: string;
  emailCardDescription: string;
  emailCta: string;
  deleteCardTitle: string;
  deleteCardDescription: string;
  deleteCta: string;
  faqTitle: string;
  faqItems: SupportFaqItem[];
}

export function generateStaticParams() {
  return [{ locale: 'ar' }, { locale: 'en' }];
}

interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === 'ar';

  const title = isArabic
    ? `الدعم والمساعدة — ${LEGAL_CONFIG.brandName.ar}`
    : `Support & Help — ${LEGAL_CONFIG.brandName.en}`;

  const description = isArabic
    ? 'صفحة الدعم والمساعدة الرسمية لمنصة سوق ون للتواصل عبر البريد الإلكتروني، حذف الحساب، والأسئلة الشائعة.'
    : 'Official support and help page for Souqone with email contact, account deletion link, and frequently asked questions.';

  const canonical = `${LEGAL_CONFIG.websiteUrl}/${locale}/support`;

  return {
    title: {
      absolute: title,
    },
    description,
    alternates: {
      canonical,
      languages: {
        ar: `${LEGAL_CONFIG.websiteUrl}/ar/support`,
        en: `${LEGAL_CONFIG.websiteUrl}/en/support`,
        'x-default': `${LEGAL_CONFIG.websiteUrl}/ar/support`,
      },
    },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: LEGAL_CONFIG.brandName[locale as 'ar' | 'en'] || LEGAL_CONFIG.brandName.ar,
      locale: isArabic ? 'ar_OM' : 'en_OM',
      type: 'website',
    },
  };
}

export default async function SupportPage({ params }: PageProps) {
  const { locale: rawLocale } = await params;
  const locale = (rawLocale === 'en' ? 'en' : 'ar') as 'ar' | 'en';

  if (rawLocale !== 'ar' && rawLocale !== 'en') {
    notFound();
  }

  setRequestLocale(locale);

  const messages = (await import(`@/messages/${locale}.json`)).default as {
    supportPage?: SupportMessages;
  };
  const supportData = messages.supportPage;

  if (!supportData) {
    notFound();
  }

  const isArabic = locale === 'ar';

  return (
    <div
      data-support-page="true"
      dir={isArabic ? 'rtl' : 'ltr'}
      lang={locale}
      className="min-h-screen flex flex-col bg-surface text-on-surface antialiased transition-colors"
    >
      <LegalHeader locale={locale} />

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <header className="mb-8 sm:mb-10 border-b border-outline-variant/15 pb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold mb-3">
            <span className="material-symbols-outlined text-[16px]">support_agent</span>
            <span>{LEGAL_CONFIG.brandName[locale]}</span>
          </div>

          <h1 className="text-[24px] sm:text-[30px] font-black text-on-surface tracking-tight mb-3">
            {supportData.title}
          </h1>

          <p className="text-[15px] text-on-surface-variant max-w-2xl leading-[1.7] mb-3">
            {supportData.subtitle}
          </p>

          <p className="text-[14px] text-on-surface-variant max-w-2xl leading-[1.7]">
            {supportData.intro}
          </p>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
          <section className="p-6 rounded-2xl bg-surface-container-lowest dark:bg-surface-container-low border border-outline-variant/15 shadow-sm flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-[17px] font-bold text-on-surface mb-2">
                {supportData.emailCardTitle}
              </h2>
              <p className="text-[14px] text-on-surface-variant leading-[1.7] mb-3">
                {supportData.emailCardDescription}
              </p>
              <p className="text-[14px] font-semibold text-on-surface" dir="ltr">
                {LEGAL_CONFIG.supportEmail}
              </p>
            </div>
            <div>
              <a
                href={`mailto:${LEGAL_CONFIG.supportEmail}`}
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-primary text-on-primary text-sm font-bold transition-opacity hover:opacity-90"
              >
                {supportData.emailCta}
              </a>
            </div>
          </section>

          <section className="p-6 rounded-2xl bg-surface-container-lowest dark:bg-surface-container-low border border-outline-variant/15 shadow-sm flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-[17px] font-bold text-on-surface mb-2">
                {supportData.deleteCardTitle}
              </h2>
              <p className="text-[14px] text-on-surface-variant leading-[1.7]">
                {supportData.deleteCardDescription}
              </p>
            </div>
            <div>
              <Link
                href={`/${locale}/delete-account`}
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl border border-outline-variant/40 text-on-surface text-sm font-bold transition-colors hover:bg-surface-container"
              >
                {supportData.deleteCta}
              </Link>
            </div>
          </section>
        </div>

        <section aria-labelledby="support-faq-heading" className="space-y-4">
          <h2 id="support-faq-heading" className="text-[20px] font-black text-on-surface">
            {supportData.faqTitle}
          </h2>

          <div className="space-y-4">
            {supportData.faqItems.map((item) => (
              <article
                key={item.id}
                className="p-5 sm:p-6 rounded-2xl bg-surface-container-lowest dark:bg-surface-container-low border border-outline-variant/15 shadow-sm"
              >
                <h3 className="text-[16px] font-bold text-on-surface mb-2">
                  {item.question}
                </h3>
                <p className="text-[14px] text-on-surface-variant leading-[1.7]">
                  {item.answer}
                </p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <LegalFooter locale={locale} />
    </div>
  );
}
