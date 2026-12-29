import { IsOptional, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { SIMILAR_DEFAULT_LIMIT, SIMILAR_MAX_LIMIT } from '../similar.constants';

export class SimilarListingsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'الحد يجب أن يكون رقماً صحيحاً' })
  @Min(1, { message: 'الحد يجب أن يكون 1 على الأقل' })
  @Max(SIMILAR_MAX_LIMIT, { message: `الحد يجب ألا يزيد عن ${SIMILAR_MAX_LIMIT}` })
  limit?: number = SIMILAR_DEFAULT_LIMIT;
}
