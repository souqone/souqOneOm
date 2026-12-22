import { ProviderType, ServiceType } from '@prisma/client';
import {
  QueryBoolean,
  QueryChoice,
  QueryChoices,
  QueryInt,
  QueryNumber,
  QueryText,
} from '../../common/dto/query-params';
import { ALL_SERVICE_SPECIALIZATION_KEYS } from '../../common/options';

export class QueryServicesDto {
  @QueryText()
  search?: string;

  @QueryChoice(Object.values(ServiceType))
  serviceType?: ServiceType;

  @QueryChoice(Object.values(ProviderType))
  providerType?: ProviderType;

  @QueryInt(1)
  governorateId?: number;

  @QueryInt(1)
  wilayaId?: number;

  @QueryBoolean()
  isHomeService?: boolean;

  @QueryChoices(ALL_SERVICE_SPECIALIZATION_KEYS, 'التخصص غير صالح')
  specializations?: string[];

  @QueryBoolean()
  isOpenNow?: boolean;

  @QueryNumber(-90, 90)
  latitude?: number;

  @QueryNumber(-180, 180)
  longitude?: number;

  @QueryNumber(0)
  radiusKm?: number;

  @QueryInt(1)
  page?: number;

  @QueryInt(1)
  limit?: number;

  @QueryText()
  userId?: string;
}
