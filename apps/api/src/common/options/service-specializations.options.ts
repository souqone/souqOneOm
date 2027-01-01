import { ServiceType } from '@prisma/client';

export const SERVICE_SPECIALIZATIONS: Record<ServiceType, readonly string[]> = {
  MAINTENANCE: [
    'OIL_AND_FILTERS',
    'GENERAL_MECHANICS',
    'AC_REPAIR',
    'WHEEL_ALIGNMENT',
    'AUTO_ELECTRICAL',
    'PERIODIC_MAINTENANCE',
  ],
  CLEANING: [
    'STEAM_WASH',
    'INTERIOR_EXTERIOR_POLISH',
    'NANO_CERAMIC',
    'WINDOW_TINTING',
    'PPF_PROTECTION',
    'ENGINE_CLEANING',
  ],
  MODIFICATION: [
    'TUNING_AND_TURBO',
    'EXHAUST_SYSTEMS',
    'ENGINE_UPGRADES',
    'LIGHTING_MODS',
    'BODY_KIT_AND_LOWERING',
  ],
  INSPECTION: [
    'FULL_COMPUTER_DIAGNOSTICS',
    'CHASSIS_AND_BODY_CHECK',
    'PRE_PURCHASE_INSPECTION',
    'SENSOR_PROGRAMMING',
    'SYSTEM_RESET',
  ],
  BODYWORK: [
    'DENT_AND_COLLISION_REPAIR',
    'OVEN_FACTORY_PAINT',
    'CHASSIS_STRAIGHTENING',
    'PAINTLESS_DENT_REPAIR',
    'BODY_PANEL_REPLACEMENT',
  ],
  ACCESSORIES_INSTALL: [
    'ANDROID_CARPLAY_SCREENS',
    'DASHCAM_AND_360_CAMERAS',
    'AUDIO_AND_SPEAKERS',
    'AMBIENT_LIGHTING',
    'LEATHER_SEAT_UPHOLSTERY',
  ],
  KEYS_LOCKS: [
    'SMART_KEY_PROGRAMMING',
    'LASER_KEY_CUTTING',
    'CAR_LOCKOUT_UNLOCK',
    'KEY_BATTERY_REPLACEMENT',
    'IGNITION_SWITCH_REPAIR',
  ],
  TOWING: [
    'HYDRAULIC_FLATBED',
    'STANDARD_WINCH_TOW',
    'INTERCITY_TRANSPORT',
    'ROADSIDE_ASSISTANCE',
    'BATTERY_JUMP_AND_TOW',
  ],
  OTHER_SERVICE: [
    'GENERAL_SERVICES',
    'TECHNICAL_CONSULTATION',
    'CAR_DELIVERY_AND_PREP',
  ],
} as const;

export const SERVICE_SPECIALIZATION_LABELS: Record<string, string> = {
  // MAINTENANCE
  OIL_AND_FILTERS: 'تغيير زيت وفلاتر',
  GENERAL_MECHANICS: 'ميكانيكا عامة',
  AC_REPAIR: 'إصلاح تكييف',
  WHEEL_ALIGNMENT: 'ميزان أذرعة وترصيص',
  AUTO_ELECTRICAL: 'كهرباء سيارات',
  PERIODIC_MAINTENANCE: 'صيانة دورية',
  // CLEANING
  STEAM_WASH: 'غسيل بخار',
  INTERIOR_EXTERIOR_POLISH: 'تلميع داخلي وخارجي',
  NANO_CERAMIC: 'نانو سيراميك',
  WINDOW_TINTING: 'تظليل وعازل حراري',
  PPF_PROTECTION: 'حماية PPF',
  ENGINE_CLEANING: 'تنظيف محرك',
  // MODIFICATION
  TUNING_AND_TURBO: 'برمجة وتيربو',
  EXHAUST_SYSTEMS: 'أنظمة عوادم (إكزوزت)',
  ENGINE_UPGRADES: 'ترقية محركات',
  LIGHTING_MODS: 'تعديل إضاءة',
  BODY_KIT_AND_LOWERING: 'تعديل وتنزيل بدي',
  // INSPECTION
  FULL_COMPUTER_DIAGNOSTICS: 'فحص كمبيوتر شامل',
  CHASSIS_AND_BODY_CHECK: 'فحص شاسيه وبودي',
  PRE_PURCHASE_INSPECTION: 'فحص ما قبل الشراء',
  SENSOR_PROGRAMMING: 'برمجة حساسات',
  SYSTEM_RESET: 'إعادة ضبط النظام',
  // BODYWORK
  DENT_AND_COLLISION_REPAIR: 'سمكرة وتعديل صدمات',
  OVEN_FACTORY_PAINT: 'رش فرن ودهان وكالة',
  CHASSIS_STRAIGHTENING: 'سحب شاسيه',
  PAINTLESS_DENT_REPAIR: 'تعديل بدون بوية (PDR)',
  BODY_PANEL_REPLACEMENT: 'تغيير قطع بودي',
  // ACCESSORIES_INSTALL
  ANDROID_CARPLAY_SCREENS: 'شاشات أندرويد وCarPlay',
  DASHCAM_AND_360_CAMERAS: 'داش كام وكاميرات 360',
  AUDIO_AND_SPEAKERS: 'أنظمة صوت ومكبرات',
  AMBIENT_LIGHTING: 'إضاءات محيطية Ambient',
  LEATHER_SEAT_UPHOLSTERY: 'تنجيد مقاعد جلد',
  // KEYS_LOCKS
  SMART_KEY_PROGRAMMING: 'برمجة مفاتيح ذكية',
  LASER_KEY_CUTTING: 'قص مفاتيح ليزر',
  CAR_LOCKOUT_UNLOCK: 'فتح سيارات مغلقة',
  KEY_BATTERY_REPLACEMENT: 'تبديل بطاريات المفاتيح',
  IGNITION_SWITCH_REPAIR: 'إصلاح سويتش التشغيل',
  // TOWING
  HYDRAULIC_FLATBED: 'سطحة هيدروليك',
  STANDARD_WINCH_TOW: 'سطحة ونش عادي',
  INTERCITY_TRANSPORT: 'نقل بين المدن والمحافظات',
  ROADSIDE_ASSISTANCE: 'خدمة مساعدة على الطريق',
  BATTERY_JUMP_AND_TOW: 'اشتراك بطارية وسحب',
  // OTHER_SERVICE
  GENERAL_SERVICES: 'خدمات عامة',
  TECHNICAL_CONSULTATION: 'استشارات فنية',
  CAR_DELIVERY_AND_PREP: 'توصيل وتجهيز سيارات',
};

export const ALL_SERVICE_SPECIALIZATION_KEYS: readonly string[] = Object.values(
  SERVICE_SPECIALIZATIONS,
).flat();

const ALL_SERVICE_SPECIALIZATION_SET: ReadonlySet<string> = new Set(
  ALL_SERVICE_SPECIALIZATION_KEYS,
);

export function isValidServiceSpecialization(
  key: unknown,
  serviceType?: ServiceType,
): key is string {
  if (typeof key !== 'string') return false;
  if (serviceType) {
    const allowed = SERVICE_SPECIALIZATIONS[serviceType];
    return Array.isArray(allowed) && allowed.includes(key);
  }
  return ALL_SERVICE_SPECIALIZATION_SET.has(key);
}
