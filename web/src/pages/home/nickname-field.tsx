import { useState, type Ref } from 'react';
import { Field, FieldError, FieldLabel } from '@/components/ui/field.tsx';
import { Input } from '@/components/ui/input.tsx';
import { LIMITS } from '../../../../shared/protocol.ts';

/**
 * State of a "Ton pseudo" field. `typed` holds only what the person typed (null until
 * then); the displayed value is derived: what they typed, otherwise the saved nickname.
 * So the field follows the nickname (even when it changes in the extension) until the
 * person starts typing, without copying state around in an effect.
 */
export function useNicknameField(saved: string) {
  const [typed, setTyped] = useState<string | null>(null);
  return { value: typed ?? saved, onChange: setTyped };
}

interface NicknameFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function NicknameField({ id, value, onChange, error, inputRef }: NicknameFieldProps) {
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>Ton pseudo</FieldLabel>
      <Input
        ref={inputRef}
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={LIMITS.nameMax}
        autoComplete="nickname"
        enterKeyHint="go"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}
