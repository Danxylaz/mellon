import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.tsx';
import { Field, FieldError, FieldLabel } from '@/components/ui/field.tsx';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.tsx';
import { createRoom } from '@/lib/api.ts';
import { useOpenPage } from '@/lib/navigation.tsx';
import type { ControlMode } from '../../../../shared/protocol.ts';
import { cleanNick } from '../../ui.ts';
import { NicknameField, useNicknameField } from './nickname-field.tsx';

interface Props {
  nickname: string;
  saveNickname: (name: string) => void;
}

/** "Créer un salon": nickname, who controls playback, then the new room. */
export function CreateRoomCard({ nickname, saveNickname }: Props) {
  const name = useNicknameField(nickname);
  const [mode, setMode] = useState<ControlMode>('host');
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [pending, setPending] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const openPage = useOpenPage();

  async function onSubmit(e: FormEvent) {
    e.preventDefault(); // we handle the submission ourselves (no page reload)
    setFormError(undefined);
    const clean = cleanNick(name.value);
    if (!clean) {
      setNameError('Choisis un pseudo.');
      nameInput.current?.focus();
      return;
    }
    setNameError(undefined);
    setPending(true);
    try {
      const code = await createRoom(mode);
      saveNickname(clean);
      openPage(`/r/${code}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle id="create-title">Créer un salon</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-5" onSubmit={onSubmit} noValidate aria-labelledby="create-title">
          <NicknameField
            id="create-name"
            inputRef={nameInput}
            value={name.value}
            onChange={(v) => {
              name.onChange(v);
              setNameError(undefined);
            }}
            error={nameError}
          />
          <Field>
            <FieldLabel id="create-mode">Qui contrôle la lecture ?</FieldLabel>
            {/* Radix lets the active segment be deselected (value ""): ignore that. */}
            <ToggleGroup
              type="single"
              variant="segmented"
              value={mode}
              onValueChange={(v) => v && setMode(v as ControlMode)}
              aria-labelledby="create-mode"
            >
              <ToggleGroupItem value="host">Moi seul</ToggleGroupItem>
              <ToggleGroupItem value="all">Tout le monde</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Button type="submit" disabled={pending}>
            {pending ? 'Création…' : 'Créer le salon'}
          </Button>
          {formError && <FieldError>{formError}</FieldError>}
        </form>
      </CardContent>
    </Card>
  );
}
