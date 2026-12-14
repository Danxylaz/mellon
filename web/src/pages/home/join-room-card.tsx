import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.tsx';
import { Field, FieldError, FieldLabel } from '@/components/ui/field.tsx';
import { Input } from '@/components/ui/input.tsx';
import { getRoom } from '@/lib/api.ts';
import { useOpenPage } from '@/lib/navigation.tsx';
import { parseRoomCode } from '@/lib/room-code.ts';
import { cleanNick } from '../../ui.ts';
import { NicknameField, useNicknameField } from './nickname-field.tsx';

interface Props {
  nickname: string;
  saveNickname: (name: string) => void;
}

type Errors = { code?: string; name?: string; form?: string };

/** "Rejoindre des amis": room code (or invite link), nickname, then the room. */
export function JoinRoomCard({ nickname, saveNickname }: Props) {
  const [code, setCode] = useState('');
  const name = useNicknameField(nickname);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const openPage = useOpenPage();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseRoomCode(code);
    const clean = cleanNick(name.value);
    const next: Errors = {
      code: parsed ? undefined : code.trim() ? 'Un code de salon fait 6 caractères, par exemple K7F-2QX.' : 'Entre le code du salon.',
      name: clean ? undefined : 'Choisis un pseudo.',
    };
    setErrors(next);
    if (next.code) return codeInput.current?.focus();
    if (next.name) return nameInput.current?.focus();

    setPending(true);
    try {
      if (!(await getRoom(parsed!))) {
        setErrors({ code: 'Ce salon n’existe pas (ou plus). Vérifie le code ?' });
        setPending(false);
        codeInput.current?.focus();
        return;
      }
      saveNickname(clean);
      openPage(`/r/${parsed}`);
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : String(err) });
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle id="join-title">Rejoindre des amis</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-5" onSubmit={onSubmit} noValidate aria-labelledby="join-title">
          <Field data-invalid={!!errors.code || undefined}>
            <FieldLabel htmlFor="join-code">Code du salon</FieldLabel>
            <Input
              ref={codeInput}
              id="join-code"
              variant="code"
              value={code}
              // A code is shown in capitals; a pasted invite link is left as is.
              onChange={(e) => {
                const v = e.target.value;
                setCode(v.includes('/') ? v : v.toUpperCase());
                setErrors((prev) => ({ ...prev, code: undefined }));
              }}
              placeholder="K7F-2QX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="next"
              aria-invalid={!!errors.code || undefined}
              aria-describedby={errors.code ? 'join-code-error' : undefined}
            />
            {errors.code && <FieldError id="join-code-error">{errors.code}</FieldError>}
          </Field>
          <NicknameField
            id="join-name"
            inputRef={nameInput}
            value={name.value}
            onChange={(v) => {
              name.onChange(v);
              setErrors((prev) => ({ ...prev, name: undefined }));
            }}
            error={errors.name}
          />
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? 'Vérification…' : 'Entrer'}
          </Button>
          {errors.form && <FieldError>{errors.form}</FieldError>}
        </form>
      </CardContent>
    </Card>
  );
}
