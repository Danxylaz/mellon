/**
 * The room chat (DESIGN.md › Chat message): nickname in bold in its avatar color, then the
 * text; system messages centered and muted. Messages are always text, never HTML (React
 * escapes them; linkify() only turns http(s) links into <a>).
 */
import { ArrowRight } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { LIMITS, type ChatMessage, type MemberInfo } from '../../../../shared/protocol.ts';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.tsx';
import { Input } from '@/components/ui/input.tsx';
import { ScrollArea } from '@/components/ui/scroll-area.tsx';
import { avatarTone } from '@/lib/format.ts';
import { linkify } from '@/lib/linkify.tsx';
import { useRoom } from './room-context.tsx';

// Full class names written out, so Tailwind finds them in the source.
const NAME_COLOR = { 1: 'text-avatar-1', 2: 'text-avatar-2', 3: 'text-avatar-3', 4: 'text-avatar-4' } as const;

/** A message's author color: the avatar color of the member with that id (or name). */
function nameColor(msg: ChatMessage, members: MemberInfo[]): string {
  let index = members.findIndex((m) => m.id === msg.from);
  if (index < 0) index = members.findIndex((m) => m.name === msg.name);
  return index < 0 ? 'text-muted-foreground' : NAME_COLOR[avatarTone(index)];
}

const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

function Message({ msg, members }: { msg: ChatMessage; members: MemberInfo[] }) {
  if (msg.system) {
    return <li className="py-1 text-center text-caption text-muted-foreground">{msg.text}</li>;
  }
  return (
    <li className="text-body break-words text-foreground" title={timeFormat.format(msg.at)}>
      <span className={`font-semibold ${nameColor(msg, members)}`}>{msg.name}</span> {linkify(msg.text)}
    </li>
  );
}

export function ChatCard() {
  const { state, room, session } = useRoom();
  const you = state.you;
  const [text, setText] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const messages = state.messages;
  const last = messages.at(-1);

  // After a new message is drawn (layout effect: before the browser paints, so no jump),
  // follow it if the reader was already at the bottom, or if it is our own.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (el && (atBottom.current || last?.from === you)) el.scrollTop = el.scrollHeight;
  }, [last, you]);

  function send(e: FormEvent) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    session.chat(clean);
    setText('');
  }

  return (
    <Card size="sm" className="h-96 md:h-auto md:min-h-72 md:flex-1">
      <CardHeader>
        <CardTitle id="chat-title">Chat</CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3">
        <ScrollArea
          className="min-h-0 flex-1"
          viewportRef={viewport}
          onScrollCapture={() => {
            const el = viewport.current;
            if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          <ol className="flex flex-col gap-2 pr-3" aria-labelledby="chat-title" aria-live="polite" aria-relevant="additions">
            {messages.map((m) => (
              <Message key={m.id} msg={m} members={room.members} />
            ))}
          </ol>
        </ScrollArea>
        <form onSubmit={send} className="flex items-center gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <Input
            id="chat-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Écris un message…"
            maxLength={LIMITS.chatMax}
            autoComplete="off"
            enterKeyHint="send"
          />
          <Button type="submit" size="icon" aria-label="Envoyer">
            <ArrowRight aria-hidden="true" />
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
