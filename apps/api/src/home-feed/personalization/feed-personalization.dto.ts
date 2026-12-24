import { IsBoolean } from 'class-validator';

/** PUT /api/v1/personalization. */
export class UpdatePersonalizationDto {
  @IsBoolean()
  enabled!: boolean;
}
