import {
  IsString, IsOptional, IsEnum, IsIn, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsDateString, IsPositive
} from 'class-validator';
import { Type } from 'class-transformer';
import { EquipmentType, ItemCondition, ListingStatus, ListingType } from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';

export class UpdateEquipmentListingDto {
  /** Optimistic-concurrency token: the `version` the client last read. Mismatch -> 409. Optional for backward compatibility with existing mobile clients. */
  @IsOptional()
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version?: number;

  @IsOptional() 
  @IsString() 
  @MaxLength(100, { message: 'العنوان يجب ألا يتجاوز 100 حرف' })
  @MinLength(5, { message: 'العنوان يجب أن يكون 5 أحرف على الأقل' })
  title?: string;

  @IsOptional() 
  @IsString() 
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description?: string;

  @IsOptional() 
  @IsEnum(EquipmentType, { message: 'نوع المعدة غير صالح' })
  equipmentType?: EquipmentType;

  @IsOptional() 
  @IsIn(DEAL_TYPE_BY_SECTION.equipment, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType?: ListingType;

  @IsOptional()
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  make?: string;

  @IsOptional()
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  model?: string;

  @IsOptional()
  @IsInt() 
  @Min(MIN_LISTING_YEAR_BY_SECTION.equipment, { message: minListingYearMessage('equipment') })
  @IsListingYear()
  year?: number;

  @IsOptional()
  @IsEnum(ItemCondition, { message: 'حالة المعدة غير صالحة' })
  condition?: ItemCondition;

  @IsOptional() @IsString() @MaxLength(50)
  capacity?: string;

  @IsOptional() @IsString() @MaxLength(50)
  power?: string;

  @IsOptional() @IsString() @MaxLength(50)
  weight?: string;

  @IsOptional() @IsInt() @Min(0)
  hoursUsed?: number;

  @IsOptional() @IsArray() @IsString({ each: true })
  features?: string[];

  @IsOptional()
  @IsNumber() 
  @Min(1)
  price?: number;

  @IsOptional()
  @IsNumber() 
  @Min(1)
  dailyPrice?: number;

  @IsOptional()
  @IsNumber() 
  @Min(1)
  monthlyPrice?: number;

  @IsOptional() @IsString()
  currency?: string;

  @IsOptional() @IsBoolean()
  isPriceNegotiable?: boolean;

  @IsOptional() @IsBoolean()
  withOperator?: boolean;

  @IsOptional() @IsBoolean()
  deliveryAvailable?: boolean;

  // ── حقول WANTED ──
  @IsOptional()
  @IsNumber() 
  @Min(1)
  budgetMin?: number;

  @IsOptional()
  @IsNumber() 
  @Min(1)
  budgetMax?: number;

  @IsOptional() @IsString() @MaxLength(50)
  rentalDuration?: string;

  @IsOptional() @IsDateString()
  startDate?: string;

  @IsOptional() @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsInt() 
  @Min(1)
  quantity?: number;

  @IsOptional() @IsString()
  siteDetails?: string;

  @IsOptional()
  @IsInt()
  @IsPositive()
  governorateId?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  wilayaId?: number;

  @IsOptional() @IsNumber()
  latitude?: number;

  @IsOptional() @IsNumber()
  longitude?: number;

  /** @deprecated Read from user profile phone instead */
  @IsOptional() @IsString()
  contactPhone?: string;

  /** @deprecated Managed via whatsappEnabled flag */
  @IsOptional() @IsString()
  whatsapp?: string;

  @IsOptional() @IsBoolean()
  whatsappEnabled?: boolean;

  // ── Status (validated by state machine in service) ──
  @IsOptional()
  @IsEnum(ListingStatus)
  status?: ListingStatus;
}
