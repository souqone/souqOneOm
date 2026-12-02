import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { BannedTermSeverity } from '@prisma/client';

export class QueryBannedTermsDto {
  @IsOptional()
  @IsEnum(BannedTermSeverity, { message: 'مستوى الحظر غير صالح' })
  severity?: BannedTermSeverity;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'رقم الصفحة يجب أن يكون عدداً صحيحاً' })
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'حد النتائج يجب أن يكون عدداً صحيحاً' })
  @Min(1)
  @Max(100)
  limit?: number = 50;
}
