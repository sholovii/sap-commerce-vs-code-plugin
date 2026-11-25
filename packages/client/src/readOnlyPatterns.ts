// Folders that hold SAP's code or generated code, as glob patterns for VS Code's
// files.readonlyInclude. The same list is the extension's configurationDefaults in package.json.

export const READ_ONLY_PATTERNS = [
  '**/hybris/bin/platform/**',
  '**/hybris/bin/modules/**',
  '**/hybris/bin/ext-*/**',
  '**/hybris/bin/custom/**/gensrc/**',
] as const;

type Patterns = Record<string, boolean> | undefined;

/**
 * Our patterns missing from the effective setting. VS Code replaces an object default
 * instead of merging it, so a user or workspace value hides them all.
 */
export function missingReadOnlyPatterns(effective: Patterns): string[] {
  return READ_ONLY_PATTERNS.filter((pattern) => effective?.[pattern] !== true);
}

/** A workspace value that keeps what's there and adds our patterns. */
export function withReadOnlyPatterns(current: Patterns): Record<string, boolean> {
  return { ...current, ...Object.fromEntries(READ_ONLY_PATTERNS.map((p) => [p, true])) };
}
