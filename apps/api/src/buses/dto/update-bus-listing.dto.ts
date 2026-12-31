import { IsInt, IsString, IsEnum, IsOptional, IsNumber, IsArray,
  IsBoolean, IsIn, Min, MaxLength, MinLength, IsDateString, IsPositive, Max
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  BusType, ContractType,
  FuelType, ItemCondition, ListingStatus, ListingType, Transmission,
} from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { MAX_INT, MaxTextLength, TEXT_LIMITS, MaxEntryLength } from '../../common/validation/column-limits';
import { IsOmittable, MAX_PRICE } from '../../common/validation/column-rules';
import { CreateBusListingDto } from './create-bus-listing.dto';
import { PartialType, PickType } from '@nestjs/swagger';

export class UpdateBusListingDto extends PartialType(PickType(CreateBusListingDto, ['images'] as const), {
  skipNullProperties: false,
}) {
  /** Optimistic-concurrency token: the `version` the client last read. Mismatch -> 409. */
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version!: number;

  @IsOmittable()
  @IsString()
  @MaxLength(200, { message: 'العنوان يجب ألا يتجاوز 200 حرف' })
  @MinLength(3, { message: 'العنوان يجب أن يكون 3 أحرف على الأقل' })
  title?: string;

  @IsOmittable()
  @IsString()
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description?: string;

  @IsOmittable()
  @IsIn(DEAL_TYPE_BY_SECTION.buses, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType?: ListingType;

  @IsOmittable()
  @IsBoolean()
  hasContract?: boolean;

  @IsOmittable()
  @IsEnum(BusType)
  busType?: BusType;

  @IsOmittable()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.vehicleName, 'اسم الماركة')
  make?: string;

  @IsOmittable()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.vehicleName, 'اسم الموديل')
  model?: string;

  @IsOptional()
  @IsString()
  manufacturerId?: string | null;

  @IsOptional()
  @IsString()
  modelId?: string | null;

  @IsOmittable()
  @IsNumber()
  @Type(() => Number)
  @Min(MIN_LISTING_YEAR_BY_SECTION.buses, { message: minListingYearMessage('buses') })
  @IsListingYear()
  year?: number;

  @IsOmittable()
  @IsInt()
  @Type(() => Number)
  @Min(1)
  @Max(MAX_INT)
  capacity?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_INT)
  mileage?: number | null;

  @IsOptional()
  @IsEnum(FuelType)
  fuelType?: FuelType | null;

  @IsOptional()
  @IsEnum(Transmission)
  transmission?: Transmission | null;

  @IsOmittable()
  @IsEnum(ItemCondition)
  condition?: ItemCondition;

  @IsOmittable()
  @IsArray()
  @IsString({ each: true })
  @MaxEntryLength('المميزات')
  features?: string[];

  @IsOptional()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.plateNumber, 'رقم اللوحة')
  plateNumber?: string | null;

  // ── Sale ──
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  price?: number | null;

  @IsOmittable()
  @IsString()
  currency?: string;

  @IsOmittable()
  @IsBoolean()
  isPriceNegotiable?: boolean;

  // ── Contract (hasContract = true) ──
  @IsOptional()
  @IsEnum(ContractType)
  contractType?: ContractType | null;

  @IsOptional()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.contractClient, 'اسم الجهة المتعاقد معها')
  contractClient?: string | null;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  contractMonthly?: number | null;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(1)
  @Max(MAX_INT)
  contractDuration?: number | null;

  @IsOptional()
  @IsDateString()
  contractExpiry?: string | null;

  // ── Rental (سعر استرشادي) ──
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  dailyPrice?: number | null;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  monthlyPrice?: number | null;

  @IsOmittable()
  @IsBoolean()
  withDriver?: boolean;

  // ── Location ──
  @IsOptional()
  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  governorateId?: number | null;

  @IsOptional()
  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  wilayaId?: number | null;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  longitude?: number | null;

  @IsOmittable()
  @IsBoolean()
  whatsappEnabled?: boolean;

  /** @deprecated accepted from legacy clients, silently discarded — do not persist */
  @IsOptional()
  @IsString()
  contactPhone?: string;

  /** @deprecated accepted from legacy clients, silently discarded — do not persist */
  @IsOptional()
  @IsString()
  whatsapp?: string;

  // ── Status (validated by state machine in service) ──
  @IsOmittable()
  @IsEnum(ListingStatus)
  status?: ListingStatus;
}
