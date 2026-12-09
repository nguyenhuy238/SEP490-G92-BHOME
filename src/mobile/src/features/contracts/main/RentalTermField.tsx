import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import {
  displayContractDate,
  rentalTermEnd,
} from '../../../../../../packages/client-core/src/contracts';

// Shared by direct rental drafts and Holding conversion; both use the same term boundaries.
export function RentalTermField({
  startDate,
  endDate,
  disabled,
  onChange,
}: {
  startDate: string;
  endDate: string;
  disabled: boolean;
  onChange: (endDate: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = ([6, 12] as const).map((months) => ({
    label: months === 6 ? '6 tháng' : '1 năm',
    date: rentalTermEnd(startDate, months),
  }));
  return (
    <>
      <Button
        mode="outlined"
        icon={open ? 'chevron-up' : 'chevron-down'}
        accessibilityLabel="Kỳ thuê"
        accessibilityState={{ expanded: open }}
        contentStyle={styles.trigger}
        disabled={disabled}
        onPress={() => setOpen((value) => !value)}
      >
        {options.find((option) => option.date === endDate)?.label ?? 'Chọn kỳ thuê'}
      </Button>
      {open && (
        <View style={styles.options}>
          {options.map((option) => (
            <Button
              key={option.label}
              disabled={disabled}
              accessibilityState={{ selected: endDate === option.date }}
              contentStyle={styles.option}
              onPress={() => {
                onChange(option.date);
                setOpen(false);
              }}
            >
              {option.label}
            </Button>
          ))}
        </View>
      )}
      <Text>
        {displayContractDate(startDate)} – {displayContractDate(endDate)}
      </Text>
      <Text>Ngày kết thúc được tính trong thời hạn thuê.</Text>
    </>
  );
}
const styles = StyleSheet.create({
  trigger: { flexDirection: 'row-reverse', justifyContent: 'space-between', minHeight: 48 },
  options: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, overflow: 'hidden' },
  option: { justifyContent: 'flex-start', minHeight: 48 },
});
