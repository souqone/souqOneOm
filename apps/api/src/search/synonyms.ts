/**
 * Arabic ↔ English synonyms for Meilisearch: other spellings of makes and models, common search
 * terms and abbreviations. The names themselves come from the catalog (buildSynonymsMap).
 * Format: each key maps to an array of equivalent terms.
 */
export const BRAND_SYNONYMS: Record<string, string[]> = {
  // ── Popular Brands ──
  'Toyota': ['تويوتا', 'toyota'],
  'Nissan': ['نيسان', 'nissan'],
  'Lexus': ['لكزس', 'lexus'],
  'Land Rover': ['لاند روفر', 'land rover', 'لاندروفر'],
  'Mercedes-Benz': ['مرسيدس', 'مرسيدس بنز', 'mercedes', 'benz', 'مرسدس'],
  'BMW': ['بي إم دبليو', 'بي ام دبليو', 'bmw', 'بيم'],
  'Honda': ['هوندا', 'honda'],
  'Hyundai': ['هيونداي', 'hyundai', 'هيونداى'],
  'Kia': ['كيا', 'kia'],
  'Ford': ['فورد', 'ford'],
  'Chevrolet': ['شيفروليه', 'شيفروله', 'chevrolet', 'chevy'],
  'GMC': ['جي إم سي', 'جي ام سي', 'gmc'],
  'Audi': ['أودي', 'audi'],
  'Porsche': ['بورشه', 'بورش', 'porsche'],
  'Mitsubishi': ['ميتسوبيشي', 'ميتسوبشي', 'mitsubishi'],

  // ── Global Brands ──
  'Volkswagen': ['فولكس فاجن', 'فولكس', 'volkswagen', 'vw'],
  'Mazda': ['مازدا', 'mazda'],
  'Subaru': ['سوبارو', 'subaru'],
  'Suzuki': ['سوزوكي', 'suzuki'],
  'Jeep': ['جيب', 'jeep'],
  'Dodge': ['دودج', 'dodge'],
  'RAM': ['رام', 'ram'],
  'Cadillac': ['كاديلاك', 'cadillac'],
  'Lincoln': ['لينكولن', 'lincoln'],
  'Infiniti': ['إنفينيتي', 'انفينيتي', 'infiniti'],
  'Volvo': ['فولفو', 'volvo'],
  'Jaguar': ['جاكوار', 'جاغوار', 'jaguar'],
  'Maserati': ['مازيراتي', 'maserati'],

  // ── Luxury / Sports ──
  'Ferrari': ['فيراري', 'ferrari'],
  'Lamborghini': ['لامبورغيني', 'لمبرجيني', 'lamborghini'],
  'Bentley': ['بنتلي', 'bentley'],
  'Rolls-Royce': ['رولز رويس', 'rolls royce', 'رولز'],
  'Aston Martin': ['أستون مارتن', 'aston martin'],
  'McLaren': ['ماكلارين', 'mclaren'],

  // ── Electric / Chinese ──
  'Tesla': ['تسلا', 'tesla'],
  'BYD': ['بي واي دي', 'byd'],
  'Changan': ['شانجان', 'changan'],
  'Geely': ['جيلي', 'geely'],
  'Haval': ['هافال', 'haval'],
  'Chery': ['شيري', 'chery'],
  'MG': ['إم جي', 'ام جي', 'mg'],
  'Tank': ['تانك', 'tank'],
  'Jetour': ['جيتور', 'jetour'],
  'GAC': ['جي أيه سي', 'gac'],
  'Great Wall': ['جريت وول', 'great wall'],

  // ── Korean ──
  'Genesis': ['جينيسيس', 'genesis'],
  'SsangYong': ['سانج يونج', 'ssangyong'],
};

/**
 * Common search term synonyms (non-brand).
 */
export const GENERAL_SYNONYMS: Record<string, string[]> = {
  // Listing types
  'بيع': ['للبيع', 'sale', 'sell'],
  'إيجار': ['ايجار', 'تأجير', 'rent', 'rental'],

  // Conditions
  'جديد': ['جديدة', 'new', 'زيرو'],
  'مستعمل': ['مستعملة', 'used', 'يوزد'],

  // Vehicle types
  'سيارة': ['سيارات', 'car', 'cars', 'vehicle'],
  'جيب': ['دفع رباعي', 'SUV', 'suv', '4x4'],
  'شاحنة': ['شاحنات', 'truck', 'بيك أب', 'pickup'],
  'فان': ['ميني فان', 'van', 'minivan'],
  'باص': ['حافلة', 'bus'],

  // Parts
  'قطع غيار': ['قطع', 'spare parts', 'parts'],
  'محرك': ['ماكينة', 'engine', 'motor'],
  'فرامل': ['بريك', 'brakes'],
  'إطارات': ['كفرات', 'تواير', 'tires', 'tyres'],
  'بطارية': ['بطاريات', 'battery'],

  // Services
  'صيانة': ['تصليح', 'إصلاح', 'maintenance', 'repair'],
  'تلميع': ['بوليش', 'تنظيف', 'polish', 'cleaning'],
  'سمكرة': ['دهان', 'bodywork', 'paint'],
  'سطحة': ['ونش', 'نجدة', 'towing'],

  // Transport
  'نقل': ['شحن', 'transport', 'shipping'],
  'توصيل': ['delivery'],
};

/**
 * Common vehicle model synonyms (Arabic concatenated vs spaced & English names).
 */
export const MODEL_SYNONYMS: Record<string, string[]> = {
  // Toyota
  'لاندكروزر': ['لاند كروزر', 'لاندكروزر', 'land cruiser', 'landcruiser', 'كروزر', 'cruiser'],
  'كامري': ['كامري', 'camry'],
  'كورولا': ['كورولا', 'corolla'],
  'هايلكس': ['هايلوكس', 'هايلكس', 'hilux'],
  'برادو': ['برادو', 'prado'],
  'افالون': ['أفالون', 'افالون', 'avalon'],
  'راف فور': ['راف4', 'rav4', 'rav 4', 'راف فور'],
  'فورتشنر': ['فورتشنر', 'fortuner'],
  'يارس': ['ياريس', 'يارس', 'yaris'],

  // Nissan
  'باترول': ['باترول', 'patrol', 'نيسان باترول'],
  'التيما': ['ألتيما', 'التيما', 'altima'],
  'مكسيما': ['ماكسيما', 'مكسيما', 'maxima'],
  'صني': ['صنى', 'صني', 'sunny'],
  'باثفايندر': ['باثفندر', 'باثفايندر', 'pathfinder'],
  'اكس تريل': ['اكستريل', 'x-trail', 'xtrail'],

  // Hyundai & Kia
  'اكسنت': ['أكسنت', 'اكسنت', 'accent'],
  'النترا': ['إلنترا', 'النترا', 'elantra'],
  'سوناتا': ['سوناتا', 'sonata'],
  'توسان': ['توسان', 'tucson'],
  'سنتافي': ['سنتا في', 'سنتافي', 'santa fe'],
  'سبورتاج': ['سبورتاج', 'sportage'],
  'سيراتو': ['سيراتو', 'cerato'],
  'اوبتيما': ['أوبتيما', 'اوبتيما', 'optima', 'k5'],
  'سورينتو': ['سورينتو', 'sorento'],

  // American
  'تاهو': ['تاهو', 'tahoe'],
  'يوكن': ['يوكون', 'يوكن', 'yukon'],
  'سييرا': ['سييرا', 'sierra'],
  'سيلفرادو': ['سيلفرادو', 'silverado'],
  'اف 150': ['اف150', 'f-150', 'f150', 'f 150'],
  'موستانج': ['موستنج', 'موستانج', 'mustang'],
  'شارجر': ['تشارجر', 'charger'],
  'تشالنجر': ['تشالنجر', 'challenger'],
  'رانجلر': ['رانجلر', 'wrangler'],
  'شيروكي': ['جراند شيروكي', 'شيروكي', 'cherokee', 'grand cherokee'],

  // Luxury
  'لكزس 570': ['lx570', 'lx 570', 'لكزس 570'],
  'لكزس 600': ['lx600', 'lx 600', 'لكزس 600'],
  'رنج روفر': ['رينج روفر', 'رنجروفر', 'range rover'],
  'ديفندر': ['ديفندر', 'defender'],
};

/** A make or a model as the catalog names it in both languages. */
export interface CatalogName {
  name: string;
  nameAr: string | null;
}

/** The longest text, in words, that Meilisearch looks up in the synonyms. */
const SYNONYM_WORD_LIMIT = 3;

/** «Mercedes-Benz» here and «Mercedes Benz» in the catalog are the same name. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[\s-]+/g, ' ').trim();
}

/**
 * Build the Meilisearch synonyms object (bidirectional): the catalog gives every make and model its
 * Arabic name, the lists above add the other ways people write them.
 */
export function buildSynonymsMap(catalog: readonly CatalogName[]): Record<string, string[]> {
  const groups = new Map<string, Set<string>>();
  const addToGroup = (key: string, terms: readonly string[]) => {
    const group = groups.get(nameKey(key)) ?? new Set<string>();
    for (const term of [key, ...terms]) group.add(term.trim().toLowerCase());
    groups.set(nameKey(key), group);
  };

  for (const [key, terms] of Object.entries({ ...BRAND_SYNONYMS, ...GENERAL_SYNONYMS, ...MODEL_SYNONYMS })) {
    addToGroup(key, terms);
  }
  for (const { name, nameAr } of catalog) {
    if (nameAr?.trim()) addToGroup(name, [nameAr]);
  }

  const synonyms: Record<string, string[]> = {};
  for (const group of groups.values()) {
    for (const term of group) {
      const others = [...group].filter((other) => other !== term);
      if (others.length > 0) synonyms[term] = [...new Set([...(synonyms[term] ?? []), ...others])];
    }
  }
  return synonyms;
}

/**
 * Writes the Arabic names that are too long to be a synonym, such as «دي اف اس كي», the way the
 * catalog writes them in English. Returns the rewriting for the texts people type.
 */
export function longNameRewriter(catalog: readonly CatalogName[]): (text: string) => string {
  const longNames = catalog.flatMap(({ name, nameAr }) => {
    const words = nameAr?.trim().split(/\s+/) ?? [];
    return words.length > SYNONYM_WORD_LIMIT ? [{ name, words }] : [];
  });
  return (text) =>
    longNames.reduce((rewritten, { name, words }) => {
      const spelled = new RegExp(`(?<!\\S)${words.map(escapeRegExp).join('\\s+')}(?!\\S)`, 'g');
      return rewritten.replace(spelled, () => name);
    }, text);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Every word of the names and terms a synonyms object holds. */
export function wordsOfNames(synonyms: Record<string, string[]>): string[] {
  return [...new Set(Object.keys(synonyms).flatMap((name) => name.split(/[\s-]+/)))];
}
