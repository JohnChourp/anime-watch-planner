import { windowRole } from './screen-title.directive';

describe('windowRole', () => {
  it('is a group on Android, where TalkBack reads a whole dialog in one go', () => {
    expect(windowRole('android')).toBe('group');
  });

  it('stays a dialog on iOS and the web', () => {
    expect(windowRole('ios')).toBe('dialog');
    expect(windowRole('web')).toBe('dialog');
  });
});
