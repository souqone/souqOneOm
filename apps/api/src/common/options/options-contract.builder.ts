import {
  BusListingType,
  BusType,
  EquipmentListingType,
  EquipmentType,
  FuelType,
  ItemCondition,
  ListingType,
  OperatorType,
  PartCategory,
  PartCondition,
  ProviderType,
  ServiceType,
  Transmission,
} from '@prisma/client';
import { BODY_TYPE_LABELS, BODY_TYPES, BodyType } from './body-type.options';
import {
  CANCELLATION_POLICIES,
  CANCELLATION_POLICY_LABELS,
  CancellationPolicy,
} from './cancellation-policy.options';
import { DRIVE_TYPE_LABELS, DRIVE_TYPES, DriveType } from './drive-type.options';
import {
  EQUIPMENT_MAKE_KEYS,
  EQUIPMENT_MAKE_LABELS,
  EquipmentMakeKey,
} from './equipment-make.options';
import {
  SERVICE_SPECIALIZATION_LABELS,
  SERVICE_SPECIALIZATIONS,
} from './service-specializations.options';

const BUS_LISTING_TYPE_LABELS: Record<BusListingType, string> = {
  BUS_SALE: 'للبيع',
  BUS_SALE_WITH_CONTRACT: 'بيع مع عقد تشغيل',
  BUS_RENT: 'تأجير',
};

const BUS_TYPE_LABELS: Record<BusType, string> = {
  MINI_BUS: 'ميني باص',
  MEDIUM_BUS: 'حافلة متوسطة',
  LARGE_BUS: 'حافلة كبيرة',
  COASTER: 'كوستر',
  SCHOOL_BUS: 'حافلة مدرسية',
};

const EQUIPMENT_LISTING_TYPE_LABELS: Record<EquipmentListingType, string> = {
  EQUIPMENT_SALE: 'معدة للبيع',
  EQUIPMENT_RENT: 'معدة للإيجار',
  EQUIPMENT_WANTED: 'مطلوب معدة',
};

const EQUIPMENT_TYPE_LABELS: Record<EquipmentType, string> = {
  EXCAVATOR: 'حفار',
  CRANE: 'رافعة / كرين',
  LOADER: 'لودر / شيول',
  BULLDOZER: 'بلدوزر / جرافة',
  FORKLIFT: 'رافعة شوكية',
  CONCRETE_MIXER: 'خلاطة خرسانة',
  GENERATOR: 'مولد كهرباء',
  COMPRESSOR: 'كمبروسر / ضاغط',
  SCAFFOLDING: 'سقالات ومعدات موقع',
  WELDING_MACHINE: 'ماكينة لحام',
  TRUCK: 'شاحنة نقل',
  DUMP_TRUCK: 'شاحنة تفريغ (قلاب)',
  WATER_TANKER: 'صهريج مياه',
  LIGHT_EQUIPMENT: 'معدات خفيفة',
  OTHER_EQUIPMENT: 'معدات أخرى',
};

const FUEL_TYPE_LABELS: Record<FuelType, string> = {
  PETROL: 'بترول',
  DIESEL: 'ديزل',
  HYBRID: 'هجين',
  ELECTRIC: 'كهربائي',
};

const ITEM_CONDITION_LABELS: Record<ItemCondition, string> = {
  NEW: 'جديد',
  USED: 'مستعمل',
  LIKE_NEW: 'شبه جديد',
  GOOD: 'جيد',
  FAIR: 'مقبول',
  POOR: 'للصيانة أو قطع غيار',
};

const LISTING_TYPE_LABELS: Record<ListingType, string> = {
  SALE: 'للبيع',
  RENTAL: 'للإيجار',
  WANTED: 'مطلوب',
};

const OPERATOR_TYPE_LABELS: Record<OperatorType, string> = {
  DRIVER: 'سائق مهني / شاحنات',
  OPERATOR: 'مشغل معدات ثقيلة',
  TECHNICIAN: 'فني معدات وآليات',
  MAINTENANCE: 'فني صيانة وهيدروليك',
};

const PART_CATEGORY_LABELS: Record<PartCategory, string> = {
  ENGINE: 'محرك وملحقاته',
  BODY: 'الهيكل والبودي',
  ELECTRICAL: 'كهرباء وإلكترونيات',
  SUSPENSION: 'مساعدات ونظام تعليق',
  BRAKES: 'فرامل ومكابح',
  INTERIOR: 'مقصورة وداخلية',
  TIRES: 'إطارات وجنوط',
  BATTERIES: 'بطاريات',
  OILS: 'زيوت وفلاتر',
  ACCESSORIES: 'إكسسوارات وزينة',
  OTHER: 'أخرى',
};

const PART_CONDITION_LABELS: Record<PartCondition, string> = {
  NEW: 'جديد',
  USED: 'مستعمل',
  REFURBISHED: 'مجدد / فحص',
};

const PROVIDER_TYPE_LABELS: Record<ProviderType, string> = {
  WORKSHOP: 'ورشة / كراج',
  INDIVIDUAL: 'فني مستقل',
  MOBILE: 'خدمة متنقلة',
  COMPANY: 'مركز خدمة معتمد / شركة',
};

const SERVICE_TYPE_LABELS: Record<ServiceType, string> = {
  MAINTENANCE: 'صيانة وميكانيكا',
  CLEANING: 'غسيل وتلميع ونانو',
  MODIFICATION: 'تعديل وتزويد',
  INSPECTION: 'فحص وبرمجة كمبيوتر',
  BODYWORK: 'سمكرة ودهان وتعديل صدمات',
  ACCESSORIES_INSTALL: 'تركيب شاشات وإكسسوارات',
  KEYS_LOCKS: 'قص وبرمجة مفاتيح',
  TOWING: 'سطحات ونقل سيارات',
  OTHER_SERVICE: 'خدمات أخرى',
};

const TRANSMISSION_LABELS: Record<Transmission, string> = {
  AUTOMATIC: 'أوتوماتيك',
  MANUAL: 'عادي',
};

export interface OptionsContractLabels {
  bodyType: Record<BodyType, string>;
  busListingType: Record<BusListingType, string>;
  busType: Record<BusType, string>;
  cancellationPolicy: Record<CancellationPolicy, string>;
  driveType: Record<DriveType, string>;
  equipmentListingType: Record<EquipmentListingType, string>;
  equipmentMake: Record<EquipmentMakeKey, string>;
  equipmentType: Record<EquipmentType, string>;
  fuelType: Record<FuelType, string>;
  itemCondition: Record<ItemCondition, string>;
  listingType: Record<ListingType, string>;
  operatorType: Record<OperatorType, string>;
  partCategory: Record<PartCategory, string>;
  partCondition: Record<PartCondition, string>;
  providerType: Record<ProviderType, string>;
  serviceSpecializations: Record<string, string>;
  serviceType: Record<ServiceType, string>;
  transmission: Record<Transmission, string>;
}

export interface OptionsContract {
  bodyType: BodyType[];
  busListingType: BusListingType[];
  busType: BusType[];
  cancellationPolicy: CancellationPolicy[];
  driveType: DriveType[];
  equipmentListingType: EquipmentListingType[];
  equipmentMake: EquipmentMakeKey[];
  equipmentType: EquipmentType[];
  fuelType: FuelType[];
  itemCondition: ItemCondition[];
  labels: OptionsContractLabels;
  listingType: ListingType[];
  operatorType: OperatorType[];
  partCategory: PartCategory[];
  partCondition: PartCondition[];
  providerType: ProviderType[];
  serviceSpecializations: Record<ServiceType, string[]>;
  serviceType: ServiceType[];
  transmission: Transmission[];
  version: 2;
}

function sortRecordKeys<V>(record: Record<string, readonly V[]>): Record<string, V[]> {
  const sorted: Record<string, V[]> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = [...record[key]];
  }
  return sorted;
}

function sortStringRecord<K extends string>(record: Record<K, string>): Record<K, string> {
  const sorted = {} as Record<K, string>;
  for (const key of (Object.keys(record) as K[]).sort()) {
    sorted[key] = record[key];
  }
  return sorted;
}

/**
 * Builds the canonical options contract (v2) with sorted object keys,
 * option arrays preserved in declared order, and Arabic labels for every key.
 */
export function buildOptionsContract(): OptionsContract {
  return {
    bodyType: [...BODY_TYPES],
    busListingType: Object.values(BusListingType),
    busType: Object.values(BusType),
    cancellationPolicy: [...CANCELLATION_POLICIES],
    driveType: [...DRIVE_TYPES],
    equipmentListingType: Object.values(EquipmentListingType),
    equipmentMake: [...EQUIPMENT_MAKE_KEYS],
    equipmentType: Object.values(EquipmentType),
    fuelType: Object.values(FuelType),
    itemCondition: Object.values(ItemCondition),
    labels: {
      bodyType: sortStringRecord(BODY_TYPE_LABELS),
      busListingType: sortStringRecord(BUS_LISTING_TYPE_LABELS),
      busType: sortStringRecord(BUS_TYPE_LABELS),
      cancellationPolicy: sortStringRecord(CANCELLATION_POLICY_LABELS),
      driveType: sortStringRecord(DRIVE_TYPE_LABELS),
      equipmentListingType: sortStringRecord(EQUIPMENT_LISTING_TYPE_LABELS),
      equipmentMake: sortStringRecord(EQUIPMENT_MAKE_LABELS),
      equipmentType: sortStringRecord(EQUIPMENT_TYPE_LABELS),
      fuelType: sortStringRecord(FUEL_TYPE_LABELS),
      itemCondition: sortStringRecord(ITEM_CONDITION_LABELS),
      listingType: sortStringRecord(LISTING_TYPE_LABELS),
      operatorType: sortStringRecord(OPERATOR_TYPE_LABELS),
      partCategory: sortStringRecord(PART_CATEGORY_LABELS),
      partCondition: sortStringRecord(PART_CONDITION_LABELS),
      providerType: sortStringRecord(PROVIDER_TYPE_LABELS),
      serviceSpecializations: sortStringRecord(SERVICE_SPECIALIZATION_LABELS),
      serviceType: sortStringRecord(SERVICE_TYPE_LABELS),
      transmission: sortStringRecord(TRANSMISSION_LABELS),
    },
    listingType: Object.values(ListingType),
    operatorType: Object.values(OperatorType),
    partCategory: Object.values(PartCategory),
    partCondition: Object.values(PartCondition),
    providerType: Object.values(ProviderType),
    serviceSpecializations: sortRecordKeys(SERVICE_SPECIALIZATIONS) as Record<
      ServiceType,
      string[]
    >,
    serviceType: Object.values(ServiceType),
    transmission: Object.values(Transmission),
    version: 2,
  };
}
