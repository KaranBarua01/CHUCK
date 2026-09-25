import cleanerControl from './cleanerControl.js';
import bridgeUpsert from './bridgeUpsert.js';
import coeCleaner from './coeCleaner.js';
import coeReuse from './reuse.js';
import outreachUpdate from './outreachUpdate.js';
import bridgeToMaster from './bridgeToMaster.js';

export const COE_FEATURES = Object.freeze([
  bridgeToMaster,
  cleanerControl,
  outreachUpdate,
  coeCleaner,
  coeReuse,
  bridgeUpsert
]);
