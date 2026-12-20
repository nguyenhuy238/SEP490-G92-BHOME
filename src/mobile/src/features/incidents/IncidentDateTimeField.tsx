import React, { useState } from 'react';
import { View } from 'react-native';
import { TextInput } from 'react-native-paper';
import { inputDate } from '../../lib/identity';
import { IncidentDateTimePicker } from './IncidentDateTimePicker';

export function incidentLocalTime(timestamp = Date.now(), minutesAhead = 0) {
  return (
    new Date(timestamp + 7 * 3600000 + minutesAhead * 60000).toISOString().slice(0, 16) +
    ':00+07:00'
  );
}

const pad = (value: number) => String(value).padStart(2, '0');

// "2026-12-20T07:37:00+07:00" -> "20/12/2026 07:37"
function display(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return '';
  return `${value.slice(0, 10).split('-').reverse().join('/')} ${value.slice(11, 16)}`;
}

// Bố cục mới: một ô ngày-giờ (nhập "dd/mm/yyyy hh:mm" hoặc chọn bằng nút lịch)
// thay cho ba ô ngày / giờ / phút. Giá trị gửi đi vẫn theo giờ Việt Nam (+07:00).
export function IncidentDateTimeField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState(display(value));
  const hour = Number(value.slice(11, 13)) || 0;
  const minute = Number(value.slice(14, 16)) || 0;
  let calendarDay: Date | undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const [y, m, d] = value.slice(0, 10).split('-').map(Number);
    calendarDay = new Date(y, m - 1, d, 12);
  }
  function update(next: string) {
    setText(next);
    const match = /^\s*(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+(\d{1,2}):(\d{2}))?\s*$/.exec(next);
    if (!match) return onChange('');
    const h = match[2] === undefined ? hour : Number(match[2]);
    const m = match[3] === undefined ? minute : Number(match[3]);
    if (h > 23 || m > 59) return onChange('');
    try {
      const day = inputDate(match[1]);
      onChange(day ? `${day}T${pad(h)}:${pad(m)}:00+07:00` : '');
    } catch {
      onChange('');
    }
  }
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <View style={{ flex: 1 }}>
          <TextInput
            mode="outlined"
            label={label}
            accessibilityLabel={label}
            placeholder="dd/mm/yyyy hh:mm"
            keyboardType="numbers-and-punctuation"
            value={text}
            onChangeText={update}
            disabled={disabled}
            error={!!text && !value}
            style={{ backgroundColor: '#ffffff' }}
          />
        </View>
        <IncidentDateTimePicker
          label={label}
          date={calendarDay}
          hours={hour}
          minutes={minute}
          disabled={disabled}
          onPick={(day, h, m) =>
            update(
              `${pad(day.getDate())}/${pad(day.getMonth() + 1)}/${day.getFullYear()} ${pad(h)}:${pad(m)}`,
            )
          }
        />
      </View>
    </View>
  );
}
