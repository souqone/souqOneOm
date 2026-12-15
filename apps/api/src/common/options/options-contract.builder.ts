import {
  BusListingType,
  EquipmentListingType,
  EquipmentType,
  FuelType,
  ItemCondition,
  ListingType,
  OperatorType,
  PartCategory,
  PartCondition,
  ServiceType,
  Transmission,
} from '@prisma/client';
import { BODY_TYPES, BodyType } from './body-type.options';
import {
  CANCELLATION_POLICIES,
  CancellationPolicy,
} from './cancellation-policy.options';
import { DRIVE_TYPES, DriveType } from './drive-type.options';
import { EQUIPMENT_MAKES } from './equipment-make.options';
import { SERVICE_SPECIALIZATIONS } from './service-specializations.options';

export interface OptionsContract {
  bodyType: BodyType[];
  busListingType: BusListingType[];
  cancellationPolicy: CancellationPolicy[];
  driveType: DriveType[];
  equipmentListingType: EquipmentListingType[];
  equipmentMake: string[];
  equipmentType: EquipmentType[];
  fuelType: FuelType[];
  itemCondition: ItemCondition[];
  listingType: ListingType[];
  operatorType: OperatorType[];
  partCategory: PartCategory[];
  partCondition: PartCondition[];
  serviceSpecializations: Record<ServiceType, string[]>;
  transmission: Transmission[];
  version: 1;
}

function sortRecordKeys<V>(record: Record<string, readonly V[]>): Record<string, V[]> {
  const sorted: Record<string, V[]> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = [...record[key]];
  }
  return sorted;
}

/**
 * Builds the canonical options contract with sorted object keys and
 * option arrays preserved in their declared order.
 */
export function buildOptionsContract(): OptionsContract {
  return {
    bodyType: [...BODY_TYPES],
    busListingType: Object.values(BusListingType),
    cancellationPolicy: [...CANCELLATION_POLICIES],
    driveType: [...DRIVE_TYPES],
    equipmentListingType: Object.values(EquipmentListingType),
    equipmentMake: EQUIPMENT_MAKES.map((m) => m.key),
    equipmentType: Object.values(EquipmentType),
    fuelType: Object.values(FuelType),
    itemCondition: Object.values(ItemCondition),
    listingType: Object.values(ListingType),
    operatorType: Object.values(OperatorType),
    partCategory: Object.values(PartCategory),
    partCondition: Object.values(PartCondition),
    serviceSpecializations: sortRecordKeys(SERVICE_SPECIALIZATIONS) as Record<
      ServiceType,
      string[]
    >,
    transmission: Object.values(Transmission),
    version: 1,
  };
}
