// When to offer Set Up Java Navigation without being asked: once per workspace, before any
// setup, and only where it can work.

export interface SetupOfferState {
  /** Language Support for Java by Red Hat is installed. */
  redHatJava: boolean;
  platformOnDisk: boolean;
  offeredBefore: boolean;
  /** This extension wrote the settings before. */
  setUpBefore: boolean;
  /** The workspace has java.project.sourcePaths: set up by hand, or by an earlier version. */
  sourcePathsSet: boolean;
}

export function shouldOfferJavaSetup(state: SetupOfferState): boolean {
  return state.redHatJava && state.platformOnDisk && !state.offeredBefore && !state.setUpBefore && !state.sourcePathsSet;
}
