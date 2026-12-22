import { IsInt, Min } from 'class-validator';

export class OwnerStatusCommandDto {
  @IsInt()
  @Min(1)
  version!: number;
}
