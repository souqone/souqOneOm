import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateServiceDto } from './create-service.dto';
import { IsOptional, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { IsOmittable } from '../../common/validation/column-rules';

export class UpdateServiceDto extends PartialType(OmitType(CreateServiceDto, ['operationId'] as const), {
  skipNullProperties: false,
}) {
  /** Optimistic-concurrency token: the `version` the client last read. Mismatch -> 409. Optional for backward compatibility with existing mobile clients. */
  @IsOptional()
  @IsInt({ message: 'رقم النسخة يجب أن يكون رقماً صحيحاً' })
  @Min(1)
  @Type(() => Number)
  version?: number;

  // A new ad may send these as null and gets the default; an edit has no default to fall back on.
  @IsOmittable() specializations?: string[];
  @IsOmittable() workingDays?: string[];
  @IsOmittable() currency?: string;
  @IsOmittable() isHomeService?: boolean;
  @IsOmittable() whatsappEnabled?: boolean;
}
