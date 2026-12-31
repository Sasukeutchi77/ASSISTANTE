import { useState } from 'react';
import { androidApi } from '../lib/android/android-api';
import { readJournal, writeJournal, type JournalEntry } from '../lib/journal';

const card = { backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' };

export function JournalPage() {
  const [list, setList] = useState(readJournal);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const undo = async (entry: JournalEntry) => {
    if (!entry.undo) return;
    setBusy(entry.id);
    setError('');
    try {
      const r = await androidApi.executeAction(entry.undo);
      if (!r.success) throw new Error(r.spokenMessage);
      writeJournal(readJournal().map((e) => (e.id === entry.id ? { ...e, undo: undefined } : e)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Annulation impossible.');
    }
    setList(readJournal());
    setBusy('');
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-2xl mx-auto space-y-3">
        <h1 className="text-xl font-semibold">Journal des actions</h1>
        <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          Les actions Android lancées par Jarvis, enregistrées sur cet appareil.
        </p>
        {error && (
          <p role="alert" style={{ color: 'var(--color-error)' }}>
            {error}
          </p>
        )}
        {list.length === 0 && (
          <div className="rounded-2xl border p-5 text-sm" style={card}>
            Aucune action pour l’instant.
          </div>
        )}
        {list.map((e) => (
          <div key={e.id} className="rounded-2xl border p-4 flex items-center gap-3" style={card}>
            <div className="flex-1 min-w-0">
              <div className="text-sm break-words">{e.summary}</div>
              <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                {new Date(e.at).toLocaleString('fr-FR')} · {e.ok ? 'Réussie' : 'Échec'}
              </div>
            </div>
            {e.undo && (
              <button
                type="button"
                disabled={busy !== ''}
                onClick={() => undo(e)}
                className="rounded-lg border px-3 py-2 text-xs cursor-pointer"
                style={card}
              >
                Annuler
              </button>
            )}
          </div>
        ))}
        {list.length > 0 && (
          <button
            type="button"
            className="text-xs cursor-pointer"
            style={{ color: 'var(--color-error)' }}
            onClick={() => {
              writeJournal([]);
              setList([]);
            }}
          >
            Effacer le journal
          </button>
        )}
      </div>
    </div>
  );
}
