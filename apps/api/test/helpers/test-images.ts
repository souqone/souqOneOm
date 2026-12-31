/**
 * Image URLs for E2E and chain tests. The API stores only our own uploads
 * (isTrustedImageUrl), so tests point at the test cloud that createTestApp
 * configures, never at another site.
 */
export const TEST_CLOUDINARY_CLOUD_NAME = 'souqone-e2e';

export function testImageUrl(name = 'image'): string {
  return `https://res.cloudinary.com/${TEST_CLOUDINARY_CLOUD_NAME}/image/upload/v1/e2e/${name}.jpg`;
}

let uploads = 0;

/**
 * A URL no other ad points at, as every real upload gives: the API refuses a file another
 * account already uses, so ads of different users must not share a fixture URL.
 */
export function freshImageUrl(name = 'image'): string {
  uploads += 1;
  return testImageUrl(`${name}-${Date.now()}-${uploads}`);
}

/**
 * As `freshImageUrl`, in the folder real uploads go to: the server deletes files there only, so a
 * test that expects a file to be deleted needs one of these.
 */
export function freshUploadUrl(name = 'image'): string {
  uploads += 1;
  return `https://res.cloudinary.com/${TEST_CLOUDINARY_CLOUD_NAME}/image/upload/v1/carone/listings/${name}-${Date.now()}-${uploads}.jpg`;
}
