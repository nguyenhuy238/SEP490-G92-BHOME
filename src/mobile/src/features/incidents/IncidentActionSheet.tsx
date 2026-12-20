import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import { IconButton, Modal, Text } from 'react-native-paper';
import { ContextPortal } from '../../components/ContextPortal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors as c } from '../../theme/theme';

// Form thao tác mở dạng bottom sheet (bố cục mới). Chỉ đổi cách hiển thị;
// trường nhập, kiểm tra và bước xác nhận vẫn do IncidentActionPanel quản lý.
export function IncidentActionSheet({
  visible,
  title,
  onClose,
  closeDisabled = false,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  closeDisabled?: boolean;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  // Giới hạn chiều cao theo pixel để form dài cuộn bên trong, tiêu đề không bị đẩy lên khuất dưới thanh trạng thái.
  const { height } = useWindowDimensions();
  const maxHeight = Math.max(320, height - insets.top - 48);
  return (
    // ContextPortal giữ phiên đăng nhập/điều hướng cho form trong sheet (chọn tài sản, ảnh...).
    <ContextPortal>
      <Modal
        visible={visible}
        onDismiss={() => !closeDisabled && onClose()}
        dismissable={!closeDisabled}
        style={{ justifyContent: 'flex-end', margin: 0 }}
        contentContainerStyle={{
          marginTop: 'auto',
          maxHeight,
          backgroundColor: c.white,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          overflow: 'hidden',
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ maxHeight }}
        >
          <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 4 }}>
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.border }} />
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingLeft: 16,
              paddingRight: 4,
              paddingBottom: 6,
              borderBottomWidth: 1,
              borderBottomColor: c.border,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{ flex: 1, color: c.primary, fontSize: 19, lineHeight: 26, fontWeight: '700' }}
            >
              {title}
            </Text>
            <IconButton
              icon="close"
              accessibilityLabel="Đóng thao tác"
              disabled={closeDisabled}
              onPress={onClose}
            />
          </View>
          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 14,
              paddingBottom: insets.bottom + 20,
              gap: 14,
            }}
          >
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </ContextPortal>
  );
}
