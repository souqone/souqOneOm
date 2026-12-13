/**
 * Centre point of each wilaya, for GET /locations/nearest-wilaya (home feed
 * contract section 9, D15). Matched to the database by governorate nameEn and
 * wilaya nameEn, the names in prisma/seed-locations.ts.
 *
 * Each point is the wilaya's main town or the wilaya centre, as its source
 * gives it. "Shalim and the Hallaniyat Islands" and
 * "Wadi Bani Khalid" have no reliable source yet and stay null, so a GPS
 * point there resolves to the nearest wilaya that has one.
 *
 * The data migration 20261213160000_fill_wilaya_centroids writes the same
 * rows; wilaya-centroids.spec.ts keeps the two in step.
 */
export interface WilayaCentroid {
  governorateNameEn: string;
  wilayaNameEn: string;
  latitude: number;
  longitude: number;
  source: string;
}

export const WILAYA_CENTROIDS: readonly WilayaCentroid[] = [
  { governorateNameEn: 'Muscat', wilayaNameEn: 'Al Amerat', latitude: 23.52417, longitude: 58.49889, source: 'https://en.wikipedia.org/wiki/Al_Amarat' },
  { governorateNameEn: 'Muscat', wilayaNameEn: 'Al Seeb', latitude: 23.68028, longitude: 58.1825, source: 'https://en.wikipedia.org/wiki/Seeb' },
  { governorateNameEn: 'Muscat', wilayaNameEn: 'Bawshar', latitude: 23.533, longitude: 58.383, source: 'https://en.wikipedia.org/wiki/Bawshar' },
  { governorateNameEn: 'Muscat', wilayaNameEn: 'Muscat', latitude: 23.616, longitude: 58.5947, source: 'https://en.wikipedia.org/wiki/Al_Alam_Palace' },
  { governorateNameEn: 'Muscat', wilayaNameEn: 'Muttrah', latitude: 23.617, longitude: 58.567, source: 'https://en.wikipedia.org/wiki/Muttrah' },
  { governorateNameEn: 'Muscat', wilayaNameEn: 'Qurayyat', latitude: 23.32, longitude: 58.908, source: 'https://en.wikipedia.org/wiki/Qurayyat,_Oman' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Al Mazyunah', latitude: 17.84861, longitude: 52.62, source: 'https://en.wikipedia.org/wiki/Al-Mazyunah' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Dhalkut', latitude: 16.70583, longitude: 53.18417, source: 'https://en.wikipedia.org/wiki/Dhalkut' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Mirbat', latitude: 16.98861, longitude: 54.69222, source: 'https://en.wikipedia.org/wiki/Mirbat' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Muqshin', latitude: 19.29694, longitude: 54.775, source: 'https://en.wikipedia.org/wiki/Muqshin' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Rakhyut', latitude: 16.75, longitude: 53.417, source: 'https://en.wikipedia.org/wiki/Rakhyut' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Sadah', latitude: 17.053, longitude: 55.065, source: 'https://en.wikipedia.org/wiki/Saadha' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Salalah', latitude: 17.01972, longitude: 54.08972, source: 'https://en.wikipedia.org/wiki/Salalah' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Taqah', latitude: 17.03722, longitude: 54.40361, source: 'https://en.wikipedia.org/wiki/Taqah' },
  { governorateNameEn: 'Dhofar', wilayaNameEn: 'Thumrait', latitude: 17.66694, longitude: 54.03278, source: 'https://en.wikipedia.org/wiki/Thumrait' },
  { governorateNameEn: 'Musandam', wilayaNameEn: 'Bukha', latitude: 26.14306, longitude: 56.15306, source: 'https://en.wikipedia.org/wiki/Bukha' },
  { governorateNameEn: 'Musandam', wilayaNameEn: 'Dibba', latitude: 25.63643, longitude: 56.26597, source: 'https://www.geonames.org/288760' },
  { governorateNameEn: 'Musandam', wilayaNameEn: 'Khasab', latitude: 26.183, longitude: 56.25, source: 'https://en.wikipedia.org/wiki/Khasab' },
  { governorateNameEn: 'Musandam', wilayaNameEn: 'Madha', latitude: 25.28444, longitude: 56.33306, source: 'https://en.wikipedia.org/wiki/Madha' },
  { governorateNameEn: 'Al Buraimi', wilayaNameEn: 'Al Buraimi', latitude: 24.251, longitude: 55.793, source: 'https://ar.wikipedia.org/wiki/ولاية_البريمي' },
  { governorateNameEn: 'Al Buraimi', wilayaNameEn: 'Al Sunaynah', latitude: 23.6, longitude: 55.967, source: 'https://en.wikipedia.org/wiki/Sunaynah' },
  { governorateNameEn: 'Al Buraimi', wilayaNameEn: 'Mahdah', latitude: 24.405418, longitude: 55.963703, source: 'https://www.latlong.net/place/mahdah-oman-12895.html' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Adam', latitude: 22.38333, longitude: 57.53333, source: 'https://en.wikipedia.org/wiki/Adam,_Oman' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Al Hamra', latitude: 23.11667, longitude: 57.29306, source: 'https://en.wikipedia.org/wiki/Al_Hamra,_Oman' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Al Jabal Al Akhdar', latitude: 23.06667, longitude: 57.65, source: 'https://en.wikipedia.org/wiki/Saiq' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Bahla', latitude: 22.968, longitude: 57.298, source: 'https://en.wikipedia.org/wiki/Bahla' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Bidbid', latitude: 23.41306, longitude: 58.12417, source: 'https://en.wikipedia.org/wiki/Bidbid' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Izki', latitude: 22.93389, longitude: 57.775, source: 'https://en.wikipedia.org/wiki/Izki' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Manah', latitude: 22.791, longitude: 57.587, source: 'https://en.wikipedia.org/wiki/Manah,_Oman' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Nizwa', latitude: 22.933, longitude: 57.533, source: 'https://en.wikipedia.org/wiki/Nizwa' },
  { governorateNameEn: 'Ad Dakhiliyah', wilayaNameEn: 'Samail', latitude: 23.3, longitude: 57.983, source: 'https://en.wikipedia.org/wiki/Samail' },
  { governorateNameEn: 'Al Batinah North', wilayaNameEn: 'Al Khaburah', latitude: 23.97144, longitude: 57.09313, source: 'https://www.geodatos.net/en/coordinates/oman/khabura' },
  { governorateNameEn: 'Al Batinah North', wilayaNameEn: 'Al Suwayq', latitude: 23.84944, longitude: 57.43861, source: 'https://en.wikipedia.org/wiki/Suwayq' },
  { governorateNameEn: 'Al Batinah North', wilayaNameEn: 'Liwa', latitude: 24.51, longitude: 56.57, source: 'https://en.wikipedia.org/wiki/Liwa,_Oman' },
  { governorateNameEn: 'Al Batinah North', wilayaNameEn: 'Saham', latitude: 24.17222, longitude: 56.88861, source: 'https://en.wikipedia.org/wiki/Saham' },
  { governorateNameEn: 'Al Batinah North', wilayaNameEn: 'Shinas', latitude: 24.75, longitude: 56.467, source: 'https://en.wikipedia.org/wiki/Shinas' },
  { governorateNameEn: 'Al Batinah North', wilayaNameEn: 'Sohar', latitude: 24.342, longitude: 56.729889, source: 'https://en.wikipedia.org/wiki/Sohar' },
  { governorateNameEn: 'Al Batinah South', wilayaNameEn: 'Al Awabi', latitude: 23.30324, longitude: 57.52459, source: 'https://www.geodatos.net/en/coordinates/oman/bayt-al-awabi' },
  { governorateNameEn: 'Al Batinah South', wilayaNameEn: 'Al Musanaah', latitude: 23.77667, longitude: 57.64222, source: 'https://en.wikipedia.org/wiki/Al-Musannah' },
  { governorateNameEn: 'Al Batinah South', wilayaNameEn: 'Barka', latitude: 23.696417, longitude: 57.887778, source: 'https://en.wikipedia.org/wiki/Barka,_Oman' },
  { governorateNameEn: 'Al Batinah South', wilayaNameEn: 'Nakhal', latitude: 23.383, longitude: 57.817, source: 'https://en.wikipedia.org/wiki/Nakhal' },
  { governorateNameEn: 'Al Batinah South', wilayaNameEn: 'Rustaq', latitude: 23.39083, longitude: 57.42444, source: 'https://en.wikipedia.org/wiki/Rustaq' },
  { governorateNameEn: 'Al Batinah South', wilayaNameEn: 'Wadi Al Maawil', latitude: 23.44545, longitude: 57.8093, source: 'https://en.wikipedia.org/wiki/Wadi_Al_Maawil' },
  { governorateNameEn: 'Ash Sharqiyah South', wilayaNameEn: 'Al Kamil Wal Wafi', latitude: 22.2201, longitude: 59.2001, source: 'https://en.wikipedia.org/wiki/Al_Kamil_Wal_Wafi' },
  { governorateNameEn: 'Ash Sharqiyah South', wilayaNameEn: 'Jalan Bani Bu Ali', latitude: 22.01333, longitude: 59.20583, source: 'https://en.wikipedia.org/wiki/Jalan_Bani_Bu_Ali' },
  { governorateNameEn: 'Ash Sharqiyah South', wilayaNameEn: 'Jalan Bani Bu Hassan', latitude: 22.0893, longitude: 59.2927, source: 'https://terralocate.com/place/om-ja-alan-bani-bu-hasan' },
  { governorateNameEn: 'Ash Sharqiyah South', wilayaNameEn: 'Masirah', latitude: 20.47111, longitude: 58.81528, source: 'https://en.wikipedia.org/wiki/Masirah_Island' },
  { governorateNameEn: 'Ash Sharqiyah South', wilayaNameEn: 'Sur', latitude: 22.56667, longitude: 59.52889, source: 'https://en.wikipedia.org/wiki/Sur,_Oman' },
  { governorateNameEn: 'Ash Sharqiyah North', wilayaNameEn: 'Al Mudhaibi', latitude: 22.567, longitude: 58.117, source: 'https://en.wikipedia.org/wiki/Mudhaibi' },
  { governorateNameEn: 'Ash Sharqiyah North', wilayaNameEn: 'Al Qabil', latitude: 22.571, longitude: 58.69472, source: 'https://www.geodatos.net/en/coordinates/oman/qabil' },
  { governorateNameEn: 'Ash Sharqiyah North', wilayaNameEn: 'Bidiya', latitude: 22.45, longitude: 58.8, source: 'https://www.geodatos.net/en/coordinates/oman/badiya' },
  { governorateNameEn: 'Ash Sharqiyah North', wilayaNameEn: 'Dima W\'attayeen', latitude: 23.034, longitude: 58.509, source: 'https://en.wikipedia.org/wiki/Dema_Wa_Thaieen' },
  { governorateNameEn: 'Ash Sharqiyah North', wilayaNameEn: 'Ibra', latitude: 22.683, longitude: 58.55, source: 'https://en.wikipedia.org/wiki/Ibra' },
  { governorateNameEn: 'Ash Sharqiyah North', wilayaNameEn: 'Sinaw', latitude: 22.51556, longitude: 58.03306, source: 'https://en.wikipedia.org/wiki/Sinaw' },
  { governorateNameEn: 'Ad Dhahirah', wilayaNameEn: 'Dhank', latitude: 23.55, longitude: 56.25, source: 'https://en.wikipedia.org/wiki/Dhank' },
  { governorateNameEn: 'Ad Dhahirah', wilayaNameEn: 'Ibri', latitude: 23.23639, longitude: 56.50444, source: 'https://en.wikipedia.org/wiki/Ibri' },
  { governorateNameEn: 'Ad Dhahirah', wilayaNameEn: 'Yanqul', latitude: 23.58645, longitude: 56.53969, source: 'https://www.geodatos.net/en/coordinates/oman/yanqul' },
  { governorateNameEn: 'Al Wusta', wilayaNameEn: 'Al Jazir', latitude: 18.867674, longitude: 56.394903, source: 'https://www.findlatitudeandlongitude.com/l/Al+Jazir+Province%2C+Al+Wusta+Governorate%2C+Oman/11011437/' },
  { governorateNameEn: 'Al Wusta', wilayaNameEn: 'Duqm', latitude: 19.66167, longitude: 57.70472, source: 'https://en.wikipedia.org/wiki/Duqm' },
  { governorateNameEn: 'Al Wusta', wilayaNameEn: 'Haima', latitude: 19.95694, longitude: 56.27583, source: 'https://en.wikipedia.org/wiki/Haima,_Oman' },
  { governorateNameEn: 'Al Wusta', wilayaNameEn: 'Mahout', latitude: 20.76139, longitude: 58.28944, source: 'https://en.wikipedia.org/wiki/Mahout_(Oman)' },
];
