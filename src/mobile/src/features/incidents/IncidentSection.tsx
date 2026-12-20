import React from 'react';
import { View } from 'react-native';
import { Icon, Text, TouchableRipple } from 'react-native-paper';
import { colors as c } from '../../theme/theme';

// Mục thu gọn / mở rộng của trang chi tiết (bố cục mới): thay cho các tab.
export function IncidentSection({
  title,
  open,
  onToggle,
  children,
  keepMounted = false,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
  // Giữ nội dung đã tải khi đóng (chỉ ẩn đi) để mở lại tức thì, không tải lại.
  keepMounted?: boolean;
}) {
  return (
    <View
      style={{
        backgroundColor: c.white,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: c.border,
        overflow: 'hidden',
      }}
    >
      <TouchableRipple
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: 52,
            paddingHorizontal: 14,
            gap: 8,
          }}
        >
          <Text
            style={{ flex: 1, color: c.primary, fontSize: 16, lineHeight: 22, fontWeight: '700' }}
          >
            {title}
          </Text>
          <Icon source={open ? 'chevron-up' : 'chevron-down'} size={22} color={c.muted} />
        </View>
      </TouchableRipple>
      {(open || keepMounted) && (
        <View
          style={{
            display: open ? 'flex' : 'none',
            paddingHorizontal: 12,
            paddingBottom: 12,
            gap: 12,
          }}
        >
          {children}
        </View>
      )}
    </View>
  );
}
