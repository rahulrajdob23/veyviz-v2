type ValidationIssue = {
  path: Array<string | number>;
  code?: string;
  message?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  inclusive?: boolean;
  type?: string;
  expected?: string;
};

const fieldLabels: Record<string, string> = {
  name: 'ruleName', geometryId: 'shapeName', ruleId: 'ruleName', measurementBindingId: 'measurement',
  measurementBindingIds: 'measurement', measurementKind: 'measurementKind', intent: 'measurementKind',
  objectClass: 'objectClass', requiredCapabilities: 'requiredCapabilities', freshnessThresholdSeconds: 'freshnessThresholdSeconds',
  condition: 'conditions', predicates: 'conditions', predicate: 'predicate', comparison: 'comparison', operator: 'conditionOperator',
  value: 'value', minimumSubjects: 'minimumSubjects', minimumDwellSeconds: 'minimumDwellSeconds', minimumTrackConfidence: 'minimumTrackConfidence',
  minimumConfidence: 'minimumConfidence', direction: 'predicateDirection', rollingIntervalSeconds: 'rollingIntervalSeconds', outcome: 'outcome',
  alertTypeKey: 'alertType', severityOverride: 'severity', reviewStatus: 'review', enabled: 'enabled',
  schedule: 'schedule', timezone: 'timezone', windows: 'windows', startMinuteOfDay: 'startTime', endMinuteOfDay: 'endTime', daysOfWeek: 'schedule',
  episodePolicy: 'episodePolicy', clearDurationSeconds: 'clearDurationSeconds', cooldownSeconds: 'cooldownSeconds', evidenceLossGraceSeconds: 'evidenceLossGraceSeconds',
  points: 'shapeName', entranceLines: 'shapeName', perimeterPolygons: 'shapeName', ignoreRegions: 'shapeName',
};

export function drawingValidationMessage(issue: ValidationIssue, labels: Record<string, string>, locale = 'en') {
  const ar = locale.startsWith('ar');
  const field = [...issue.path].reverse().find((part) => typeof part === 'string' && fieldLabels[part]);
  const label = (typeof field === 'string' ? labels[fieldLabels[field]] : undefined) ?? labels.ruleSetTitle;
  let correction = ar ? 'راجع القيمة واختر إعداداً صالحاً.' : 'Review the value and choose a valid setting.';
  if (issue.code === 'too_small' && issue.minimum !== undefined) {
    correction = issue.type === 'array'
      ? (ar ? `أضف ${issue.minimum} عناصر على الأقل.` : `Add at least ${issue.minimum} entries.`)
      : issue.type === 'string'
      ? (ar ? `أدخل ${issue.minimum} أحرف على الأقل.` : `Enter at least ${issue.minimum} characters.`)
      : (ar ? `أدخل قيمة ${issue.inclusive === false ? 'أكبر من' : 'لا تقل عن'} ${issue.minimum}.` : `Enter a value ${issue.inclusive === false ? 'greater than' : 'of at least'} ${issue.minimum}.`);
  } else if (issue.code === 'too_big' && issue.maximum !== undefined) {
    correction = issue.type === 'array'
      ? (ar ? `استخدم ${issue.maximum} عناصر أو أقل.` : `Use ${issue.maximum} entries or fewer.`)
      : issue.type === 'string'
      ? (ar ? `استخدم ${issue.maximum} أحرف أو أقل.` : `Use ${issue.maximum} characters or fewer.`)
      : (ar ? `أدخل قيمة ${issue.inclusive === false ? 'أقل من' : 'لا تزيد عن'} ${issue.maximum}.` : `Enter a value ${issue.inclusive === false ? 'less than' : 'no greater than'} ${issue.maximum}.`);
  } else if (issue.code === 'invalid_type' && issue.expected === 'number') {
    correction = ar ? 'أدخل رقماً صالحاً.' : 'Enter a valid number.';
  } else if (issue.message === 'Rule requires a compatible binding on its geometry' || issue.message === 'Measurement kind is incompatible with intent') {
    correction = ar ? 'اختر نوع قياس متوافقاً مع الشكل المحدد.' : 'Select a measurement kind compatible with the selected shape.';
  } else if (issue.message?.startsWith('Duplicate')) {
    correction = ar ? 'أزل الإدخال المكرر أو أنشئ قاعدة أو ربط قياس جديداً.' : 'Remove the duplicate entry or create a new rule or measurement binding.';
  } else if (field === 'points') {
    correction = ar ? 'ارسم نقطتين للخط أو ثلاث نقاط على الأقل للمنطقة.' : 'Draw two points for a line or at least three points for an area.';
  } else if (field === 'timezone') {
    correction = ar ? 'اختر منطقة زمنية صالحة للجدول.' : 'Choose a valid schedule timezone.';
  }
  return `${label}: ${correction}`;
}
