import {
  IsString, IsOptional, IsEnum, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsPositive, ArrayMinSize, Max
} from 'class-validator';
import { EquipmentType, OperatorType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsTrustedImageUrl, IsWordsOrOwnUpload } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxEntryLength, MaxTypedEntryLength } from '../../common/validation/column-limits';
import { IsOmittable, MAX_PRICE } from '../../common/validation/column-rules';

export class UpdateOperatorListingDto {
  /** The version the edit was made from. */
  @IsOptional()
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version?: number;

  @IsOmittable()
  @IsString() 
  @MinLength(5)
  @MaxLength(100)
  title?: string;

  @IsOmittable()
  @IsString() 
  @MinLength(10)
  @MaxLength(2000)
  description?: string;

  @IsOmittable()
  @IsEnum(OperatorType, { message: 'نوع الخدمة غير صالح' })
  operatorType?: OperatorType;

  @IsOmittable() @IsArray() @IsString({ each: true })
  @MaxEntryLength('التخصصات')
  specializations?: string[];

  @IsOptional()
  @IsInt() @Min(0)
  @Max(MAX_INT)
  experienceYears?: number | null;

  @IsOmittable()
  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(EquipmentType, { each: true, message: 'نوع المعدة غير صالح' })
  equipmentTypes?: EquipmentType[];

  @IsOmittable()
  @IsArray() 
  @ArrayMinSize(1) 
  @IsString({ each: true })
  @MaxTypedEntryLength('الرخص والشهادات')
  @IsWordsOrOwnUpload()
  certifications?: string[];

  @IsOptional()
  @IsNumber() @Min(1)
  @Max(MAX_PRICE)
  dailyRate?: number | null;

  @IsOptional()
  @IsNumber() @Min(1)
  @Max(MAX_PRICE)
  hourlyRate?: number | null;

  @IsOmittable() @IsString()
  currency?: string;

  @IsOmittable() @IsBoolean()
  isPriceNegotiable?: boolean;

  @IsOptional()
  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  governorateId?: number | null;

  @IsOmittable()
  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  wilayaId?: number;

  @IsOptional() @IsNumber()
  latitude?: number | null;

  @IsOptional() @IsNumber()
  longitude?: number | null;

  @IsOptional()
  @IsString()
  @IsTrustedImageUrl()
  profileImageUrl?: string | null;

  /** @deprecated Read from user profile phone instead */
  @IsOptional()
  @IsString() @MinLength(8)
  contactPhone?: string;

  /** @deprecated Managed via whatsappEnabled flag */
  @IsOptional()
  @IsString() @MinLength(8)
  whatsapp?: string;

  @IsOmittable()
  @IsBoolean()
  whatsappEnabled?: boolean;
}
