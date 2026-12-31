import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { readJournal } from '../lib/journal';

const card = { backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' };
const LANGS = [
  ['fr-FR', 'Français'],
  ['en-US', 'Anglais'],
  ['es-ES', 'Espagnol'],
  ['ar-SA', 'Arabe'],
  ['de-DE', 'Allemand'],
] as const;

function say(text: string, lang = 'fr-FR') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  window.speechSynthesis.speak(u);
}

export function ToolsPage() {
  const [city, setCity] = useState('Ouagadougou');
  const [brief, setBrief] = useState('');
  const [text, setText] = useState('');
  const [to, setTo] = useState('en-US');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const briefing = async () => {
    setBusy(true);
    const trimmedCity = city.trim();
    let weather = 'La météo est indisponible.';
    if (trimmedCity) {
      try {
        const res = await apiFetch(`/api/weather/current?city=${encodeURIComponent(trimmedCity)}`);
        const d = await res.json().catch(() => ({}));
        const w = d?.weather;
        if (res.ok && d?.success && typeof w?.temperature === 'number') {
          weather = `À ${trimmedCity}, il fait ${Math.round(w.temperature)} degrés.`;
        }
      } catch {
        /* message par défaut */
      }
    }
    const today = new Date();
    const n = readJournal().filter(
      (e) => new Date(e.at).toDateString() === today.toDateString(),
    ).length;
    const msg = `Bonjour. Nous sommes le ${today.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}. ${weather} Actions enregistrées aujourd’hui : ${n}.`;
    setBrief(msg);
    say(msg);
    setBusy(false);
  };

  const translate = async () => {
    setBusy(true);
    setOut('');
    try {
      const name = LANGS.find(([c]) => c === to)?.[1] ?? 'Anglais';
      const res = await apiFetch('/api/grok/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enableTools: false,
          allowFallbackRouter: false,
          messages: [
            {
              role: 'user',
              content: `Traduis en ${name}. Réponds uniquement avec la traduction, sans commentaire ni action :\n« ${text} »`,
            },
          ],
        }),
      });
      const d = await res.json().catch(() => ({}));
      const reply = res.ok && d?.success && typeof d?.reply === 'string' ? d.reply.trim() : '';
      if (!reply) throw new Error();
      setOut(reply);
    } catch {
      setOut('Traduction indisponible. Vérifiez la connexion et la clé du service IA.');
    }
    setBusy(false);
  };

  const field = 'w-full rounded-lg border p-3 text-sm';
  const btn = 'rounded-lg border px-4 py-2 text-sm cursor-pointer';
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-2xl mx-auto space-y-4">
        <h1 className="text-xl font-semibold">Outils</h1>
        <section className="rounded-2xl border p-4 space-y-3" style={card}>
          <h2 className="font-semibold">Briefing</h2>
          <input
            aria-label="Ville"
            className={field}
            style={card}
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
          <button type="button" className={btn} style={card} disabled={busy} onClick={briefing}>
            Écouter le briefing
          </button>
          {brief && <p className="text-sm">{brief}</p>}
        </section>
        <section className="rounded-2xl border p-4 space-y-3" style={card}>
          <h2 className="font-semibold">Traducteur</h2>
          <textarea
            aria-label="Texte à traduire"
            className={field}
            style={card}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <select
            aria-label="Langue cible"
            className={field}
            style={card}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          >
            {LANGS.map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <button
              type="button"
              className={btn}
              style={card}
              disabled={busy || !text.trim()}
              onClick={translate}
            >
              Traduire
            </button>
            {out && (
              <button type="button" className={btn} style={card} onClick={() => say(out, to)}>
                Écouter
              </button>
            )}
          </div>
          {out && <p className="text-sm">{out}</p>}
        </section>
      </div>
    </div>
  );
}
