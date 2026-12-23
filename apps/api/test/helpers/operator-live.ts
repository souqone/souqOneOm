import { OPERATOR_NOT_LIVE, OperatorLive, OperatorLiveService } from '../../src/operators/operator-live.service';
import { createTypedMock } from './mock-factory';

/** Answers with the given owners' presence and rating; every other owner is offline and unrated. */
export function operatorLiveOf(owners: Record<string, Partial<OperatorLive>> = {}): OperatorLiveService {
  return createTypedMock<OperatorLiveService>({
    read: async (ownerIds) => new Map(ownerIds.map((id) => [id, { ...OPERATOR_NOT_LIVE, ...owners[id] }])),
  });
}

export const nobodyLive = operatorLiveOf();
