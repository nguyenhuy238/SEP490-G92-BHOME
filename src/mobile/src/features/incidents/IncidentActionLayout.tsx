import React from 'react';
import { View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { colors as c } from '../../theme/theme';

// Bố cục mới cho thao tác của Staff: khung nền nhạt, nút phụ xếp lưới 2 cột.
export const staffPanelBox = { backgroundColor: c.tint, borderColor: '#d6defa', gap: 10 };
export const staffPanelKicker = {
  color: c.primary,
  fontSize: 12,
  fontWeight: '700' as const,
  letterSpacing: 0.5,
};
export function StaffActionGrid({
  items,
  disabled,
  onSelect,
}: {
  items: { id: string; label: string }[];
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map((item) => (
        <Button
          key={item.id}
          mode="outlined"
          disabled={disabled}
          onPress={() => onSelect(item.id)}
          style={{
            flexBasis: '47%',
            flexGrow: 1,
            borderRadius: 10,
            backgroundColor: c.white,
            borderColor: '#d6defa',
          }}
          contentStyle={{ minHeight: 44 }}
          labelStyle={{ color: c.primary, fontSize: 14, fontWeight: '600', marginHorizontal: 6 }}
        >
          {item.label}
        </Button>
      ))}
    </View>
  );
}

// Khung chi phí trong form thao tác: nhãn nhỏ + số tiền lớn, dễ đối chiếu khi nhập.
export function CostInfo({ label, value }: { label: string; value: string }) {
  return (
    <View
      style={{
        backgroundColor: c.tint,
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        gap: 2,
      }}
    >
      <Text style={{ color: c.muted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: c.primary, fontSize: 20, lineHeight: 26, fontWeight: '700' }}>
        {value}
      </Text>
    </View>
  );
}
