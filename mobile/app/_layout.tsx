import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { SignInScreen } from "../src/components/SignInScreen";
import { UndoToastProvider } from "../src/components/UndoToast";
import { AuthProvider, useAuth } from "../src/lib/auth";
import { useWidgetSummary } from "../src/lib/queries";
import { useHorologiaTheme } from "../src/lib/theme";
import { ExpressiveLoader } from "../src/ui/ExpressiveLoader";

export const unstable_settings = {
  initialRouteName: "(tabs)",
};

function AuthenticatedShell() {
  const palette = useHorologiaTheme();
  const { hydrating, token } = useAuth();

  // Keep native Home Screen widgets synchronized whenever signed in.
  useWidgetSummary(Boolean(token));

  if (hydrating) {
    return (
      <View style={[styles.splash, { backgroundColor: palette.canvas }]}>
        <ExpressiveLoader size="large" />
      </View>
    );
  }

  if (!token) {
    return <SignInScreen />;
  }

  return (
    <Stack
      screenOptions={{
        headerTintColor: palette.accent,
        headerStyle:
          Platform.OS === "ios"
            ? undefined
            : { backgroundColor: palette.canvas },
        headerShadowVisible: Platform.OS === "ios",
        contentStyle: { backgroundColor: palette.canvas },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen
        name="task/[id]"
        options={{
          title: "Task",
          headerLargeTitle: false,
          headerBackButtonDisplayMode: "minimal",
        }}
      />
      <Stack.Screen
        name="task/new"
        options={{
          title: "New task",
          presentation: Platform.OS === "ios" ? "formSheet" : "modal",
          sheetAllowedDetents: [0.7, 1],
          sheetGrabberVisible: true,
        }}
      />
      <Stack.Screen
        name="settings"
        options={{
          title: "Settings",
          presentation: "modal",
        }}
      />
      <Stack.Screen
        name="settings-away"
        options={{
          title: "Add away period",
          presentation: Platform.OS === "ios" ? "formSheet" : "modal",
          sheetAllowedDetents: [0.55, 0.85],
          sheetGrabberVisible: true,
        }}
      />
      <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  const palette = useHorologiaTheme();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 15_000,
          },
        },
      }),
  );

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <UndoToastProvider>
            <StatusBar style={palette.scheme === "dark" ? "light" : "dark"} />
            <AuthenticatedShell />
          </UndoToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
