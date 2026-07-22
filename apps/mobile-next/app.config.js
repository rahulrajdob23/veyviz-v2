const baseConfig = require('./app.json');

const FULL_SHA = /^[0-9a-f]{40}$/u;

function requireHttpsOrigin(name, value) {
  const candidate = String(value ?? '').trim();
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`${name} must be an absolute HTTPS origin.`);
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(`${name} must be an absolute HTTPS origin.`);
  }
  return parsed.origin;
}

function requireValue(name, value) {
  const candidate = String(value ?? '').trim();
  if (!candidate) throw new Error(`${name} must be configured for the mobile build.`);
  return candidate;
}

module.exports = () => {
  const apiBaseUrl = requireHttpsOrigin(
    'EXPO_PUBLIC_API_BASE_URL',
    process.env.EXPO_PUBLIC_API_BASE_URL,
  );
  const commitSha = requireValue(
    'VEYVIZ_MOBILE_BUILD_COMMIT_SHA',
    process.env.VEYVIZ_MOBILE_BUILD_COMMIT_SHA ?? process.env.EAS_BUILD_GIT_COMMIT_HASH,
  ).toLowerCase();
  if (!FULL_SHA.test(commitSha)) {
    throw new Error('VEYVIZ_MOBILE_BUILD_COMMIT_SHA must be a full immutable Git commit SHA.');
  }

  return {
    ...baseConfig.expo,
    extra: {
      ...(baseConfig.expo.extra ?? {}),
      veyvizBuild: {
        apiBaseUrl,
        commitSha,
        profile: requireValue(
          'VEYVIZ_MOBILE_BUILD_PROFILE',
          process.env.VEYVIZ_MOBILE_BUILD_PROFILE ?? process.env.EAS_BUILD_PROFILE,
        ),
      },
    },
  };
};

module.exports.requireHttpsOrigin = requireHttpsOrigin;
