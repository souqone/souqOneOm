import {
  IsString, IsOptional, IsEnum, IsIn, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsDateString, IsPositive, Max
} from 'class-validator';
import { Type } from 'class-transformer';
import { EquipmentType, ItemCondition, ListingStatus, ListingType } from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { MAX_INT, MaxEntryLength } from '../../common/validation/column-limits';
import { IsOmittable, MAX_PRICE } from '../../common/validation/column-rules';
import { CreateEquipmentListingDto } from './create-equipment-listing.dto';
import { PartialType, PickType } from '@nestjs/swagger';

export class UpdateEquipmentListingDto extends PartialType(PickType(CreateEquipmentListingDto, ['images'] as const), {
  skipNullProperties: false,
}) {
  /** Optimistic-concurrency token: the `version` the client last read. Mismatch -> 409. Optional for backward compatibility with existing mobile clients. */
  @IsOptional()
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version?: number;

  @IsOmittable() 
  @IsString() 
  @MaxLength(100, { message: 'العنوان يجب ألا يتجاوز 100 حرف' })
  @MinLength(5, { message: 'العنوان يجب أن يكون 5 أحرف على الأقل' })
  title?: string;

  @IsOmittable() 
  @IsString() 
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description?: string;

  @IsOmittable() 
  @IsEnum(EquipmentType, { message: 'نوع المعدة غير صالح' })
  equipmentType?: EquipmentType;

  @IsOmittable() 
  @IsIn(DEAL_TYPE_BY_SECTION.equipment, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType?: ListingType;

  @IsOptional()
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  make?: string | null;

  @IsOptional()
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  model?: string | null;

  @IsOptional()
  @IsInt() 
  @Min(MIN_LISTING_YEAR_BY_SECTION.equipment, { message: minListingYearMessage('equipment') })
  @IsListingYear()
  year?: number | null;

  @IsOmittable()
  @IsEnum(ItemCondition, { message: 'حالة المعدة غير صالحة' })
  condition?: ItemCondition;

  @IsOptional() @IsString() @MaxLength(50)
  capacity?: string | null;

  @IsOptional() @IsString() @MaxLength(50)
  power?: string | null;

  @IsOptional() @IsString() @MaxLength(50)
  weight?: string | null;

  @IsOptional() @IsInt() @Min(0)
  @Max(MAX_INT)
  hoursUsed?: number | null;

  @IsOmittable() @IsArray() @IsString({ each: true })
  @MaxEntryLength('المميزات')
  features?: string[];

  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  price?: number | null;

  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  dailyPrice?: number | null;

  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  monthlyPrice?: number | null;

  @IsOmittable() @IsString()
  currency?: string;

  @IsOmittable() @IsBoolean()
  isPriceNegotiable?: boolean;

  @IsOmittable() @IsBoolean()
  withOperator?: boolean;

  @IsOmittable() @IsBoolean()
  deliveryAvailable?: boolean;

  // ── حقول WANTED ──
  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  budgetMin?: number | null;

  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  budgetMax?: number | null;

  @IsOptional() @IsString() @MaxLength(50)
  rentalDuration?: string | null;

  @IsOptional() @IsDateString()
  startDate?: string | null;

  @IsOptional() @IsDateString()
  endDate?: string | null;

  @IsOptional()
  @IsInt() 
  @Min(1)
  @Max(MAX_INT)
  quantity?: number | null;

  @IsOptional() @IsString()
  @MaxLength(200, { message: 'تفاصيل الموقع يجب ألا تتجاوز 200 حرف' })
  siteDetails?: string | null;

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

  @IsOptional() @IsNumber()
  latitude?: number | null;

  @IsOptional() @IsNumber()
  longitude?: number | null;

  /** @deprecated Read from user profile phone instead */
  @IsOptional() @IsString()
  contactPhone?: string;

  /** @deprecated Managed via whatsappEnabled flag */
  @IsOptional() @IsString()
  whatsapp?: string;

  @IsOmittable() @IsBoolean()
  whatsappEnabled?: boolean;

  // ── Status (validated by state machine in service) ──
  @IsOmittable()
  @IsEnum(ListingStatus)
  status?: ListingStatus;
}
