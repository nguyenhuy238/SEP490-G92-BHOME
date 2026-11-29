import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native-paper';
import { Heading, ui } from '../../../components/WorkspaceKit';
import { WorkspaceHeaderContext } from '../../../components/WorkspaceHeaderContext';
import { TenantFeatureDirectory } from '../../../components/TenantFeatureDirectory';
export function TenantFeaturesScreen() {
  const { contractId } = useLocalSearchParams<{ contractId?: string }>();
  const inShell = React.useContext(WorkspaceHeaderContext);
  return (
    <>
      {inShell ? (
        <Text variant="labelSmall" style={ui.muted}>
          Chọn công việc bạn cần, không phải tìm trong nhiều màn hình.
        </Text>
      ) : (
        <Heading
          title="Tất cả chức năng"
          detail="Chọn công việc bạn cần, không phải tìm trong nhiều màn hình."
        />
      )}
      <TenantFeatureDirectory
        all
        contractId={typeof contractId === 'string' ? contractId : undefined}
      />
    </>
  );
}
