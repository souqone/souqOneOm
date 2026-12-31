import {
  IsString, IsOptional, IsEnum, IsIn, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsDateString, IsPositive, ArrayMaxSize, Max
} from 'class-validator';
import { EquipmentType, ItemCondition, ListingType } from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MAX_IMAGES_BY_SECTION, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxEntryLength } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';
import { ValidateWhen } from '../../common/form-rules/form-rules';
import { forRental, forSale, forWanted, notWanted } from '../../common/form-rules/shared-rules';
import { IsOperationId } from '../../common/save-operation/operation-id.decorator';

export class CreateEquipmentListingDto {
  @IsOperationId()
  operationId?: string;

  @IsString() 
  @MaxLength(100, { message: 'العنوان يجب ألا يتجاوز 100 حرف' })
  @MinLength(5, { message: 'العنوان يجب أن يكون 5 أحرف على الأقل' })
  title!: string;

  @IsString() 
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description!: string;

  @IsEnum(EquipmentType, { message: 'نوع المعدة غير صالح' })
  equipmentType!: EquipmentType;

  @IsIn(DEAL_TYPE_BY_SECTION.equipment, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType!: ListingType;

  @ValidateWhen(notWanted)
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  make?: string;

  @ValidateWhen(notWanted)
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  model?: string;

  @ValidateWhen(notWanted)
  @IsInt() 
  @Min(MIN_LISTING_YEAR_BY_SECTION.equipment, { message: minListingYearMessage('equipment') })
  @IsListingYear()
  year?: number;

  @ValidateWhen(notWanted)
  @IsEnum(ItemCondition, { message: 'حالة المعدة غير صالحة' })
  condition?: ItemCondition;

  @IsOptional() @IsString() @MaxLength(50)
  capacity?: string;

  @IsOptional() @IsString() @MaxLength(50)
  power?: string;

  @IsOptional() @IsString() @MaxLength(50)
  weight?: string;

  @IsOptional() @IsInt() @Min(0)
  @Max(MAX_INT)
  hoursUsed?: number;

  @IsOptional() @IsArray() @IsString({ each: true })
  @MaxEntryLength('المميزات')
  features?: string[];

  // ── سعر البيع ──
  @ValidateWhen(forSale)
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  price?: number;

  // ── سعر الإيجار الاسترشادي ──
  @ValidateWhen(forRental)
  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  dailyPrice?: number;

  @ValidateWhen(forRental)
  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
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
  @ValidateWhen(forWanted)
  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  budgetMin?: number;

  @ValidateWhen(forWanted)
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  budgetMax?: number;

  @IsOptional() @IsString() @MaxLength(50)
  rentalDuration?: string;

  @IsOptional() @IsDateString()
  startDate?: string;

  @IsOptional() @IsDateString()
  endDate?: string;

  @ValidateWhen(forWanted)
  @IsInt() 
  @Min(1)
  @Max(MAX_INT)
  quantity?: number;

  @IsOptional() @IsString()
  @MaxLength(200, { message: 'تفاصيل الموقع يجب ألا تتجاوز 200 حرف' })
  siteDetails?: string;

  // ── الموقع ──
  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  governorateId!: number;

  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  wilayaId!: number;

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

  @IsOptional() @IsArray() @ArrayMaxSize(MAX_IMAGES_BY_SECTION.equipment, { message: `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.equipment} صور` }) @IsString({ each: true })
  @IsTrustedImageUrl({ each: true })
  images?: string[];
}
