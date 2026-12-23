/**
 * Image URLs for E2E and chain tests. The API stores only our own uploads
 * (isTrustedImageUrl), so tests point at the test cloud that createTestApp
 * configures, never at another site.
 */
export const TEST_CLOUDINARY_CLOUD_NAME = 'souqone-e2e';

export function testImageUrl(name = 'image'): string {
  return `https://res.cloudinary.com/${TEST_CLOUDINARY_CLOUD_NAME}/image/upload/v1/e2e/${name}.jpg`;
}
