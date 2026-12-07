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

export type TuneupComponentType = {kind:string;label:string;active:number;sort_order:number};

export function tuneupComponentLabel(kind: string, types: TuneupComponentType[] = []) {
  return types.find(type => type.kind === kind)?.label
    ?? TUNEUP_COMPONENT_KINDS.find(([value]) => value === kind)?.[1] ?? kind;
}
