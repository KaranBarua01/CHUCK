// CHUCK Data Engine Stage 2: opt-in read-only access to shared canonical
// identity/client repositories. No existing operational SQL call path changed.
// Future consumers must pass their own authenticated business authorization.
import {createCanonicalRepository} from '../../../../../shared/data-access/canonicalRepository.mjs';
export const canonicalRepositoryFor = env => {
  if (!env?.CHUCK_DATA_DB?.prepare)
    throw Error('CHUCK_DATA_DB binding unavailable.');
  return createCanonicalRepository(env.CHUCK_DATA_DB);
};
