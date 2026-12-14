/**
 * « Sur le canapé · N » (DESIGN.md › Participant row): avatar, nickname, state on the
 * right. A small menu on a row offers what can be done with it: change one's own
 * nickname, or (for the host) hand over control.
 */
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import type { ControlMode, MemberInfo } from '../../../../shared/protocol.ts';
import { Avatar, AvatarFallback } from '@/components/ui/avatar.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.tsx';
import { avatarTone } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { setNick } from '../../nickname.ts';
import { MODE_LABEL } from './room-header.tsx';
import { NameDialog } from './name-dialog.tsx';
import { useRoom } from './room-context.tsx';

function memberState(m: MemberInfo): { text: string; tone: 'host' | 'ok' | 'muted' } {
  if (!m.connected) return { text: 'reconnexion…', tone: 'muted' };
  if (m.isHost) return { text: 'hôte', tone: 'host' };
  switch (m.status) {
    case 'ready':
      return { text: 'prêt', tone: 'ok' };
    case 'loading':
      return { text: 'chargement…', tone: 'muted' };
    case 'buffering':
      return { text: 'mise en mémoire tampon…', tone: 'muted' };
    case 'ad':
      return { text: 'publicité en cours', tone: 'muted' };
  }
}

const STATE_TONE = { host: 'text-primary', ok: 'text-silver', muted: 'text-muted-foreground' } as const;

function MemberRow({ member, index, onRename }: { member: MemberInfo; index: number; onRename: () => void }) {
  const { me, isHost, session } = useRoom();
  const self = member.id === me?.id;
  const state = memberState(member);
  const canTransfer = isHost && !self && member.connected;

  return (
    <li className={cn('flex min-h-11 items-center gap-3', !member.connected && 'opacity-60')}>
      <Avatar>
        <AvatarFallback tone={avatarTone(index)} aria-hidden="true">
          {[...member.name][0]?.toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 truncate text-body text-foreground">
        {member.name}
        {self && <span className="text-muted-foreground"> (toi)</span>}
      </span>
      <span className={cn('shrink-0 text-caption', STATE_TONE[state.tone])}>{state.text}</span>
      {(self || canTransfer) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={self ? 'Mes options' : `Options pour ${member.name}`}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-56">
            {self ? (
              <DropdownMenuItem onSelect={onRename}>Changer de pseudo</DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => session.transferHost(member.id)}>Passer la main à {member.name}</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

/** Below 640px the header has no room for the control mode: it moves here. */
function MobileModeControl() {
  const { room, isHost, session } = useRoom();
  if (!isHost) {
    return (
      <p className="text-body-sm sm:hidden">
        <span className="text-muted-foreground">Contrôle :</span> <span className="font-semibold">{MODE_LABEL[room.mode]}</span>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 sm:hidden">
      <p id="mode-label" className="text-label text-muted-foreground">
        Qui contrôle la lecture ?
      </p>
      <ToggleGroup
        type="single"
        variant="segmented"
        aria-labelledby="mode-label"
        value={room.mode}
        // Radix sends '' when the active item is clicked again: keep the current mode.
        onValueChange={(v) => v && session.setMode(v as ControlMode)}
      >
        <ToggleGroupItem value="host">Moi seul</ToggleGroupItem>
        <ToggleGroupItem value="all">Tout le monde</ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

export function MembersCard() {
  const { room, me, session } = useRoom();
  const [renaming, setRenaming] = useState(false);
  const connected = room.members.filter((m) => m.connected).length;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Sur le canapé · {connected}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="flex flex-col gap-1" aria-label="Participants">
          {room.members.map((m, i) => (
            <MemberRow key={m.id} member={m} index={i} onRename={() => setRenaming(true)} />
          ))}
        </ul>
        <MobileModeControl />
      </CardContent>
      <NameDialog
        open={renaming}
        kind="rename"
        initial={me?.name ?? ''}
        hint="Il change aussi dans l’extension Mellon et dans tes autres onglets."
        onCancel={() => setRenaming(false)}
        onSubmit={(name) => {
          // Saved for every tab and the extension; this session sends it to the room.
          setNick(name);
          session.rename(name);
          setRenaming(false);
        }}
      />
    </Card>
  );
}
