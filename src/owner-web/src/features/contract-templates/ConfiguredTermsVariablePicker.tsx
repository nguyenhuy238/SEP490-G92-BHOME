import { useRef } from 'react';
import { TemplateVariableLibrary } from './TemplateVariableLibrary';
import type { Field, Kind } from './templateApi';

export function ConfiguredTermsVariablePicker({
  kind,
  load,
  input,
  value,
  onChange,
  disabled,
}: {
  kind: Kind;
  load: (kind: Kind) => Promise<Field[]>;
  input: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const selection = useRef({ start: 0, end: 0 });
  return (
    <TemplateVariableLibrary
      kind={kind}
      load={load}
      disabled={disabled}
      onOpen={() => {
        selection.current = {
          start: input.current?.selectionStart ?? value.length,
          end: input.current?.selectionEnd ?? value.length,
        };
      }}
      onInsert={(token) => {
        const { start, end } = selection.current;
        onChange(value.slice(0, start) + token + value.slice(end));
        requestAnimationFrame(() => {
          input.current?.focus();
          input.current?.setSelectionRange(start + token.length, start + token.length);
        });
      }}
    />
  );
}
