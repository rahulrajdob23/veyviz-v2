import Constants from 'expo-constants';

type VeyvizBuildExtra = {
  apiBaseUrl?: unknown;
  commitSha?: unknown;
  profile?: unknown;
};

function validatedHttpsOrigin(value: unknown) {
  const candidate = typeof value === 'string' ? value.trim() : '';
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

const embedded = Constants.expoConfig?.extra?.veyvizBuild as VeyvizBuildExtra | undefined;
const apiBaseUrl = validatedHttpsOrigin(
  process.env.EXPO_PUBLIC_API_BASE_URL ?? embedded?.apiBaseUrl,
);

if (!apiBaseUrl) {
  throw new Error(
    'The signed mobile build does not contain a valid HTTPS API origin. Rebuild it through the approved mobile build command.',
  );
}

export const mobileBuildConfig = Object.freeze({
  apiBaseUrl,
  commitSha: typeof embedded?.commitSha === 'string' ? embedded.commitSha : undefined,
  profile: typeof embedded?.profile === 'string' ? embedded.profile : undefined,
});
