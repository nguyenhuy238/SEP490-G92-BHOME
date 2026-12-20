import React, { useState } from 'react';
import { IconButton } from 'react-native-paper';
import { DatePickerModal, TimePickerModal } from 'react-native-paper-dates';
import { colors as c } from '../../theme/theme';

// Nút lịch của ô ngày-giờ: chọn ngày rồi chọn giờ (24h) trong hai hộp chọn liên tiếp.
export function IncidentDateTimePicker({
  date,
  hours,
  minutes,
  disabled,
  label,
  onPick,
}: {
  date?: Date;
  hours: number;
  minutes: number;
  disabled: boolean;
  label: string;
  onPick: (day: Date, hours: number, minutes: number) => void;
}) {
  const [step, setStep] = useState<'' | 'date' | 'time'>('');
  const [day, setDay] = useState<Date | undefined>(date);
  return (
    <>
      <IconButton
        icon="calendar-clock"
        iconColor={c.primary}
        accessibilityLabel={`Chọn ${label.toLowerCase()}`}
        disabled={disabled}
        onPress={() => {
          setDay(date);
          setStep('date');
        }}
      />
      <DatePickerModal
        locale="vi"
        mode="single"
        label={label}
        saveLabel="Tiếp: chọn giờ"
        visible={step === 'date'}
        date={day}
        onDismiss={() => setStep('')}
        onConfirm={({ date: picked }) => {
          if (!picked) return setStep('');
          setDay(picked);
          setStep('time');
        }}
      />
      <TimePickerModal
        locale="vi"
        label="Chọn giờ"
        cancelLabel="Hủy"
        confirmLabel="Xong"
        use24HourClock
        visible={step === 'time'}
        hours={hours}
        minutes={minutes}
        onDismiss={() => setStep('')}
        onConfirm={({ hours: h, minutes: m }) => {
          setStep('');
          if (day) onPick(day, h, m);
        }}
      />
    </>
  );
}
