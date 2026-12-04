/**
 * Dynamic Expo config layered over app.json so CI and local release builds can
 * inject version/build metadata and Apple Team ID without mutating app.json in git.
 */
module.exports = ({ config }) => {
  const versionName = process.env.HOROLOGIA_VERSION_NAME;
  const versionCode = process.env.HOROLOGIA_VERSION_CODE;
  const buildNumber = process.env.HOROLOGIA_BUILD_NUMBER ?? versionCode;
  const appleTeamId = process.env.HOROLOGIA_APPLE_TEAM_ID;

  return {
    ...config,
    version: versionName || config.version,
    android: {
      ...config.android,
      ...(versionCode ? { versionCode: Number(versionCode) } : {}),
    },
    ios: {
      ...config.ios,
      ...(buildNumber ? { buildNumber: String(buildNumber) } : {}),
      ...(appleTeamId ? { appleTeamId } : {}),
    },
    plugins: [...(config.plugins ?? []), "./plugins/withAndroidReleaseSigning"],
  };
};
