import { describe, expect, it } from 'vitest';
import { javaNavigationState, shouldOfferJavaSetup, type SetupOfferState } from './javaSetupOffer';

describe('the offer to set up Java navigation', () => {
  const fresh: SetupOfferState = { redHatJava: true, platformOnDisk: true, offeredBefore: false, setUpBefore: false, sourcePathsSet: false };

  it('comes in a fresh workspace with Red Hat Java and the platform', () => {
    expect(shouldOfferJavaSetup(fresh)).toBe(true);
  });

  it("doesn't come twice, after a setup, without Red Hat Java or the platform, or when set up by hand", () => {
    for (const change of [{ offeredBefore: true }, { setUpBefore: true }, { redHatJava: false }, { platformOnDisk: false }, { sourcePathsSet: true }]) {
      expect(shouldOfferJavaSetup({ ...fresh, ...change }), JSON.stringify(change)).toBe(false);
    }
  });
});

describe('the state of Java navigation', () => {
  const facts = { redHatJava: true, fingerprint: 'a', currentFingerprint: 'a', jarsCurrent: true, sourcePathsSet: true };

  it('is set up while the classpath and the packed jars are as the setup left them', () => {
    expect(javaNavigationState(facts)).toBe('set-up');
    expect(javaNavigationState({ ...facts, currentFingerprint: 'b' })).toBe('out-of-date');
    expect(javaNavigationState({ ...facts, jarsCurrent: false })).toBe('out-of-date');
  });

  it('tells a missing Red Hat Java, no setup, and settings written by hand apart', () => {
    expect(javaNavigationState({ ...facts, redHatJava: false })).toBe('no-red-hat-java');
    expect(javaNavigationState({ ...facts, fingerprint: undefined, sourcePathsSet: false })).toBe('not-set-up');
    expect(javaNavigationState({ ...facts, fingerprint: undefined })).toBe('set-up-by-hand');
  });
});
