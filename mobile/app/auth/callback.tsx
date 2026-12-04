import { Redirect } from "expo-router";

/**
 * Fallback route when Android delivers the `horologia://auth/callback` deep link
 * directly to Expo Router in addition to `expo-web-browser`.
 */
export default function AuthCallbackFallback() {
  return <Redirect href="/" />;
}
