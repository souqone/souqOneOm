import { distanceKm, roundPoint } from '../geo-point';

const MUTTRAH = { latitude: 23.617, longitude: 58.567 };
const SEEB = { latitude: 23.68028, longitude: 58.1825 };

describe('distanceKm', () => {
  it('is about 40 km from Muttrah to Al Seeb, and the same back', () => {
    expect(distanceKm(MUTTRAH, SEEB)).toBeCloseTo(39.8, 0);
    expect(distanceKm(SEEB, MUTTRAH)).toBeCloseTo(distanceKm(MUTTRAH, SEEB));
  });

  it('is nothing between a point and itself', () => {
    expect(distanceKm(SEEB, SEEB)).toBe(0);
  });
});

it('a point is rounded to 2 decimals', () => {
  expect(roundPoint(23.584999, 58.385001)).toEqual({ latitude: 23.58, longitude: 58.39 });
});
