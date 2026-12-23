import { IsBoolean } from 'class-validator';

export class UpdateOperatorAvailabilityDto {
  @IsBoolean()
  isAvailableForWork!: boolean;
}
