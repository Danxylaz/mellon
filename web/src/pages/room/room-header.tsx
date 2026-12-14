/**
 * Room header (DESIGN.md › Layout › Room): logo, room code, control mode, « Inviter ».
 */
import { ChevronDown, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ControlMode } from '../../../../shared/protocol.ts';
import { SiteHeader } from '@/components/site-header.tsx';
import { Badge } from '@/components/ui/badge.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { formatRoomCode } from '@/lib/room-code.ts';
import { useRoom } from './room-context.tsx';

export const MODE_LABEL: Record<ControlMode, string> = { host: 'hôte seul', all: 'tout le monde' };

/** « Contrôle : hôte seul ». The host gets a menu to change it; the others just read it. */
function ModeControl() {
  const { room, isHost, session } = useRoom();
  const label = (
    <>
      <span className="text-muted-foreground">Contrôle :</span> <span className="font-semibold">{MODE_LABEL[room.mode]}</span>
    </>
  );
  if (!isHost) return <p className="text-body-sm text-foreground">{label}</p>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Qui contrôle la lecture : ${MODE_LABEL[room.mode]}. Changer`}>
          {label}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56">
        <DropdownMenuLabel>Qui contrôle la lecture ?</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={room.mode} onValueChange={(v) => session.setMode(v as ControlMode)}>
          <DropdownMenuRadioItem value="host">Moi seul</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="all">Tout le monde</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function InviteButton() {
  const { code } = useRoom();
  async function copyLink() {
    const url = `${location.origin}/r/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Lien copié : envoie-le à tes amis.');
    } catch {
      // The clipboard needs HTTPS (or localhost): fall back to a prompt to copy from.
      window.prompt('Copie ce lien :', url);
    }
  }
  return (
    <Button onClick={copyLink} size="sm" aria-label="Inviter : copier le lien du salon" className="max-sm:w-11 max-sm:px-0">
      <Link2 aria-hidden="true" />
      <span className="max-sm:sr-only">Inviter</span>
    </Button>
  );
}

export function RoomHeader() {
  const { code } = useRoom();
  return (
    <SiteHeader
      aside={
        <Badge variant="code" aria-label={`Code du salon : ${formatRoomCode(code)}`}>
          {formatRoomCode(code)}
        </Badge>
      }
    >
      {/* Below 640px the mode moves into the « Sur le canapé » card (see MembersCard). */}
      <div className="hidden sm:block">
        <ModeControl />
      </div>
      <InviteButton />
    </SiteHeader>
  );
}
