const optionLabelKeys: Record<string, string> = {
  gte: 'comparisonAtLeast', gt: 'comparisonGreaterThan', lte: 'comparisonAtMost',
  lt: 'comparisonLessThan', eq: 'comparisonEqual',
  in: 'crossingIn', out: 'crossingOut', either: 'crossingEither',
  allowed: 'policyAllowed', denied: 'policyDenied', unknown: 'policyUnknown',
  occupancy: 'occupancy_count', queue_depth: 'queue_depth', line_crossing: 'line_crossing_count',
  dwell: 'individual_dwell', restricted_presence: 'presence_count', lpr_recognition: 'plateRecognition',
  person: 'objectPerson', vehicle: 'objectVehicle', bag: 'objectBag', any: 'objectAny',
};

export function drawingOptionLabel(key: string, labels: Record<string, string>) {
  return labels[optionLabelKeys[key]] ?? labels.settingUnavailable;
}
