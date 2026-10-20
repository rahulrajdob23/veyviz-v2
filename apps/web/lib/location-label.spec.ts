import { humanizeCameraLabel, humanizeLocationLabel } from './location-label';

describe('configured resource names', () => {
  it.each(['Corridoor', '  East-wing_01  ', 'cam-01', 'ai_rule_CUSTOM', 'full-screen-cinemas-ground-corridoor'])(
    'preserves the configured name %s exactly', (name) => {
      expect(humanizeLocationLabel(name)).toBe(name);
      expect(humanizeCameraLabel(name, { zoneName: 'Other area' })).toBe(name);
    },
  );
  it('retains Arabic configured resource names exactly', () => {
    expect(humanizeLocationLabel('مدخل 01')).toBe('مدخل 01');
    expect(humanizeCameraLabel('مدخل 01', { zoneName: 'Other area' })).toBe('مدخل 01');
  });
  it('uses truthful unavailable copy and never invents a name from context', () => {
    expect(humanizeCameraLabel(undefined, { floorName: 'First Floor' })).toBe('Camera name unavailable');
    expect(humanizeLocationLabel(undefined)).toBe('Location unavailable');
    expect(humanizeLocationLabel('', '')).toBe('');
  });
  it('does not assign hardcoded identities to configured strings', () => {
    expect(humanizeLocationLabel('Demo-tvm')).toBe('Demo-tvm');
    expect(humanizeLocationLabel('4d090785-7329-43b6-aa2b-257a4283605b')).toBe('4d090785-7329-43b6-aa2b-257a4283605b');
  });
});
