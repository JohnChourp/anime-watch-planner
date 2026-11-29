import config from '../../capacitor.config';

// Task 3.4: debug builds logged every plugin call, the AniList Authorization header included.
describe('capacitor.config', () => {
  it('never logs plugin calls, on any platform', () => {
    expect(config.loggingBehavior).toBe('none');
    expect(config.android?.loggingBehavior).toBeUndefined();
    expect(config.ios?.loggingBehavior).toBeUndefined();
  });
});
