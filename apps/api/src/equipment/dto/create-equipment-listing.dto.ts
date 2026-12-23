import {
  IsString, IsOptional, IsEnum, IsIn, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsDateString, IsPositive, ValidateIf, ArrayMaxSize, Max
} from 'class-validator';
import { EquipmentType, ItemCondition, ListingType } from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE, MAX_IMAGES_BY_SECTION, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';

export class CreateEquipmentListingDto {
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

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType !== 'WANTED')
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  make?: string;

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType !== 'WANTED')
  @IsString() 
  @MinLength(2) 
  @MaxLength(50)
  model?: string;

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType !== 'WANTED')
  @IsInt() 
  @Min(MIN_LISTING_YEAR_BY_SECTION.equipment, { message: minListingYearMessage('equipment') })
  @IsListingYear()
  year?: number;

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType !== 'WANTED')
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
  features?: string[];

  // ── سعر البيع ──
  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType === 'SALE')
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  price?: number;

  // ── سعر الإيجار الاسترشادي ──
  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType === 'RENTAL')
  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  dailyPrice?: number;

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType === 'RENTAL')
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
  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType === 'WANTED')
  @IsOptional()
  @IsNumber() 
  @Min(1)
  @Max(MAX_PRICE)
  budgetMin?: number;

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType === 'WANTED')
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

  @ValidateIf((o: CreateEquipmentListingDto) => o.dealType === 'WANTED')
  @IsInt() 
  @Min(1)
  @Max(MAX_INT)
  quantity?: number;

  @IsOptional() @IsString()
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
