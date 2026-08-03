import { resolveFacePhotoState } from '@/components/watchlist/face-photo-state';

describe('resolveFacePhotoState', () => {
  it('reports no photo only when nothing was ever uploaded', () => {
    expect(resolveFacePhotoState(undefined)).toBe('none');
  });

  it('reports a photo that is on file and signed', () => {
    expect(resolveFacePhotoState({ url: 'https://signed.example.test/face' })).toBe('photo');
  });

  // The defect this exists to stop: watchlist-service blanks the url and sets the
  // marker when it cannot hand the photo back. If that reads as 'none' the screen
  // draws the same grey initials square as a person with no photo at all, and the
  // operator is told there is nothing to compare a face against.
  it('keeps a marked-unavailable photo distinct from having no photo', () => {
    expect(resolveFacePhotoState({ url: '', availability: 'unavailable' })).toBe('unavailable');
    expect(resolveFacePhotoState({ url: '', availability: 'unavailable' })).not.toBe('none');
  });

  it('treats a blank url with no marker as unavailable, not as an absent photo', () => {
    expect(resolveFacePhotoState({ url: '' })).toBe('unavailable');
  });

  it('treats an image the browser failed to load as unavailable', () => {
    expect(resolveFacePhotoState({ url: 'https://expired.example.test/face' }, true)).toBe(
      'unavailable',
    );
  });
});
