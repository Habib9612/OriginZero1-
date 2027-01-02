export {
  AcquisitionStore,
  SQLITE_GIE_ACQUISITION_UP_SQL,
  applySqliteGieAcquisitionSchema,
} from './acquisitionStore.ts';
export {
  extractSignalsFromSource,
  isLlmExtractionEnabled,
  type SignalExtractionInput,
} from './signalExtractor.ts';
export {
  normalizeAndDedupeSignals,
  computeSignalContentHash,
  DEFAULT_MIN_SIGNAL_CONFIDENCE,
} from './signalNormalizer.ts';
export {
  AcquisitionService,
  type AcquisitionSourceLoader,
  type RunAcquisitionInput,
} from './acquisitionService.ts';
export {registerAcquisitionRoutes} from './acquisitionRoutes.ts';
export * from './types.ts';
