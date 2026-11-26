// When to offer Set Up Java Navigation without being asked (once per workspace, before any
// setup, and only where it can work), and what state Java navigation is in.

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

/** For the status bar item: whether Java navigation into SAP's classes is set up and current. */
export type JavaNavigationState = 'no-red-hat-java' | 'not-set-up' | 'set-up-by-hand' | 'set-up' | 'out-of-date';

export interface JavaNavigationFacts {
  redHatJava: boolean;
  /** The classpath fingerprint this extension's setup wrote; none before a setup. */
  fingerprint?: string | undefined;
  /** The classpath's fingerprint now. */
  currentFingerprint?: string | undefined;
  /** Whether the packed jars are as new as the class folders they come from. */
  jarsCurrent: boolean;
  sourcePathsSet: boolean;
}

export function javaNavigationState(facts: JavaNavigationFacts): JavaNavigationState {
  if (!facts.redHatJava) return 'no-red-hat-java';
  if (!facts.fingerprint) return facts.sourcePathsSet ? 'set-up-by-hand' : 'not-set-up';
  return facts.fingerprint === facts.currentFingerprint && facts.jarsCurrent ? 'set-up' : 'out-of-date';
}
