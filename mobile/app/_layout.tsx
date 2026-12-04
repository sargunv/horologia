import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { SignInScreen } from "../src/components/SignInScreen";
import { UndoToastProvider } from "../src/components/UndoToast";
import { AuthProvider, useAuth } from "../src/lib/auth";
import { useWidgetSummary } from "../src/lib/queries";
import { useHorologiaTheme } from "../src/lib/theme";

function AuthenticatedShell() {
  const palette = useHorologiaTheme();
  const { hydrating, token } = useAuth();

  // Keep native Home Screen widgets synchronized whenever signed in.
  useWidgetSummary(Boolean(token));

  if (hydrating) {
    return (
      <View style={[styles.splash, { backgroundColor: palette.canvas }]}>
        <ActivityIndicator size="large" color={palette.accent} />
      </View>
    );
  }

  if (!token) {
    return <SignInScreen />;
  }

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: palette.canvas },
        headerTintColor: palette.ink,
        headerTitleStyle: { fontWeight: "600", fontSize: 16 },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: palette.canvas },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="task/[id]"
        options={{ title: "Task", headerBackTitle: "Back" }}
      />
      <Stack.Screen
        name="task/new"
        options={{
          title: "New Task",
          presentation: "modal",
        }}
      />
      <Stack.Screen
        name="area/[id]"
        options={{ title: "Area", headerBackTitle: "Areas" }}
      />
      <Stack.Screen
        name="settings"
        options={{ title: "Settings", headerBackTitle: "Back" }}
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
