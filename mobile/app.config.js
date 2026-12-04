/**
 * Dynamic Expo config layered over app.json so CI and local release builds can
 * inject HOROLOGIA_VERSION_NAME and HOROLOGIA_VERSION_CODE without mutating
 * app.json in git.
 */
module.exports = ({ config }) => {
  const versionName = process.env.HOROLOGIA_VERSION_NAME;
  const versionCode = process.env.HOROLOGIA_VERSION_CODE;

  return {
    ...config,
    version: versionName || config.version,
    android: {
      ...config.android,
      ...(versionCode ? { versionCode: Number(versionCode) } : {}),
    },
    plugins: [...(config.plugins ?? []), "./plugins/withAndroidReleaseSigning"],
  };
};
