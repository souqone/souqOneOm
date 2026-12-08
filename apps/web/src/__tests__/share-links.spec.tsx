import { describe, it, expect, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GET as getAasa } from '../app/.well-known/apple-app-site-association/route';
import ShareFallbackPage, { generateMetadata } from '../app/[locale]/s/[type]/[id]/page';

describe('D-501: AASA route and share fallback page', () => {
  const originalEnv = process.env.NEXT_PUBLIC_IOS_APP_LIVE;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.NEXT_PUBLIC_IOS_APP_LIVE;
    } else {
      process.env.NEXT_PUBLIC_IOS_APP_LIVE = originalEnv;
    }
  });

  it('serves AASA JSON with HTTP 200, application/json content-type, exact appID, and /s/* component', async () => {
    const res = await getAasa();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');

    const body = await res.json();
    expect(body).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['6TRKJ78MQH.com.souqone.app'],
            components: [
              {
                '/': '/s/*',
                comment: 'Shared listing and profile links',
              },
            ],
          },
        ],
      },
    });
  });

  it('sets noindex and generic logo Open Graph metadata in ar and en without listing details', async () => {
    for (const locale of ['ar', 'en'] as const) {
      const meta = await generateMetadata({
        params: Promise.resolve({ locale, type: 'car', id: 'car-999' }),
      });
      expect(meta.robots).toEqual({ index: false, follow: false });
      expect(JSON.stringify(meta)).not.toContain('car-999');
      expect(meta.openGraph?.images).toBeTruthy();
      expect(JSON.stringify(meta.openGraph?.images)).toContain('/logo.png');
    }
  });

  it('renders Coming soon (and no App Store link) when NEXT_PUBLIC_IOS_APP_LIVE is not true', async () => {
    delete process.env.NEXT_PUBLIC_IOS_APP_LIVE;
    const element = await ShareFallbackPage({
      params: Promise.resolve({ locale: 'ar', type: 'car', id: 'car-1' }),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain('سوق ون');
    expect(html).toContain('Souqone');
    expect(html).toContain('قريباً على App Store');
    expect(html).toContain('Coming soon on the App Store');
    expect(html).not.toContain('https://apps.apple.com/app/id6841647801');
  });

  it('links to App Store when NEXT_PUBLIC_IOS_APP_LIVE is exactly "true"', async () => {
    process.env.NEXT_PUBLIC_IOS_APP_LIVE = 'true';
    const element = await ShareFallbackPage({
      params: Promise.resolve({ locale: 'en', type: 'seller', id: 'u-1' }),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain('https://apps.apple.com/app/id6841647801');
    expect(html).not.toContain('قريباً على App Store');
  });

  it('handles unknown share types safely and never reflects hostile id payloads in HTML', async () => {
    delete process.env.NEXT_PUBLIC_IOS_APP_LIVE;
    const hostileId = '<script>alert(1)</script>"><img src=x onerror=alert(1)>';
    const element = await ShareFallbackPage({
      params: Promise.resolve({ locale: 'ar', type: 'unknown-type', id: hostileId }),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain('data-known-share-type="false"');
    expect(html).toContain('سوق ون');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('alert(1)');
  });
});
