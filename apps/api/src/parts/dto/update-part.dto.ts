import { OmitType, PartialType } from '@nestjs/swagger';
import { CreatePartDto } from './create-part.dto';
import { IsOptional, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { IsOmittable } from '../../common/validation/column-rules';
import { MaxEntryLength } from '../../common/validation/column-limits';

export class UpdatePartDto extends PartialType(OmitType(CreatePartDto, ['operationId'] as const), {
  skipNullProperties: false,
}) {
  /** Optimistic-concurrency token: the `version` the client last read. Mismatch -> 409. Optional for backward compatibility with existing mobile clients. */
  @IsOptional()
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version?: number;

  // A new ad may send these as null and gets the default; an edit has no default to fall back on.
  @IsOmittable() @MaxEntryLength('الماركات') compatibleMakes?: string[];
  @IsOmittable() @MaxEntryLength('الموديلات') compatibleModels?: string[];
  @IsOmittable() compatibleVehicleTypes?: string[];
  @IsOmittable() currency?: string;
  @IsOmittable() isPriceNegotiable?: boolean;
  @IsOmittable() whatsappEnabled?: boolean;
}
