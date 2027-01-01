-- TASK 1: Data cleanup migration (SQL UPDATE only, no schema or column change).
-- Runs automatically via `prisma migrate deploy` on Railway deploy so new code never meets old values.

-- 1. Remove CONVERTIBLE (and map any legacy PICKUP -> TRUCK) in listings.bodyType
UPDATE "listings"
SET "bodyType" = NULL
WHERE "bodyType" IS NOT NULL
  AND UPPER(TRIM("bodyType")) = 'CONVERTIBLE';

UPDATE "listings"
SET "bodyType" = 'TRUCK'
WHERE "bodyType" IS NOT NULL
  AND UPPER(TRIM("bodyType")) = 'PICKUP';

-- 2. Clear legacy FREE cancellationPolicy (D9: stored as NULL, never aliased to FLEXIBLE)
UPDATE "listings"
SET "cancellationPolicy" = NULL
WHERE "cancellationPolicy" IS NOT NULL
  AND UPPER(TRIM("cancellationPolicy")) = 'FREE';

-- 3. Map stored Arabic service specializations in car_services.specializations to stable English contract keys
--    (keeps already-valid English contract keys, maps all 45 Arabic labels, drops non-contract values).
WITH mapped AS (
  SELECT
    cs."id",
    COALESCE(
      ARRAY(
        SELECT DISTINCT v
        FROM (
          SELECT
            CASE TRIM(elem)
              -- MAINTENANCE
              WHEN 'تغيير زيت وفلاتر' THEN 'OIL_AND_FILTERS'
              WHEN 'ميكانيكا عامة' THEN 'GENERAL_MECHANICS'
              WHEN 'إصلاح تكييف' THEN 'AC_REPAIR'
              WHEN 'ميزان أذرعة وترصيص' THEN 'WHEEL_ALIGNMENT'
              WHEN 'كهرباء سيارات' THEN 'AUTO_ELECTRICAL'
              WHEN 'صيانة دورية' THEN 'PERIODIC_MAINTENANCE'
              -- CLEANING
              WHEN 'غسيل بخار' THEN 'STEAM_WASH'
              WHEN 'تلميع داخلي وخارجي' THEN 'INTERIOR_EXTERIOR_POLISH'
              WHEN 'نانو سيراميك' THEN 'NANO_CERAMIC'
              WHEN 'تظليل وعازل حراري' THEN 'WINDOW_TINTING'
              WHEN 'حماية PPF' THEN 'PPF_PROTECTION'
              WHEN 'تنظيف محرك' THEN 'ENGINE_CLEANING'
              -- MODIFICATION
              WHEN 'برمجة وتيربو' THEN 'TUNING_AND_TURBO'
              WHEN 'أنظمة عوادم (إكزوزت)' THEN 'EXHAUST_SYSTEMS'
              WHEN 'ترقية محركات' THEN 'ENGINE_UPGRADES'
              WHEN 'تعديل إضاءة' THEN 'LIGHTING_MODS'
              WHEN 'تعديل وتنزيل بدي' THEN 'BODY_KIT_AND_LOWERING'
              -- INSPECTION
              WHEN 'فحص كمبيوتر شامل' THEN 'FULL_COMPUTER_DIAGNOSTICS'
              WHEN 'فحص شاسيه وبودي' THEN 'CHASSIS_AND_BODY_CHECK'
              WHEN 'فحص ما قبل الشراء' THEN 'PRE_PURCHASE_INSPECTION'
              WHEN 'برمجة حساسات' THEN 'SENSOR_PROGRAMMING'
              WHEN 'إعادة ضبط النظام' THEN 'SYSTEM_RESET'
              -- BODYWORK
              WHEN 'سمكرة وتعديل صدمات' THEN 'DENT_AND_COLLISION_REPAIR'
              WHEN 'رش فرن ودهان وكالة' THEN 'OVEN_FACTORY_PAINT'
              WHEN 'سحب شاسيه' THEN 'CHASSIS_STRAIGHTENING'
              WHEN 'تعديل بدون بوية (PDR)' THEN 'PAINTLESS_DENT_REPAIR'
              WHEN 'تغيير قطع بودي' THEN 'BODY_PANEL_REPLACEMENT'
              -- ACCESSORIES_INSTALL
              WHEN 'شاشات أندرويد وCarPlay' THEN 'ANDROID_CARPLAY_SCREENS'
              WHEN 'داش كام وكاميرات 360' THEN 'DASHCAM_AND_360_CAMERAS'
              WHEN 'أنظمة صوت ومكبرات' THEN 'AUDIO_AND_SPEAKERS'
              WHEN 'إضاءات محيطية Ambient' THEN 'AMBIENT_LIGHTING'
              WHEN 'تنجيد مقاعد جلد' THEN 'LEATHER_SEAT_UPHOLSTERY'
              -- KEYS_LOCKS
              WHEN 'برمجة مفاتيح ذكية' THEN 'SMART_KEY_PROGRAMMING'
              WHEN 'قص مفاتيح ليزر' THEN 'LASER_KEY_CUTTING'
              WHEN 'فتح سيارات مغلقة' THEN 'CAR_LOCKOUT_UNLOCK'
              WHEN 'تبديل بطاريات المفاتيح' THEN 'KEY_BATTERY_REPLACEMENT'
              WHEN 'إصلاح سويتش التشغيل' THEN 'IGNITION_SWITCH_REPAIR'
              -- TOWING
              WHEN 'سطحة هيدروليك' THEN 'HYDRAULIC_FLATBED'
              WHEN 'سطحة ونش عادي' THEN 'STANDARD_WINCH_TOW'
              WHEN 'نقل بين المدن والمحافظات' THEN 'INTERCITY_TRANSPORT'
              WHEN 'خدمة مساعدة على الطريق' THEN 'ROADSIDE_ASSISTANCE'
              WHEN 'اشتراك بطارية وسحب' THEN 'BATTERY_JUMP_AND_TOW'
              -- OTHER_SERVICE
              WHEN 'خدمات عامة' THEN 'GENERAL_SERVICES'
              WHEN 'استشارات فنية' THEN 'TECHNICAL_CONSULTATION'
              WHEN 'توصيل وتجهيز سيارات' THEN 'CAR_DELIVERY_AND_PREP'
              -- Already-canonical English contract keys
              WHEN 'OIL_AND_FILTERS' THEN 'OIL_AND_FILTERS'
              WHEN 'GENERAL_MECHANICS' THEN 'GENERAL_MECHANICS'
              WHEN 'AC_REPAIR' THEN 'AC_REPAIR'
              WHEN 'WHEEL_ALIGNMENT' THEN 'WHEEL_ALIGNMENT'
              WHEN 'AUTO_ELECTRICAL' THEN 'AUTO_ELECTRICAL'
              WHEN 'PERIODIC_MAINTENANCE' THEN 'PERIODIC_MAINTENANCE'
              WHEN 'STEAM_WASH' THEN 'STEAM_WASH'
              WHEN 'INTERIOR_EXTERIOR_POLISH' THEN 'INTERIOR_EXTERIOR_POLISH'
              WHEN 'NANO_CERAMIC' THEN 'NANO_CERAMIC'
              WHEN 'WINDOW_TINTING' THEN 'WINDOW_TINTING'
              WHEN 'PPF_PROTECTION' THEN 'PPF_PROTECTION'
              WHEN 'ENGINE_CLEANING' THEN 'ENGINE_CLEANING'
              WHEN 'TUNING_AND_TURBO' THEN 'TUNING_AND_TURBO'
              WHEN 'EXHAUST_SYSTEMS' THEN 'EXHAUST_SYSTEMS'
              WHEN 'ENGINE_UPGRADES' THEN 'ENGINE_UPGRADES'
              WHEN 'LIGHTING_MODS' THEN 'LIGHTING_MODS'
              WHEN 'BODY_KIT_AND_LOWERING' THEN 'BODY_KIT_AND_LOWERING'
              WHEN 'FULL_COMPUTER_DIAGNOSTICS' THEN 'FULL_COMPUTER_DIAGNOSTICS'
              WHEN 'CHASSIS_AND_BODY_CHECK' THEN 'CHASSIS_AND_BODY_CHECK'
              WHEN 'PRE_PURCHASE_INSPECTION' THEN 'PRE_PURCHASE_INSPECTION'
              WHEN 'SENSOR_PROGRAMMING' THEN 'SENSOR_PROGRAMMING'
              WHEN 'SYSTEM_RESET' THEN 'SYSTEM_RESET'
              WHEN 'DENT_AND_COLLISION_REPAIR' THEN 'DENT_AND_COLLISION_REPAIR'
              WHEN 'OVEN_FACTORY_PAINT' THEN 'OVEN_FACTORY_PAINT'
              WHEN 'CHASSIS_STRAIGHTENING' THEN 'CHASSIS_STRAIGHTENING'
              WHEN 'PAINTLESS_DENT_REPAIR' THEN 'PAINTLESS_DENT_REPAIR'
              WHEN 'BODY_PANEL_REPLACEMENT' THEN 'BODY_PANEL_REPLACEMENT'
              WHEN 'ANDROID_CARPLAY_SCREENS' THEN 'ANDROID_CARPLAY_SCREENS'
              WHEN 'DASHCAM_AND_360_CAMERAS' THEN 'DASHCAM_AND_360_CAMERAS'
              WHEN 'AUDIO_AND_SPEAKERS' THEN 'AUDIO_AND_SPEAKERS'
              WHEN 'AMBIENT_LIGHTING' THEN 'AMBIENT_LIGHTING'
              WHEN 'LEATHER_SEAT_UPHOLSTERY' THEN 'LEATHER_SEAT_UPHOLSTERY'
              WHEN 'SMART_KEY_PROGRAMMING' THEN 'SMART_KEY_PROGRAMMING'
              WHEN 'LASER_KEY_CUTTING' THEN 'LASER_KEY_CUTTING'
              WHEN 'CAR_LOCKOUT_UNLOCK' THEN 'CAR_LOCKOUT_UNLOCK'
              WHEN 'KEY_BATTERY_REPLACEMENT' THEN 'KEY_BATTERY_REPLACEMENT'
              WHEN 'IGNITION_SWITCH_REPAIR' THEN 'IGNITION_SWITCH_REPAIR'
              WHEN 'HYDRAULIC_FLATBED' THEN 'HYDRAULIC_FLATBED'
              WHEN 'STANDARD_WINCH_TOW' THEN 'STANDARD_WINCH_TOW'
              WHEN 'INTERCITY_TRANSPORT' THEN 'INTERCITY_TRANSPORT'
              WHEN 'ROADSIDE_ASSISTANCE' THEN 'ROADSIDE_ASSISTANCE'
              WHEN 'BATTERY_JUMP_AND_TOW' THEN 'BATTERY_JUMP_AND_TOW'
              WHEN 'GENERAL_SERVICES' THEN 'GENERAL_SERVICES'
              WHEN 'TECHNICAL_CONSULTATION' THEN 'TECHNICAL_CONSULTATION'
              WHEN 'CAR_DELIVERY_AND_PREP' THEN 'CAR_DELIVERY_AND_PREP'
              ELSE NULL
            END AS v
          FROM unnest(cs."specializations") AS elem
        ) s
        WHERE v IS NOT NULL
      ),
      ARRAY[]::TEXT[]
    ) AS next_specs
  FROM "car_services" cs
  WHERE array_length(cs."specializations", 1) > 0
)
UPDATE "car_services" cs
SET "specializations" = mapped.next_specs
FROM mapped
WHERE cs."id" = mapped."id"
  AND cs."specializations" IS DISTINCT FROM mapped.next_specs;
