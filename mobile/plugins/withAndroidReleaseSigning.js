const { withAppBuildGradle } = require("@expo/config-plugins");

const RELEASE_SIGNING_BLOCK = `        release {
            if (System.getenv("HOROLOGIA_KEYSTORE")) {
                storeFile file(System.getenv("HOROLOGIA_KEYSTORE"))
                storePassword System.getenv("HOROLOGIA_KEYSTORE_PASSWORD")
                keyAlias System.getenv("HOROLOGIA_KEY_ALIAS")
                keyPassword System.getenv("HOROLOGIA_KEY_PASSWORD")
            }
        }`;

/**
 * Configures Android release APK signing via HOROLOGIA_KEYSTORE* environment
 * variables during `expo prebuild --platform android`. Falls back to the debug
 * keystore for local dev builds when HOROLOGIA_KEYSTORE is unset.
 */
module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    if (!contents.includes("HOROLOGIA_KEYSTORE")) {
      contents = contents.replace(
        /(signingConfigs\s*\{\s*debug\s*\{[\s\S]*?\n\s*\})/,
        `$1\n${RELEASE_SIGNING_BLOCK}`,
      );

      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
        '$1signingConfig System.getenv("HOROLOGIA_KEYSTORE") ? signingConfigs.release : signingConfigs.debug',
      );
    }

    mod.modResults.contents = contents;
    return mod;
  });
};
