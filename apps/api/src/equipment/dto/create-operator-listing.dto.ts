import {
  IsString, IsOptional, IsEnum, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsPositive, ArrayMinSize, ValidateIf, Max
} from 'class-validator';
import { EquipmentType, OperatorType } from '@prisma/client';
import { IsTrustedImageUrl, IsWordsOrOwnUpload } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxEntryLength, MaxTypedEntryLength } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';
import { IsOperationId } from '../../common/save-operation/operation-id.decorator';

export class CreateOperatorListingDto {
  @IsOperationId()
  operationId?: string;

  @IsString() 
  @MinLength(5, { message: 'العنوان يجب أن يكون 5 أحرف على الأقل' })
  @MaxLength(100, { message: 'العنوان يجب ألا يتجاوز 100 حرف' })
  title!: string;

  @IsString() 
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  description!: string;

  @IsEnum(OperatorType, { message: 'نوع الخدمة غير صالح' })
  operatorType!: OperatorType;

  @IsOptional() @IsArray() @IsString({ each: true })
  @MaxEntryLength('التخصصات')
  specializations?: string[];

  @IsInt() @Min(0)
  @Max(MAX_INT)
  experienceYears!: number;

  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(EquipmentType, { each: true, message: 'نوع المعدة غير صالح' })
  equipmentTypes!: EquipmentType[];

  @IsArray() 
  @ArrayMinSize(1) 
  @IsString({ each: true })
  @MaxTypedEntryLength('الرخص والشهادات')
  @IsWordsOrOwnUpload()
  certifications!: string[];

  // One of the two rates is required, and each one sent is checked.
  @ValidateIf(({ dailyRate, hourlyRate }: CreateOperatorListingDto) => !hourlyRate || dailyRate != null)
  @IsNumber() @Min(1)
  @Max(MAX_PRICE)
  dailyRate?: number;

  @ValidateIf(({ dailyRate, hourlyRate }: CreateOperatorListingDto) => !dailyRate || hourlyRate != null)
  @IsNumber() @Min(1)
  @Max(MAX_PRICE)
  hourlyRate?: number;

  @IsOptional() @IsString()
  currency?: string;

  @IsOptional() @IsBoolean()
  isPriceNegotiable?: boolean;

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

  @IsOptional() @IsString()
  @IsTrustedImageUrl()
  profileImageUrl?: string;

  /** @deprecated Read from user profile phone instead */
  @IsOptional() @IsString() @MinLength(8)
  contactPhone?: string;

  /** @deprecated Managed via whatsappEnabled flag */
  @IsOptional() @IsString() @MinLength(8)
  whatsapp?: string;

  @IsOptional() @IsBoolean()
  whatsappEnabled?: boolean;
}
