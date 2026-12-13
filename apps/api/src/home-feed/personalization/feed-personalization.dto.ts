import { IsBoolean } from 'class-validator';

/** PUT /api/v1/personalization (contract section 8). */
export class UpdatePersonalizationDto {
  @IsBoolean()
  enabled!: boolean;
}
