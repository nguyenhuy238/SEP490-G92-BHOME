import React from 'react';
import { ScrollView, View } from 'react-native';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';

/** One authorized picker shared by the Staff header and Home location row. */
export function StaffLocationPicker({ open, close }: { open: boolean; close: () => void }) {
  const {
    staffLocationId,
    staffLocations,
    staffLocationsLoading,
    staffLocationsError,
    selectStaffLocation,
    reloadStaffLocations,
  } = useWorkspace();
  if (!open) return null;
  return (
    <Portal>
      <Dialog visible onDismiss={close}>
        <Dialog.Title>Đổi cơ sở</Dialog.Title>
        <Dialog.Content>
          {staffLocationsLoading ? (
            <Text>Đang tải cơ sở…</Text>
          ) : staffLocationsError ? (
            <View style={{ gap: 8 }}>
              <Text accessibilityRole="alert">{staffLocationsError}</Text>
              <Button onPress={reloadStaffLocations}>Tải lại cơ sở</Button>
            </View>
          ) : !staffLocations.length ? (
            <Text>Chưa có cơ sở được phân công.</Text>
          ) : (
            <ScrollView style={{ maxHeight: 360 }}>
              {staffLocations.map((location) => (
                <Button
                  key={location.id}
                  mode={location.id === staffLocationId ? 'contained-tonal' : 'text'}
                  icon={location.id === staffLocationId ? 'check' : undefined}
                  onPress={() => {
                    close();
                    if (location.id !== staffLocationId) selectStaffLocation(location.id);
                  }}
                >
                  {location.label}
                </Button>
              ))}
            </ScrollView>
          )}
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={close}>Đóng</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}
