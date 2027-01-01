/** How the car catalog turns a name into its slug and trim code; the importer and the live fix share it. */

export function makeSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export const trimCodeOf = (name: string): string => name.toLowerCase().replace(/\s+/g, '_');
