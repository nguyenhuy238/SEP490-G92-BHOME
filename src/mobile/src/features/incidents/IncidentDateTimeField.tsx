import React, { useState } from 'react';
import { IdentityDateField } from '../../components/IdentityDateField';
import { ChoiceField } from '../../components/WorkflowControls';
import { inputDate } from '../../lib/identity';

export function incidentLocalTime(timestamp = Date.now(), minutesAhead = 0) {
  return (
    new Date(timestamp + 7 * 3600000 + minutesAhead * 60000).toISOString().slice(0, 16) +
    ':00+07:00'
  );
}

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
  const [date, setDate] = useState(value.slice(0, 10).split('-').reverse().join('/'));
  const hour = value.slice(11, 13) || '00';
  const minute = value.slice(14, 16) || '00';
  function update(day: string, h: string, m: string) {
    setDate(day);
    try {
      const parsed = inputDate(day);
      onChange(parsed ? `${parsed}T${h}:${m}:00+07:00` : '');
    } catch {
      onChange('');
    }
  }
  const options = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const id = String(index).padStart(2, '0');
      return { id, label: id };
    });
  return (
    <>
      <IdentityDateField
        label={label}
        accessibilityLabel={label}
        value={date}
        onChange={(day) => update(day, hour, minute)}
        disabled={disabled}
      />
      <ChoiceField
        label={`${label} - giờ`}
        value={hour}
        options={options(24)}
        onChange={(h) => update(date, h, minute)}
        disabled={disabled}
      />
      <ChoiceField
        label={`${label} - phút`}
        value={minute}
        options={options(60)}
        onChange={(m) => update(date, hour, m)}
        disabled={disabled}
      />
    </>
  );
}
