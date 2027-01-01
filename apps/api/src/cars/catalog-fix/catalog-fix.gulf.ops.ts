// Gulf market review of the catalog (Jan 1 2027): the step that runs after catalog-fix.ops.ts,
// in the names that step leaves. It must end exactly where the seed file is.
import type { CatalogFixOps } from './catalog-fix';

export const CATALOG_FIX_GULF_OPS: CatalogFixOps = {
  newBrands: [
    {
      name: 'Ram',
      nameAr: 'رام',
      originCountry: 'United States',
    },
    {
      name: 'Omoda',
      nameAr: 'أومودا',
      originCountry: 'China',
    },
    {
      name: 'Denza',
      nameAr: 'دينزا',
      originCountry: 'China',
    },
    {
      name: 'Lynk & Co',
      nameAr: 'لينك آند كو',
      originCountry: 'China',
    },
    {
      name: 'iCaur',
      nameAr: 'آي كار',
      originCountry: 'China',
    },
  ],
  brandRenames: [],
  trimDeletes: [
    {
      brand: 'Kia',
      model: 'Sonet',
      trim: 'HTK',
    },
    {
      brand: 'Kia',
      model: 'Sonet',
      trim: 'HTK+',
    },
    {
      brand: 'Kia',
      model: 'Sonet',
      trim: 'HTX',
    },
    {
      brand: 'Kia',
      model: 'Sonet',
      trim: 'HTX+',
    },
    {
      brand: 'Changan',
      model: 'CS75',
      trim: 'Other',
    },
    {
      brand: 'Changan',
      model: 'CS85',
      trim: 'Other',
    },
    {
      brand: 'MINI',
      model: 'Hardtop',
      trim: 'Cooper',
    },
    {
      brand: 'Cadillac',
      model: 'DTS/De Ville',
      trim: 'DTS',
    },
    {
      brand: 'Cadillac',
      model: 'STS/Seville',
      trim: 'STS',
    },
  ],
  trimRenames: [
    {
      brand: 'Nissan',
      model: 'Patrol',
      from: 'SE LE T1',
      to: 'LE T1',
    },
    {
      brand: 'Nissan',
      model: 'Patrol',
      from: 'SE LE T2',
      to: 'LE T2',
    },
    {
      brand: 'BMW',
      model: 'X5 Series',
      from: 'The X5 M Competition',
      to: 'X5 M Competition',
    },
    {
      brand: 'BMW',
      model: 'X6 Series',
      from: 'The X6 M Competition',
      to: 'X6 M Competition',
    },
    {
      brand: 'Isuzu',
      model: 'MU-X',
      from: 'LS AT',
      to: 'LS',
    },
    {
      brand: 'Isuzu',
      model: 'MU-X',
      from: 'LS-A AT',
      to: 'LS-A',
    },
    {
      brand: 'Isuzu',
      model: 'MU-X',
      from: 'LS-A MT',
      to: 'LS-A',
    },
    {
      brand: 'Isuzu',
      model: 'MU-X',
      from: 'LS-E AT',
      to: 'LS-E',
    },
    {
      brand: 'Changan',
      model: 'Alsvin',
      from: 'Alsvin V7 Comfort',
      to: 'V7 Comfort',
    },
    {
      brand: 'Changan',
      model: 'Alsvin',
      from: 'Alsvin V7 Luxury',
      to: 'V7 Luxury',
    },
    {
      brand: 'Suzuki',
      model: 'Jimny',
      from: 'Other',
      to: 'GL',
    },
  ],
  trimMoves: [],
  modelSplits: [
    {
      brand: 'Hyundai',
      model: 'Ioniq',
      trimToModel: {
        '5': {
          brand: 'Hyundai',
          model: 'Ioniq 5',
          nameAr: 'ايونيك 5',
        },
        '6': {
          brand: 'Hyundai',
          model: 'Ioniq 6',
          nameAr: 'ايونيك 6',
        },
      },
      keepModel: true,
    },
    {
      brand: 'BAIC',
      model: 'BJ Series',
      trimToModel: {
        BJ30: {
          brand: 'BAIC',
          model: 'BJ30',
          nameAr: 'BJ30',
        },
        BJ40: {
          brand: 'BAIC',
          model: 'BJ40',
          nameAr: 'BJ40',
        },
        'BJ40 PLUS': {
          brand: 'BAIC',
          model: 'BJ40',
          nameAr: 'BJ40',
          trim: 'BJ40 Plus',
        },
        'BJ40 Pro': {
          brand: 'BAIC',
          model: 'BJ40',
          nameAr: 'BJ40',
          trim: 'BJ40 Pro',
        },
        'BJ40 SE': {
          brand: 'BAIC',
          model: 'BJ40',
          nameAr: 'BJ40',
          trim: 'BJ40 SE',
        },
        BJ60: {
          brand: 'BAIC',
          model: 'BJ60',
          nameAr: 'BJ60',
        },
        BJ80: {
          brand: 'BAIC',
          model: 'BJ80',
          nameAr: 'BJ80',
        },
      },
      keepModel: false,
    },
    {
      brand: 'BAIC',
      model: 'X Series',
      trimToModel: {
        X35: {
          brand: 'BAIC',
          model: 'X35',
          nameAr: 'X35',
        },
        'X55 II': {
          brand: 'BAIC',
          model: 'X55',
          nameAr: 'X55',
          trim: 'X55 II',
        },
        X7: {
          brand: 'BAIC',
          model: 'X7',
          nameAr: 'X7',
        },
      },
      keepModel: false,
    },
    {
      brand: 'BAIC',
      model: 'Senova D Series',
      trimToModel: {
        'Senova D20': {
          brand: 'BAIC',
          model: 'D20',
          nameAr: 'D20',
        },
        'Senova D50': {
          brand: 'BAIC',
          model: 'D50',
          nameAr: 'D50',
        },
        'Senova D60': {
          brand: 'BAIC',
          model: 'D60',
          nameAr: 'D60',
        },
      },
      keepModel: false,
    },
    {
      brand: 'BAIC',
      model: 'Senova X Series',
      trimToModel: {
        'Senova X25': {
          brand: 'BAIC',
          model: 'X25',
          nameAr: 'X25',
        },
        'Senova X35': {
          brand: 'BAIC',
          model: 'X35',
          nameAr: 'X35',
        },
        'Senova X55': {
          brand: 'BAIC',
          model: 'X55',
          nameAr: 'X55',
        },
      },
      keepModel: false,
    },
    {
      brand: 'Zotye',
      model: 'Series E',
      trimToModel: {
        E200: {
          brand: 'Zotye',
          model: 'E200',
          nameAr: 'E200',
        },
        'E300 EV': {
          brand: 'Zotye',
          model: 'E300 EV',
          nameAr: 'E300 EV',
        },
        'E500 EV': {
          brand: 'Zotye',
          model: 'E500 EV',
          nameAr: 'E500 EV',
        },
        'Yun 100': {
          brand: 'Zotye',
          model: 'Yun 100',
          nameAr: 'Yun 100',
        },
      },
      keepModel: false,
    },
    {
      brand: 'Zotye',
      model: 'Series S',
      trimToModel: {
        SR7: {
          brand: 'Zotye',
          model: 'SR7',
          nameAr: 'SR7',
        },
        SR9: {
          brand: 'Zotye',
          model: 'SR9',
          nameAr: 'SR9',
        },
      },
      keepModel: false,
    },
    {
      brand: 'Zotye',
      model: 'Series T',
      trimToModel: {
        T300: {
          brand: 'Zotye',
          model: 'T300',
          nameAr: 'T300',
        },
        T500: {
          brand: 'Zotye',
          model: 'T500',
          nameAr: 'T500',
        },
        T600: {
          brand: 'Zotye',
          model: 'T600',
          nameAr: 'T600',
        },
        'T600 Grand': {
          brand: 'Zotye',
          model: 'T600',
          nameAr: 'T600',
          trim: 'T600 Grand',
        },
        T700: {
          brand: 'Zotye',
          model: 'T700',
          nameAr: 'T700',
        },
        T800: {
          brand: 'Zotye',
          model: 'T800',
          nameAr: 'T800',
        },
      },
      keepModel: false,
    },
    {
      brand: 'Zotye',
      model: 'Series Z',
      trimToModel: {
        Z100: {
          brand: 'Zotye',
          model: 'Z100',
          nameAr: 'Z100',
        },
        'Z100 Flat': {
          brand: 'Zotye',
          model: 'Z100',
          nameAr: 'Z100',
          trim: 'Z100 Flat',
        },
        'Z300 FL MT': {
          brand: 'Zotye',
          model: 'Z300',
          nameAr: 'Z300',
          trim: 'Z300 FL MT',
        },
        Z360: {
          brand: 'Zotye',
          model: 'Z360',
          nameAr: 'Z360',
        },
        Z560: {
          brand: 'Zotye',
          model: 'Z560',
          nameAr: 'Z560',
        },
        Z700: {
          brand: 'Zotye',
          model: 'Z700',
          nameAr: 'Z700',
        },
      },
      keepModel: false,
    },
    {
      brand: 'Mercedes-Benz',
      model: 'V-Class',
      trimToModel: {
        Vito: {
          brand: 'Mercedes-Benz',
          model: 'Vito',
          nameAr: 'فيتو',
        },
        Viano: {
          brand: 'Mercedes-Benz',
          model: 'Viano',
          nameAr: 'فيانو',
        },
      },
      keepModel: true,
    },
    {
      brand: 'Bentley',
      model: 'Continental',
      trimToModel: {
        'Flying Spur': {
          brand: 'Bentley',
          model: 'Flying Spur',
          nameAr: 'فلاينج سبير',
        },
        'Flying Spur Speed': {
          brand: 'Bentley',
          model: 'Flying Spur',
          nameAr: 'فلاينج سبير',
          trim: 'Speed',
        },
        'Flying Spur Speed Plus': {
          brand: 'Bentley',
          model: 'Flying Spur',
          nameAr: 'فلاينج سبير',
          trim: 'Speed Plus',
        },
      },
      keepModel: true,
    },
  ],
  modelDeletes: [
    {
      brand: 'BYD',
      model: 'Sealion',
    },
  ],
  modelMoves: [
    {
      fromBrand: 'Jetour',
      fromModel: 'Dasheng',
      toBrand: 'Jetour',
      toModel: 'Dashing',
      toModelAr: 'داشينج',
    },
    {
      fromBrand: 'Jaecoo',
      fromModel: '5',
      toBrand: 'Jaecoo',
      toModel: 'J5',
      toModelAr: 'J5',
    },
    {
      fromBrand: 'Jaecoo',
      fromModel: '7',
      toBrand: 'Jaecoo',
      toModel: 'J7',
      toModelAr: 'J7',
    },
    {
      fromBrand: 'Jaecoo',
      fromModel: '8',
      toBrand: 'Jaecoo',
      toModel: 'J8',
      toModelAr: 'J8',
    },
    {
      fromBrand: 'Avatr',
      fromModel: 'Model 11',
      toBrand: 'Avatr',
      toModel: '11',
      toModelAr: '11',
    },
    {
      fromBrand: 'Avatr',
      fromModel: 'Model 12',
      toBrand: 'Avatr',
      toModel: '12',
      toModelAr: '12',
    },
    {
      fromBrand: 'Kia',
      fromModel: 'Oprius',
      toBrand: 'Kia',
      toModel: 'Opirus',
      toModelAr: 'اوبيروس',
    },
    {
      fromBrand: 'Mercedes-Benz',
      fromModel: 'EQA-Class',
      toBrand: 'Mercedes-Benz',
      toModel: 'EQA',
      toModelAr: 'EQA',
    },
    {
      fromBrand: 'Mercedes-Benz',
      fromModel: 'EQB-Class',
      toBrand: 'Mercedes-Benz',
      toModel: 'EQB',
      toModelAr: 'EQB',
    },
    {
      fromBrand: 'Mercedes-Benz',
      fromModel: 'EQC-Class',
      toBrand: 'Mercedes-Benz',
      toModel: 'EQC',
      toModelAr: 'EQC',
    },
    {
      fromBrand: 'Mercedes-Benz',
      fromModel: 'EQE-Class',
      toBrand: 'Mercedes-Benz',
      toModel: 'EQE',
      toModelAr: 'EQE',
    },
    {
      fromBrand: 'Mercedes-Benz',
      fromModel: 'EQS-Class',
      toBrand: 'Mercedes-Benz',
      toModel: 'EQS',
      toModelAr: 'EQS',
    },
    {
      fromBrand: 'MINI',
      fromModel: 'Hardtop',
      toBrand: 'MINI',
      toModel: 'Cooper',
      toModelAr: 'كوبر',
    },
    {
      fromBrand: 'Cadillac',
      fromModel: 'CTS/Catera',
      toBrand: 'Cadillac',
      toModel: 'CTS',
      toModelAr: 'CTS',
    },
    {
      fromBrand: 'Cadillac',
      fromModel: 'DTS/De Ville',
      toBrand: 'Cadillac',
      toModel: 'DTS',
      toModelAr: 'DTS',
    },
    {
      fromBrand: 'Cadillac',
      fromModel: 'STS/Seville',
      toBrand: 'Cadillac',
      toModel: 'STS',
      toModelAr: 'STS',
    },
    {
      fromBrand: 'Rising',
      fromModel: 'Marvel R',
      toBrand: 'MG',
      toModel: 'MG Marvel R',
      toModelAr: 'MG Marvel R',
    },
  ],
  modelsToTrims: [
    {
      brand: 'Toyota',
      model: 'GR Corolla',
      toModel: 'Corolla',
      toModelAr: 'كورولا',
      trim: 'GR Corolla',
    },
    {
      brand: 'Toyota',
      model: 'GR Yaris',
      toModel: 'Yaris',
      toModelAr: 'ياريس',
      trim: 'GR Yaris',
    },
    {
      brand: 'Infiniti',
      model: 'EX35',
      toModel: 'EX',
      toModelAr: 'EX',
      trim: 'EX35',
      keepTrims: {
        Sport: 'EX35 Sport',
      },
    },
    {
      brand: 'Infiniti',
      model: 'FX35',
      toModel: 'FX',
      toModelAr: 'FX',
      trim: 'FX35',
      keepTrims: {
        'Sebastian Vettel Edition': 'FX35 Sebastian Vettel Edition',
      },
    },
    {
      brand: 'Infiniti',
      model: 'FX45',
      toModel: 'FX',
      toModelAr: 'FX',
      trim: 'FX45',
      keepTrims: {
        'Sebastian Vettel Edition': 'FX45 Sebastian Vettel Edition',
        Sport: 'FX45 Sport',
      },
    },
    {
      brand: 'Infiniti',
      model: 'FX50',
      toModel: 'FX',
      toModelAr: 'FX',
      trim: 'FX50',
      keepTrims: {
        Sport: 'FX50 Sport',
      },
    },
    {
      brand: 'Infiniti',
      model: 'G25',
      toModel: 'G',
      toModelAr: 'G',
      trim: 'G25',
    },
    {
      brand: 'Infiniti',
      model: 'G35',
      toModel: 'G',
      toModelAr: 'G',
      trim: 'G35',
    },
    {
      brand: 'Infiniti',
      model: 'G37',
      toModel: 'G',
      toModelAr: 'G',
      trim: 'G37',
    },
    {
      brand: 'Infiniti',
      model: 'JX35',
      toModel: 'JX',
      toModelAr: 'JX',
      trim: 'JX35',
    },
    {
      brand: 'Infiniti',
      model: 'M35',
      toModel: 'M',
      toModelAr: 'M',
      trim: 'M35',
      keepTrims: {
        Sport: 'M35 Sport',
        X: 'M35 X',
      },
    },
    {
      brand: 'Infiniti',
      model: 'M37',
      toModel: 'M',
      toModelAr: 'M',
      trim: 'M37',
      keepTrims: {
        X: 'M37 X',
      },
    },
  ],
  brandMerges: [],
  modelAdds: [
    {
      brand: 'Hyundai',
      model: 'Stargazer',
      nameAr: 'ستارجيزر',
    },
    {
      brand: 'Hyundai',
      model: 'Genesis',
      nameAr: 'جينيسيس',
    },
    {
      brand: 'Hyundai',
      model: 'Terracan',
      nameAr: 'تيراكان',
    },
    {
      brand: 'Nissan',
      model: 'Magnite',
      nameAr: 'ماجنايت',
    },
    {
      brand: 'Nissan',
      model: 'Tekton',
      nameAr: 'تكتون',
    },
    {
      brand: 'Nissan',
      model: 'Patrol Pickup',
      nameAr: 'باترول بيك آب',
    },
    {
      brand: 'Kia',
      model: 'K900',
      nameAr: 'K900',
    },
    {
      brand: 'MG',
      model: 'MG 350',
      nameAr: 'MG 350',
    },
    {
      brand: 'MG',
      model: 'MG 360',
      nameAr: 'MG 360',
    },
    {
      brand: 'MG',
      model: 'MG 550',
      nameAr: 'MG 550',
    },
    {
      brand: 'MG',
      model: 'MG 750',
      nameAr: 'MG 750',
    },
    {
      brand: 'MG',
      model: 'MG GS',
      nameAr: 'MG GS',
    },
    {
      brand: 'Jetour',
      model: 'X50',
      nameAr: 'X50',
    },
    {
      brand: 'Jetour',
      model: 'F700',
      nameAr: 'F700',
    },
    {
      brand: 'Ram',
      model: '1200',
      nameAr: '1200',
    },
    {
      brand: 'Ram',
      model: '1500',
      nameAr: '1500',
    },
    {
      brand: 'Ram',
      model: '2500',
      nameAr: '2500',
    },
    {
      brand: 'Mitsubishi',
      model: 'Destinator',
      nameAr: 'ديستينيتور',
    },
    {
      brand: 'Lexus',
      model: 'LFA',
      nameAr: 'LFA',
    },
    {
      brand: 'Ford',
      model: 'Freestar',
      nameAr: 'فريستار',
    },
    {
      brand: 'Chevrolet',
      model: 'Spark EUV',
      nameAr: 'سبارك EUV',
    },
    {
      brand: 'Chevrolet',
      model: 'Bolt EUV',
      nameAr: 'بولت EUV',
    },
    {
      brand: 'Mazda',
      model: 'CX-60',
      nameAr: 'CX-60',
    },
    {
      brand: 'Mazda',
      model: 'B-Series',
      nameAr: 'B-Series',
    },
    {
      brand: 'Suzuki',
      model: 'Across',
      nameAr: 'Across',
    },
    {
      brand: 'Honda',
      model: 'Crosstour',
      nameAr: 'كروستور',
    },
    {
      brand: 'Honda',
      model: 'CRX',
      nameAr: 'CRX',
    },
    {
      brand: 'Honda',
      model: 'Legend',
      nameAr: 'ليجند',
    },
    {
      brand: 'Haval',
      model: 'V7',
      nameAr: 'V7',
    },
    {
      brand: 'BYD',
      model: 'Atto 8',
      nameAr: 'Atto 8',
    },
    {
      brand: 'BYD',
      model: 'Seal 6',
      nameAr: 'Seal 6',
    },
    {
      brand: 'BYD',
      model: 'Seal 7',
      nameAr: 'Seal 7',
    },
    {
      brand: 'BYD',
      model: 'Sealion 5',
      nameAr: 'Sealion 5',
    },
    {
      brand: 'BYD',
      model: 'Sealion 7',
      nameAr: 'Sealion 7',
    },
    {
      brand: 'BYD',
      model: 'Ti 7',
      nameAr: 'Ti 7',
    },
    {
      brand: 'Chery',
      model: 'Arrizo 7',
      nameAr: 'Arrizo 7',
    },
    {
      brand: 'Chery',
      model: 'E5',
      nameAr: 'E5',
    },
    {
      brand: 'Mercedes-Benz',
      model: 'Sprinter',
      nameAr: 'سبرينتر',
    },
    {
      brand: 'Mercedes-Benz',
      model: 'CLC-Class',
      nameAr: 'CLC-Class',
    },
    {
      brand: 'Mercedes-Benz',
      model: 'SLR McLaren',
      nameAr: 'SLR McLaren',
    },
    {
      brand: 'Audi',
      model: 'Q6 e-tron',
      nameAr: 'Q6 e-tron',
    },
    {
      brand: 'Audi',
      model: 'A6 e-tron',
      nameAr: 'A6 e-tron',
    },
    {
      brand: 'Renault',
      model: 'Arkana',
      nameAr: 'أركانا',
    },
    {
      brand: 'Renault',
      model: 'Master',
      nameAr: 'ماستر',
    },
    {
      brand: 'Renault',
      model: 'Espace',
      nameAr: 'اسباس',
    },
    {
      brand: 'Geely',
      model: 'Cityray',
      nameAr: 'Cityray',
    },
    {
      brand: 'Geely',
      model: 'EX5',
      nameAr: 'EX5',
    },
    {
      brand: 'Geely',
      model: 'M9',
      nameAr: 'M9',
    },
    {
      brand: 'Dodge',
      model: 'Dakota',
      nameAr: 'داكوتا',
    },
    {
      brand: 'Cadillac',
      model: 'Optiq',
      nameAr: 'Optiq',
    },
    {
      brand: 'Cadillac',
      model: 'Escalade IQ',
      nameAr: 'Escalade IQ',
    },
    {
      brand: 'Cadillac',
      model: 'Catera',
      nameAr: 'Catera',
    },
    {
      brand: 'Cadillac',
      model: 'De Ville',
      nameAr: 'De Ville',
    },
    {
      brand: 'Cadillac',
      model: 'Seville',
      nameAr: 'Seville',
    },
    {
      brand: 'Skoda',
      model: 'Kushaq',
      nameAr: 'كوشاك',
    },
    {
      brand: 'Fiat',
      model: '500L',
      nameAr: '500L',
    },
    {
      brand: 'Fiat',
      model: 'Fiorino',
      nameAr: 'Fiorino',
    },
    {
      brand: 'Fiat',
      model: 'Fullback',
      nameAr: 'Fullback',
    },
    {
      brand: 'Subaru',
      model: 'Crosstrek',
      nameAr: 'كروستريك',
    },
    {
      brand: 'Lincoln',
      model: 'MKS',
      nameAr: 'MKS',
    },
    {
      brand: 'Lincoln',
      model: 'MKT',
      nameAr: 'MKT',
    },
    {
      brand: 'GAC',
      model: 'M8',
      nameAr: 'M8',
    },
    {
      brand: 'Dongfeng',
      model: 'Mage',
      nameAr: 'Mage',
    },
    {
      brand: 'JAC',
      model: 'E30X',
      nameAr: 'E30X',
    },
    {
      brand: 'JAC',
      model: 'J4',
      nameAr: 'J4',
    },
    {
      brand: 'JAC',
      model: 'J5',
      nameAr: 'J5',
    },
    {
      brand: 'JAC',
      model: 'J6',
      nameAr: 'J6',
    },
    {
      brand: 'JAC',
      model: 'S3',
      nameAr: 'S3',
    },
    {
      brand: 'JAC',
      model: 'S7',
      nameAr: 'S7',
    },
    {
      brand: 'JAC',
      model: 'Sunray',
      nameAr: 'Sunray',
    },
    {
      brand: 'Soueast',
      model: 'S08',
      nameAr: 'S08',
    },
    {
      brand: 'Bestune',
      model: 'T90',
      nameAr: 'T90',
    },
    {
      brand: 'Hongqi',
      model: 'H6',
      nameAr: 'H6',
    },
    {
      brand: 'Alfa Romeo',
      model: '166',
      nameAr: '166',
    },
    {
      brand: 'Alfa Romeo',
      model: 'Brera',
      nameAr: 'Brera',
    },
    {
      brand: 'Alfa Romeo',
      model: 'GT',
      nameAr: 'GT',
    },
    {
      brand: 'Alfa Romeo',
      model: 'Spider',
      nameAr: 'Spider',
    },
    {
      brand: 'Bentley',
      model: 'Brooklands',
      nameAr: 'Brooklands',
    },
    {
      brand: 'Ferrari',
      model: '360',
      nameAr: '360',
    },
    {
      brand: 'Ferrari',
      model: '458',
      nameAr: '458',
    },
    {
      brand: 'Ferrari',
      model: '488',
      nameAr: '488',
    },
    {
      brand: 'Ferrari',
      model: '599',
      nameAr: '599',
    },
    {
      brand: 'Ferrari',
      model: '612',
      nameAr: '612',
    },
    {
      brand: 'Ferrari',
      model: 'F12 Berlinetta',
      nameAr: 'F12 Berlinetta',
    },
    {
      brand: 'Ferrari',
      model: 'F430',
      nameAr: 'F430',
    },
    {
      brand: 'Ferrari',
      model: 'FF',
      nameAr: 'FF',
    },
    {
      brand: 'Ferrari',
      model: 'GTC4Lusso',
      nameAr: 'GTC4Lusso',
    },
    {
      brand: 'Ferrari',
      model: 'LaFerrari',
      nameAr: 'LaFerrari',
    },
    {
      brand: 'Ferrari',
      model: 'Portofino',
      nameAr: 'Portofino',
    },
    {
      brand: 'Lamborghini',
      model: 'Temerario',
      nameAr: 'Temerario',
    },
    {
      brand: 'Aston Martin',
      model: 'DB11',
      nameAr: 'DB11',
    },
    {
      brand: 'Lotus',
      model: 'Elise',
      nameAr: 'Elise',
    },
    {
      brand: 'Lotus',
      model: 'Exige',
      nameAr: 'Exige',
    },
    {
      brand: 'Volvo',
      model: 'V40',
      nameAr: 'V40',
    },
    {
      brand: 'Volvo',
      model: 'V70',
      nameAr: 'V70',
    },
    {
      brand: 'Maxus',
      model: 'G90',
      nameAr: 'G90',
    },
    {
      brand: 'Maxus',
      model: 'T60',
      nameAr: 'T60',
    },
    {
      brand: 'Opel',
      model: 'Vivaro',
      nameAr: 'Vivaro',
    },
    {
      brand: 'Opel',
      model: 'Adam',
      nameAr: 'Adam',
    },
    {
      brand: 'Opel',
      model: 'Antara',
      nameAr: 'Antara',
    },
    {
      brand: 'Proton',
      model: 'Gen-2',
      nameAr: 'Gen-2',
    },
    {
      brand: 'Proton',
      model: 'Savvy',
      nameAr: 'Savvy',
    },
    {
      brand: 'Proton',
      model: 'Waja',
      nameAr: 'Waja',
    },
    {
      brand: 'Proton',
      model: 'Wira',
      nameAr: 'Wira',
    },
    {
      brand: 'BAIC',
      model: 'A1',
      nameAr: 'A1',
    },
    {
      brand: 'BAIC',
      model: 'A5',
      nameAr: 'A5',
    },
    {
      brand: 'BAIC',
      model: 'U5 Plus',
      nameAr: 'U5 Plus',
    },
    {
      brand: 'Omoda',
      model: 'C5',
      nameAr: 'C5',
    },
    {
      brand: 'Omoda',
      model: 'C7',
      nameAr: 'C7',
    },
    {
      brand: 'Omoda',
      model: '4',
      nameAr: '4',
    },
    {
      brand: 'Denza',
      model: 'B5',
      nameAr: 'B5',
    },
    {
      brand: 'Denza',
      model: 'B8',
      nameAr: 'B8',
    },
    {
      brand: 'Denza',
      model: 'Z',
      nameAr: 'Z',
    },
    {
      brand: 'Lynk & Co',
      model: '01',
      nameAr: '01',
    },
    {
      brand: 'Lynk & Co',
      model: '03',
      nameAr: '03',
    },
    {
      brand: 'Lynk & Co',
      model: '05',
      nameAr: '05',
    },
    {
      brand: 'Lynk & Co',
      model: '06',
      nameAr: '06',
    },
    {
      brand: 'Lynk & Co',
      model: '09',
      nameAr: '09',
    },
    {
      brand: 'Lynk & Co',
      model: '900',
      nameAr: '900',
    },
    {
      brand: 'iCaur',
      model: '03T',
      nameAr: '03T',
    },
    {
      brand: 'iCaur',
      model: 'V25',
      nameAr: 'V25',
    },
    {
      brand: 'iCaur',
      model: 'V27',
      nameAr: 'V27',
    },
    {
      brand: 'Xpeng',
      model: 'GX',
      nameAr: 'GX',
    },
    {
      brand: 'Xpeng',
      model: 'P7 Plus',
      nameAr: 'P7 Plus',
    },
    {
      brand: 'Zeekr',
      model: '9X',
      nameAr: '9X',
    },
    {
      brand: 'Deepal',
      model: 'G318',
      nameAr: 'G318',
    },
    {
      brand: 'Deepal',
      model: 'S05',
      nameAr: 'S05',
    },
    {
      brand: 'Deepal',
      model: 'S07',
      nameAr: 'S07',
    },
    {
      brand: 'Polestar',
      model: '5',
      nameAr: '5',
    },
    {
      brand: 'Leapmotor',
      model: 'C10',
      nameAr: 'C10',
    },
    {
      brand: 'Rox',
      model: 'Adamas',
      nameAr: 'Adamas',
    },
    {
      brand: 'Smart',
      model: 'Smart #5',
      nameAr: 'Smart #5',
    },
    {
      brand: 'Livan',
      model: 'X6 Pro',
      nameAr: 'X6 Pro',
    },
    {
      brand: 'Livan',
      model: 'S6 Pro',
      nameAr: 'S6 Pro',
    },
  ],
  trimAdds: [
    {
      brand: 'Hyundai',
      model: 'Tucson',
      trims: ['Smart', 'Comfort', 'Premium'],
    },
    {
      brand: 'Hyundai',
      model: 'Sonata',
      trims: ['Smart', 'Comfort', 'Premium'],
    },
    {
      brand: 'Hyundai',
      model: 'Accent',
      trims: ['Comfort', 'Premium'],
    },
    {
      brand: 'Nissan',
      model: 'Magnite',
      trims: ['S', 'SV', 'SL'],
    },
    {
      brand: 'Nissan',
      model: 'Tekton',
      trims: ['S', 'SV', 'SV+', 'SL', 'SL+'],
    },
    {
      brand: 'Nissan',
      model: 'Patrol',
      trims: ['PRO-4X'],
    },
    {
      brand: 'Nissan',
      model: 'X-Trail',
      trims: ['Rock Creek'],
    },
    {
      brand: 'Nissan',
      model: 'Kicks',
      trims: ['SV+'],
    },
    {
      brand: 'Nissan',
      model: 'Altima',
      trims: ['Sport'],
    },
    {
      brand: 'Kia',
      model: 'Sonet',
      trims: ['LX', 'LX 2', 'EX'],
    },
    {
      brand: 'Kia',
      model: 'Carens',
      trims: ['GL', 'GLS', 'Top'],
    },
    {
      brand: 'Kia',
      model: 'Carnival',
      trims: ['L'],
    },
    {
      brand: 'Kia',
      model: 'Sportage',
      trims: ['GT'],
    },
    {
      brand: 'MG',
      model: 'MG 5',
      trims: ['STD', 'COM', 'LUX'],
    },
    {
      brand: 'MG',
      model: 'MG ZS',
      trims: ['Luxury'],
    },
    {
      brand: 'MG',
      model: 'MG HS',
      trims: ['Luxury'],
    },
    {
      brand: 'MG',
      model: 'MG GT',
      trims: ['Comfort', 'Luxury'],
    },
    {
      brand: 'Mitsubishi',
      model: 'Outlander',
      trims: ['Premium'],
    },
    {
      brand: 'Mitsubishi',
      model: 'Montero Sport',
      trims: ['GLS Premium'],
    },
    {
      brand: 'Mitsubishi',
      model: 'Xpander',
      trims: ['Mid Line'],
    },
    {
      brand: 'Mitsubishi',
      model: 'Eclipse Cross',
      trims: ['GLS+'],
    },
    {
      brand: 'Chevrolet',
      model: 'Captiva',
      trims: ['EV', 'PHEV', 'Premier'],
    },
    {
      brand: 'GMC',
      model: 'Yukon',
      trims: ['Elevation', 'AT4 Ultimate'],
    },
    {
      brand: 'GMC',
      model: 'Terrain',
      trims: ['Elevation'],
    },
    {
      brand: 'Honda',
      model: 'City',
      trims: ['Sport', 'LX Sport'],
    },
    {
      brand: 'Honda',
      model: 'Civic',
      trims: ['Sport'],
    },
    {
      brand: 'Honda',
      model: 'Pilot',
      trims: ['Sport'],
    },
    {
      brand: 'Changan',
      model: 'CS35',
      trims: ['CS35 Plus Smart'],
    },
    {
      brand: 'Ford',
      model: 'Explorer',
      trims: ['Active'],
    },
    {
      brand: 'Ford',
      model: 'Territory',
      trims: ['Trend'],
    },
    {
      brand: 'Lexus',
      model: 'LX',
      trims: ['LX 600 Excellence', 'LX 600 Elite', 'LX 600 VIP'],
    },
    {
      brand: 'Lexus',
      model: 'ES',
      trims: ['ES 300h'],
    },
    {
      brand: 'Suzuki',
      model: 'Swift',
      trims: ['GL', 'GLX'],
    },
    {
      brand: 'Suzuki',
      model: 'Dzire',
      trims: ['GL'],
    },
    {
      brand: 'Haval',
      model: 'H6',
      trims: ['Medium'],
    },
    {
      brand: 'Haval',
      model: 'Jolion',
      trims: ['High Deluxe'],
    },
  ],
  arabicNames: [
    {
      brand: 'Citroen',
      nameAr: 'ستروين',
    },
    {
      brand: 'Nissan',
      model: 'Silvia',
      nameAr: 'سيلفيا',
    },
    {
      brand: 'Hyundai',
      model: 'Veloster',
      nameAr: 'فيلوستر',
    },
    {
      brand: 'Hyundai',
      model: 'Grandeur',
      nameAr: 'جرانديور',
    },
    {
      brand: 'Hyundai',
      model: 'Tiburon',
      nameAr: 'تيبورون',
    },
    {
      brand: 'Ford',
      model: 'Excursion',
      nameAr: 'اكسكيرشن',
    },
    {
      brand: 'Chevrolet',
      model: 'Caprice',
      nameAr: 'كابريس',
    },
  ],
  brandDeletesIfEmpty: [],
  expected: {
    brands: 150,
    models: 1983,
    trims: 3954,
  },
};
