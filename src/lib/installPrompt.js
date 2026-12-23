// Where the "Add to your home screen" banner stays away: while someone is
// setting up their search (Home Discovery and the existing onboarding, renters
// included). Everywhere else it behaves as it always has; nothing here
// dismisses it or changes whether FLH can be installed.
const ONBOARDING_PATHS = Object.freeze(['/discovery', '/onboarding', '/dev/discovery', '/dev/onboarding']);

export function installPromptSuppressed(pathname) {
  const path = String(pathname || '');
  return ONBOARDING_PATHS.some((base) => path === base || path.startsWith(`${base}/`));
}
