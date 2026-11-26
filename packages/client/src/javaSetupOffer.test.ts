import { describe, expect, it } from 'vitest';
import { shouldOfferJavaSetup, type SetupOfferState } from './javaSetupOffer';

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
