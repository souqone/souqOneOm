import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import SupportPage, { generateMetadata } from '../app/[locale]/support/page';
import { LEGAL_CONFIG } from '../lib/legal-config';

vi.mock('next-intl/server', () => ({
  setRequestLocale: vi.fn(),
}));

describe('Support Page (/support — D-469)', () => {
  it('renders support email mailto, locale-aware delete-account link, and 5 FAQ items in Arabic', async () => {
    const element = await SupportPage({ params: Promise.resolve({ locale: 'ar' }) });
    render(element);

    const emailLink = screen.getByRole('link', { name: 'مراسلة الدعم' });
    expect(emailLink.getAttribute('href')).toBe(`mailto:${LEGAL_CONFIG.supportEmail}`);

    const deleteLink = screen.getByRole('link', { name: 'الانتقال إلى صفحة حذف الحساب' });
    expect(deleteLink.getAttribute('href')).toBe('/ar/delete-account');

    expect(screen.getByText('كيف أحذف حسابي؟')).toBeTruthy();
    expect(screen.getByText('كيف أبلغ عن إعلان أو مستخدم؟')).toBeTruthy();
    expect(screen.getByText('كيف أعدّل أو أحذف إعلاني؟')).toBeTruthy();
    expect(screen.getByText('نسيت كلمة المرور، ماذا أفعل؟')).toBeTruthy();
    expect(screen.getByText('كيف أتواصل مع الدعم الفني؟')).toBeTruthy();
  });

  it('renders support email mailto, locale-aware delete-account link, and 5 FAQ items in English', async () => {
    const element = await SupportPage({ params: Promise.resolve({ locale: 'en' }) });
    render(element);

    const emailLink = screen.getByRole('link', { name: 'Email Support' });
    expect(emailLink.getAttribute('href')).toBe(`mailto:${LEGAL_CONFIG.supportEmail}`);

    const deleteLink = screen.getByRole('link', { name: 'Go to Account Deletion Page' });
    expect(deleteLink.getAttribute('href')).toBe('/en/delete-account');

    expect(screen.getByText('How do I delete my account?')).toBeTruthy();
    expect(screen.getByText('How do I report a listing or user?')).toBeTruthy();
    expect(screen.getByText('How do I edit or delete my listing?')).toBeTruthy();
    expect(screen.getByText('I forgot my password. What should I do?')).toBeTruthy();
    expect(screen.getByText('How do I contact support?')).toBeTruthy();
  });

  it('generates valid metadata for ar and en locales with brand spelling', async () => {
    const arMeta = await generateMetadata({ params: Promise.resolve({ locale: 'ar' }) });
    const arTitle =
      typeof arMeta.title === 'object' && arMeta.title && 'absolute' in arMeta.title
        ? arMeta.title.absolute
        : String(arMeta.title);
    expect(arTitle).toContain('سوق ون');
    expect(arMeta.alternates?.canonical).toBe(`${LEGAL_CONFIG.websiteUrl}/ar/support`);

    const enMeta = await generateMetadata({ params: Promise.resolve({ locale: 'en' }) });
    const enTitle =
      typeof enMeta.title === 'object' && enMeta.title && 'absolute' in enMeta.title
        ? enMeta.title.absolute
        : String(enMeta.title);
    expect(enTitle).toContain('Souqone');
    expect(enMeta.alternates?.canonical).toBe(`${LEGAL_CONFIG.websiteUrl}/en/support`);
  });
});
