import { humanizeCameraLabel, humanizeLocationLabel } from './location-label';

describe('humanizeLocationLabel', () => {
  it('normalizes common corridor spelling variants for display only', () => {
    expect(humanizeLocationLabel('Corridoor')).toBe('Corridor');
    expect(humanizeLocationLabel('corridoor')).toBe('Corridor');
    expect(humanizeLocationLabel('full-screen-cinemas-ground-corridoor')).toBe(
      'Full Screen Cinemas Ground Corridor',
    );
  });
});

describe('humanizeCameraLabel', () => {
  it('uses operator-facing location context instead of raw camera identifiers', () => {
    expect(
      humanizeCameraLabel('cam-01', {
        floorName: 'Ground Floor',
        zoneName: 'Corridor',
      }),
    ).toBe('Corridor - Camera 01');
    expect(
      humanizeCameraLabel('full-screen-cinemas-ground-cam-01', {
        siteName: 'Full Screen Cinemas',
        floorName: 'Ground Floor',
      }),
    ).toBe('Ground Floor - Camera 01');
  });

  it('keeps real camera names and corrects known display typos', () => {
    expect(humanizeCameraLabel('Main Gate')).toBe('Main Gate');
    expect(humanizeCameraLabel('Corridoor')).toBe('Corridor');
  });
});
