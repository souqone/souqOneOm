import { IsInt, IsString, IsEnum, IsOptional, IsNumber, IsArray,
  IsBoolean, IsIn, Min, MaxLength, MinLength, IsDateString, IsPositive } from 'class-validator';
import { Type } from 'class-transformer';
import {
  BusType, ContractType,
  FuelType, ItemCondition, ListingStatus, ListingType, Transmission,
} from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';

export class UpdateBusListingDto {
  /** Optimistic-concurrency token: the `version` the client last read. Mismatch -> 409. */
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'العنوان يجب ألا يتجاوز 200 حرف' })
  @MinLength(3, { message: 'العنوان يجب أن يكون 3 أحرف على الأقل' })
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description?: string;

  @IsOptional()
  @IsIn(DEAL_TYPE_BY_SECTION.buses, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType?: ListingType;

  @IsOptional()
  @IsBoolean()
  hasContract?: boolean;

  @IsOptional()
  @IsEnum(BusType)
  busType?: BusType;

  @IsOptional()
  @IsString()
  make?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  manufacturerId?: string;

  @IsOptional()
  @IsString()
  modelId?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(MIN_LISTING_YEAR_BY_SECTION.buses, { message: minListingYearMessage('buses') })
  @IsListingYear()
  year?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(1)
  capacity?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  mileage?: number;

  @IsOptional()
  @IsEnum(FuelType)
  fuelType?: FuelType;

  @IsOptional()
  @IsEnum(Transmission)
  transmission?: Transmission;

  @IsOptional()
  @IsEnum(ItemCondition)
  condition?: ItemCondition;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  features?: string[];

  @IsOptional()
  @IsString()
  plateNumber?: string;

  // ── Sale ──
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  price?: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsBoolean()
  isPriceNegotiable?: boolean;

  // ── Contract (hasContract = true) ──
  @IsOptional()
  @IsEnum(ContractType)
  contractType?: ContractType;

  @IsOptional()
  @IsString()
  contractClient?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  contractMonthly?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(1)
  contractDuration?: number;

  @IsOptional()
  @IsDateString()
  contractExpiry?: string;

  // ── Rental (سعر استرشادي) ──
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  dailyPrice?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  monthlyPrice?: number;

  @IsOptional()
  @IsBoolean()
  withDriver?: boolean;

  // ── Location ──
  @IsOptional()
  @IsInt()
  @IsPositive()
  governorateId?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  wilayaId?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  latitude?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  longitude?: number;

  @IsOptional()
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
  @IsOptional()
  @IsEnum(ListingStatus)
  status?: ListingStatus;
}
