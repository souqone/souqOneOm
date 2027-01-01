import { QueryInt } from './query-params';

export class PaginationQueryDto {
  @QueryInt(1)
  page?: number = 1;

  @QueryInt(1, 50)
  limit?: number = 20;
}
