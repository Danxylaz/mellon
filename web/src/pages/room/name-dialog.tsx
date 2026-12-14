/**
 * The nickname dialog, in its two uses:
 *  - « Entrer dans le salon »: arriving by a direct link without a saved nickname. It
 *    cannot be dismissed (no ✕, Escape and outside clicks do nothing): a name is needed;
 *  - « Changer de pseudo »: from one's own row in « Sur le canapé ».
 */
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import { Field, FieldError, FieldLabel } from '@/components/ui/field.tsx';
import { Input } from '@/components/ui/input.tsx';
import { LIMITS } from '../../../../shared/protocol.ts';
import { cleanNick } from '../../ui.ts';

interface NameDialogProps {
  open: boolean;
  kind: 'enter' | 'rename';
  initial: string;
  /** Text under the title: who is already there, or where the name also changes. */
  hint: string;
  onSubmit: (name: string) => void;
  /** Rename only: close without changing anything. */
  onCancel?: () => void;
}

export function NameDialog({ open, kind, initial, hint, onSubmit, onCancel }: NameDialogProps) {
  const required = kind === 'enter';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !required && onCancel?.()}>
      <DialogContent
        showCloseButton={!required}
        onEscapeKeyDown={(e) => required && e.preventDefault()}
        onInteractOutside={(e) => required && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{required ? 'Entrer dans le salon' : 'Changer de pseudo'}</DialogTitle>
          <DialogDescription>{hint}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open: the field starts from `initial` every time. */}
        {open && <NameForm kind={kind} initial={initial} onSubmit={onSubmit} onCancel={onCancel} />}
      </DialogContent>
    </Dialog>
  );
}

function NameForm({ kind, initial, onSubmit, onCancel }: Omit<NameDialogProps, 'open' | 'hint'>) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = cleanNick(value);
    if (!name) {
      setValue('');
      setError(true);
      return;
    }
    onSubmit(name);
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field data-invalid={error || undefined}>
        <FieldLabel htmlFor="room-name">Ton pseudo</FieldLabel>
        <Input
          id="room-name"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(false);
          }}
          onFocus={(e) => e.currentTarget.select()}
          maxLength={LIMITS.nameMax}
          autoComplete="nickname"
          autoFocus
          enterKeyHint="go"
          aria-invalid={error || undefined}
          aria-describedby={error ? 'room-name-error' : undefined}
        />
        {error && <FieldError id="room-name-error">Choisis un pseudo.</FieldError>}
      </Field>
      <DialogFooter>
        {kind === 'rename' && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
        <Button type="submit">{kind === 'enter' ? 'Entrer' : 'Valider'}</Button>
      </DialogFooter>
    </form>
  );
}
