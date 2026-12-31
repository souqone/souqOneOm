import { IsInt, IsString, IsEnum, IsOptional, IsNumber, IsArray,
  IsBoolean, IsIn, Min, MaxLength, MinLength, IsDateString, IsPositive, ArrayMinSize, ArrayMaxSize, Max
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  BusType, ContractType,
  FuelType, ItemCondition, ListingType, Transmission,
} from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MAX_IMAGES_BY_SECTION, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxTextLength, TEXT_LIMITS, MaxEntryLength } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';
import { IsOperationId } from '../../common/save-operation/operation-id.decorator';

export class CreateBusListingDto {
  @IsOperationId()
  operationId?: string;

  @IsString()
  @MaxLength(200, { message: 'العنوان يجب ألا يتجاوز 200 حرف' })
  @MinLength(3, { message: 'العنوان يجب أن يكون 3 أحرف على الأقل' })
  title!: string;

  @IsString()
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description!: string;

  @IsIn(DEAL_TYPE_BY_SECTION.buses, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType!: ListingType;

  @IsOptional()
  @IsBoolean()
  hasContract?: boolean;

  @IsEnum(BusType)
  busType!: BusType;

  @IsString()
  @MaxTextLength(TEXT_LIMITS.vehicleName, 'اسم الماركة')
  make!: string;

  @IsString()
  @MaxTextLength(TEXT_LIMITS.vehicleName, 'اسم الموديل')
  model!: string;

  @IsOptional()
  @IsString()
  manufacturerId?: string;

  @IsOptional()
  @IsString()
  modelId?: string;

  @IsNumber()
  @Type(() => Number)
  @Min(MIN_LISTING_YEAR_BY_SECTION.buses, { message: minListingYearMessage('buses') })
  @IsListingYear()
  year!: number;

  @IsInt()
  @Type(() => Number)
  @Min(1)
  @Max(MAX_INT)
  capacity!: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_INT)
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
  @MaxEntryLength('المميزات')
  features?: string[];

  @IsOptional()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.plateNumber, 'رقم اللوحة')
  plateNumber?: string;

  // ── Sale ──
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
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
  @MaxTextLength(TEXT_LIMITS.contractClient, 'اسم الجهة المتعاقد معها')
  contractClient?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  contractMonthly?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(1)
  @Max(MAX_INT)
  contractDuration?: number;

  @IsOptional()
  @IsDateString()
  contractExpiry?: string;

  // ── Rental (سعر استرشادي) ──
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  dailyPrice?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(MAX_PRICE)
  monthlyPrice?: number;

  @IsOptional()
  @IsBoolean()
  withDriver?: boolean;

  // ── Location ──
  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  governorateId!: number;

  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  wilayaId!: number;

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

  @IsArray({ message: 'الصور يجب أن تكون قائمة' })
  @ArrayMinSize(1, { message: 'يجب إضافة صورة واحدة على الأقل' })
  @ArrayMaxSize(MAX_IMAGES_BY_SECTION.buses, { message: `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.buses} صور` })
  @IsString({ each: true, message: 'رابط الصورة يجب أن يكون نصاً' })
  @IsTrustedImageUrl({ each: true })
  images!: string[];
}
