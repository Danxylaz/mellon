/** Page d'accueil : créer ou rejoindre un salon. */
import { $, extractRoomCode, store } from './ui.ts';

const createForm = $<HTMLFormElement>('create-form');
const joinForm = $<HTMLFormElement>('join-form');

function showError(id: string, message: string | null): void {
  const el = $(id);
  el.textContent = message ?? '';
  el.hidden = !message;
}

createForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('create-error', null);
  const button = createForm.querySelector('button')!;
  button.disabled = true;
  try {
    const mode = new FormData(createForm).get('mode');
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? 'Erreur inconnue.');
    // Le jeton d'hôte reste dans ce navigateur : il permet de reprendre la main
    // si on recharge la page ou si on perd la connexion.
    store.set(`mellon.host.${body.code}`, body.hostToken);
    location.href = `/r/${body.code}`;
  } catch (err) {
    showError('create-error', err instanceof Error ? err.message : String(err));
    button.disabled = false;
  }
});

joinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('join-error', null);
  const code = extractRoomCode($<HTMLInputElement>('join-code').value);
  if (!code) return showError('join-error', 'Un code de salon fait 6 caractères, par exemple K7M2QX.');
  const res = await fetch(`/api/rooms/${code}`);
  if (res.status === 404) return showError('join-error', "Ce salon n'existe pas (ou plus). Vérifie le code ?");
  location.href = `/r/${code}`;
});
