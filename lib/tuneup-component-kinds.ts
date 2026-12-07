export const TUNEUP_COMPONENT_KINDS = [
  ['engine', 'Engine'],
  ['transmission', 'Transmission'],
  ['air_dryer', 'Air dryer'],
  ['heater', 'Auxiliary heater'],
  ['starting_batteries', 'Starting batteries'],
  ['agm_batteries', 'AGM batteries'],
  ['power_steering', 'Power steering'],
  ['differential', 'Differential fluid'],
  ['general', 'General maintenance'],
] as const;

export function isTuneupComponentKind(kind: string) {
  return TUNEUP_COMPONENT_KINDS.some(([value]) => value === kind);
}

export function tuneupComponentLabel(kind: string) {
  return TUNEUP_COMPONENT_KINDS.find(([value]) => value === kind)?.[1] ?? kind;
}
