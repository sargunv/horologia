import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useAreas, useRefreshAll } from "../../../src/lib/queries";
import { AreasList } from "../../../src/ui/AreasList";
import { PlatformFab } from "../../../src/ui/PlatformFab";

export default function AreasScreen() {
  const router = useRouter();
  const areasQuery = useAreas();
  const refreshAll = useRefreshAll();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: "Areas" }} />
      {Platform.OS === "ios" && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            variant="prominent"
            accessibilityLabel="Add task"
            onPress={() => router.push("/task/new")}
          />
        </Stack.Toolbar>
      )}

      <AreasList
        areas={areasQuery.data ?? []}
        loading={areasQuery.isLoading}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        onSelectArea={(area) => router.push(`/(tabs)/(areas)/${area.id}`)}
      />

      <PlatformFab onPress={() => router.push("/task/new")} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
