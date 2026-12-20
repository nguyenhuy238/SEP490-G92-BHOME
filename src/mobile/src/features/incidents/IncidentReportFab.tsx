import React, { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { FAB, Portal } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors as c } from '../../theme/theme';

// Nút nổi "Báo sự cố": luôn ở góc dưới phải, phía trên thanh tab, không trôi theo danh sách.
export function IncidentReportFab({ onPress }: { onPress: () => void }) {
  const insets = useSafeAreaInsets();
  // Màn danh sách vẫn được giữ trong stack khi mở form/chi tiết; chỉ hiện nút khi màn đang hiển thị.
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  return (
    <Portal>
      <FAB
        icon="plus"
        label="Báo sự cố"
        accessibilityLabel="Báo cáo sự cố mới"
        onPress={onPress}
        color={c.white}
        style={{
          position: 'absolute',
          right: 16,
          bottom: insets.bottom + 84,
          backgroundColor: c.primary,
          borderRadius: 16,
        }}
      />
    </Portal>
  );
}
