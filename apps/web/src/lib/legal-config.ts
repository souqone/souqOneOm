/**
 * Legal & Platform Operator Configuration
 * Centralized constants for legal pages (Privacy, Terms, Account Deletion)
 */

export const INSTAGRAM_URL = 'https://www.instagram.com/souqone.om/';

export const LEGAL_CONFIG = {
  brandName: {
    ar: 'سوق ون',
    en: 'Souqone',
  },
  supportEmail: 'support@souqoneom.com',
  websiteUrl: 'https://souqoneom.com',
  instagramUrl: INSTAGRAM_URL,
  country: {
    ar: 'سلطنة عُمان',
    en: 'Sultanate of Oman',
  },
  lastUpdated: {
    ar: '13 ديسمبر 2026',
    en: '13 December 2026',
  },
  operatorNotice: {
    ar: '«سوق ون» هو الاسم التجاري للمنصة، يملكها ويشغّلها حميد بن ناصر بن حميد الحوسني (تاجر فرد)، تحت الاسم التجاري «هامة المجد الوطنية للتجارة»، والمسجل لدى وزارة التجارة والصناعة وترويج الاستثمار في سلطنة عُمان، بموجب السجل التجاري رقم 1373251، ومقره ولاية الخابورة، محافظة شمال الباطنة، سلطنة عُمان.',
    en: 'Souqone is the trade name of the platform, owned and operated by Humaid Nasser Humaid Al Hosni (sole trader), trading as "Hama Al Majd National Trading" (Arabic: «هامة المجد الوطنية للتجارة»), registered with the Ministry of Commerce, Industry and Investment Promotion of the Sultanate of Oman under Commercial Registration No. 1373251, and based in Khabura, North Al Batinah Governorate, Sultanate of Oman.',
  },
} as const;
