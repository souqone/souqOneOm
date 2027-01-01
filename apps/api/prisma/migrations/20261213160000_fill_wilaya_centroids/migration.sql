-- Fill the centre point of each wilaya (home feed contract section 9, D15).
-- Data only: no schema change. Rows are matched by governorate nameEn and
-- wilaya nameEn, and a wilaya that already has a point is left as it is.
-- Same rows as src/locations/wilaya-centroids.ts (sources listed there).
-- "Shalim and the Hallaniyat Islands" and "Wadi Bani Khalid" stay null.

UPDATE "wilayas" AS w
SET "latitude" = v.lat, "longitude" = v.lng
FROM (VALUES
  ('Muscat', 'Al Amerat', 23.52417::double precision, 58.49889::double precision),
  ('Muscat', 'Al Seeb', 23.68028::double precision, 58.1825::double precision),
  ('Muscat', 'Bawshar', 23.533::double precision, 58.383::double precision),
  ('Muscat', 'Muscat', 23.616::double precision, 58.5947::double precision),
  ('Muscat', 'Muttrah', 23.617::double precision, 58.567::double precision),
  ('Muscat', 'Qurayyat', 23.32::double precision, 58.908::double precision),
  ('Dhofar', 'Al Mazyunah', 17.84861::double precision, 52.62::double precision),
  ('Dhofar', 'Dhalkut', 16.70583::double precision, 53.18417::double precision),
  ('Dhofar', 'Mirbat', 16.98861::double precision, 54.69222::double precision),
  ('Dhofar', 'Muqshin', 19.29694::double precision, 54.775::double precision),
  ('Dhofar', 'Rakhyut', 16.75::double precision, 53.417::double precision),
  ('Dhofar', 'Sadah', 17.053::double precision, 55.065::double precision),
  ('Dhofar', 'Salalah', 17.01972::double precision, 54.08972::double precision),
  ('Dhofar', 'Taqah', 17.03722::double precision, 54.40361::double precision),
  ('Dhofar', 'Thumrait', 17.66694::double precision, 54.03278::double precision),
  ('Musandam', 'Bukha', 26.14306::double precision, 56.15306::double precision),
  ('Musandam', 'Dibba', 25.63643::double precision, 56.26597::double precision),
  ('Musandam', 'Khasab', 26.183::double precision, 56.25::double precision),
  ('Musandam', 'Madha', 25.28444::double precision, 56.33306::double precision),
  ('Al Buraimi', 'Al Buraimi', 24.251::double precision, 55.793::double precision),
  ('Al Buraimi', 'Al Sunaynah', 23.6::double precision, 55.967::double precision),
  ('Al Buraimi', 'Mahdah', 24.405418::double precision, 55.963703::double precision),
  ('Ad Dakhiliyah', 'Adam', 22.38333::double precision, 57.53333::double precision),
  ('Ad Dakhiliyah', 'Al Hamra', 23.11667::double precision, 57.29306::double precision),
  ('Ad Dakhiliyah', 'Al Jabal Al Akhdar', 23.06667::double precision, 57.65::double precision),
  ('Ad Dakhiliyah', 'Bahla', 22.968::double precision, 57.298::double precision),
  ('Ad Dakhiliyah', 'Bidbid', 23.41306::double precision, 58.12417::double precision),
  ('Ad Dakhiliyah', 'Izki', 22.93389::double precision, 57.775::double precision),
  ('Ad Dakhiliyah', 'Manah', 22.791::double precision, 57.587::double precision),
  ('Ad Dakhiliyah', 'Nizwa', 22.933::double precision, 57.533::double precision),
  ('Ad Dakhiliyah', 'Samail', 23.3::double precision, 57.983::double precision),
  ('Al Batinah North', 'Al Khaburah', 23.97144::double precision, 57.09313::double precision),
  ('Al Batinah North', 'Al Suwayq', 23.84944::double precision, 57.43861::double precision),
  ('Al Batinah North', 'Liwa', 24.51::double precision, 56.57::double precision),
  ('Al Batinah North', 'Saham', 24.17222::double precision, 56.88861::double precision),
  ('Al Batinah North', 'Shinas', 24.75::double precision, 56.467::double precision),
  ('Al Batinah North', 'Sohar', 24.342::double precision, 56.729889::double precision),
  ('Al Batinah South', 'Al Awabi', 23.30324::double precision, 57.52459::double precision),
  ('Al Batinah South', 'Al Musanaah', 23.77667::double precision, 57.64222::double precision),
  ('Al Batinah South', 'Barka', 23.696417::double precision, 57.887778::double precision),
  ('Al Batinah South', 'Nakhal', 23.383::double precision, 57.817::double precision),
  ('Al Batinah South', 'Rustaq', 23.39083::double precision, 57.42444::double precision),
  ('Al Batinah South', 'Wadi Al Maawil', 23.44545::double precision, 57.8093::double precision),
  ('Ash Sharqiyah South', 'Al Kamil Wal Wafi', 22.2201::double precision, 59.2001::double precision),
  ('Ash Sharqiyah South', 'Jalan Bani Bu Ali', 22.01333::double precision, 59.20583::double precision),
  ('Ash Sharqiyah South', 'Jalan Bani Bu Hassan', 22.0893::double precision, 59.2927::double precision),
  ('Ash Sharqiyah South', 'Masirah', 20.47111::double precision, 58.81528::double precision),
  ('Ash Sharqiyah South', 'Sur', 22.56667::double precision, 59.52889::double precision),
  ('Ash Sharqiyah North', 'Al Mudhaibi', 22.567::double precision, 58.117::double precision),
  ('Ash Sharqiyah North', 'Al Qabil', 22.571::double precision, 58.69472::double precision),
  ('Ash Sharqiyah North', 'Bidiya', 22.45::double precision, 58.8::double precision),
  ('Ash Sharqiyah North', 'Dima W''attayeen', 23.034::double precision, 58.509::double precision),
  ('Ash Sharqiyah North', 'Ibra', 22.683::double precision, 58.55::double precision),
  ('Ash Sharqiyah North', 'Sinaw', 22.51556::double precision, 58.03306::double precision),
  ('Ad Dhahirah', 'Dhank', 23.55::double precision, 56.25::double precision),
  ('Ad Dhahirah', 'Ibri', 23.23639::double precision, 56.50444::double precision),
  ('Ad Dhahirah', 'Yanqul', 23.58645::double precision, 56.53969::double precision),
  ('Al Wusta', 'Al Jazir', 18.867674::double precision, 56.394903::double precision),
  ('Al Wusta', 'Duqm', 19.66167::double precision, 57.70472::double precision),
  ('Al Wusta', 'Haima', 19.95694::double precision, 56.27583::double precision),
  ('Al Wusta', 'Mahout', 20.76139::double precision, 58.28944::double precision)
) AS v(gov, wilaya, lat, lng)
JOIN "governorates" AS g ON g."nameEn" = v.gov
WHERE w."governorateId" = g."id"
  AND w."nameEn" = v.wilaya
  AND w."latitude" IS NULL
  AND w."longitude" IS NULL;
