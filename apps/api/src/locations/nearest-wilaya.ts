/**
 * Pure helpers for GET /locations/nearest-wilaya (home feed contract
 * section 9, D15). No I/O, so they are tested directly.
 */

/** Contract section 9: further than this from every wilaya centre is outside the service area. */
export const NEAREST_WILAYA_MAX_KM = 80;

/**
 * A loose box around Oman, Musandam and Dhofar included. A point outside it
 * is outside the service area even when a wilaya centre is within 80 km
 * (for example out at sea or across the Yemen border). Points just across
 * the UAE border near Al Buraimi or Musandam fall inside the box and resolve
 * to the nearest Omani wilaya; the contract accepts that.
 */
export const OMAN_BOUNDS = { minLat: 16.6, maxLat: 26.5, minLng: 51.9, maxLng: 59.9 } as const;

const EARTH_RADIUS_KM = 6371;

export interface WilayaCentre {
  id: number;
  nameAr: string;
  governorateId: number;
  governorateNameAr: string;
  latitude: number | null;
  longitude: number | null;
}

export interface NearestWilayaResult {
  governorateId: number;
  governorateName: string;
  wilayaId: number;
  wilayaName: string;
  distanceKm: number;
}

/** Contract: the server rounds the point to 2 decimals (about 1 km) whatever it receives. */
export function roundPoint(lat: number, lng: number): { latitude: number; longitude: number } {
  return { latitude: Math.round(lat * 100) / 100, longitude: Math.round(lng * 100) / 100 };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function insideOmanBounds(lat: number, lng: number): boolean {
  return (
    lat >= OMAN_BOUNDS.minLat && lat <= OMAN_BOUNDS.maxLat && lng >= OMAN_BOUNDS.minLng && lng <= OMAN_BOUNDS.maxLng
  );
}

/**
 * Nearest wilaya centre to the point, rounded first as the contract says.
 * Wilayas without a centre are skipped. Returns null when the point is
 * outside Oman's box or more than NEAREST_WILAYA_MAX_KM from every centre.
 */
export function findNearestWilaya(
  wilayas: readonly WilayaCentre[],
  lat: number,
  lng: number,
): NearestWilayaResult | null {
  const p = roundPoint(lat, lng);
  if (!insideOmanBounds(p.latitude, p.longitude)) return null;
  let best: WilayaCentre | null = null;
  let bestKm = Infinity;
  for (const w of wilayas) {
    if (w.latitude === null || w.longitude === null) continue;
    const km = haversineKm(p.latitude, p.longitude, w.latitude, w.longitude);
    if (km < bestKm) {
      best = w;
      bestKm = km;
    }
  }
  if (!best || bestKm > NEAREST_WILAYA_MAX_KM) return null;
  return {
    governorateId: best.governorateId,
    governorateName: best.governorateNameAr,
    wilayaId: best.id,
    wilayaName: best.nameAr,
    distanceKm: Math.round(bestKm * 10) / 10,
  };
}
