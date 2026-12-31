import type { ResolvedAndroidAction, AndroidApiExecutionResult } from './android/types';

export interface JournalEntry {
  id: string;
  at: number;
  summary: string;
  ok: boolean;
  undo?: ResolvedAndroidAction;
}

const KEY = 'jarvis_journal';

export function readJournal(): JournalEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function writeJournal(list: JournalEntry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 200)));
  } catch {
    /* stockage indisponible */
  }
}

/** Seules la lampe et le mode silencieux ont un inverse fiable. */
export function inverseOf(a: ResolvedAndroidAction): ResolvedAndroidAction | undefined {
  if (a.intentType !== 'TOGGLE_FLASHLIGHT' && a.intentType !== 'SET_SILENT_MODE') return undefined;
  const nextEnabled = !(a.parameters?.enabled ?? true);
  return {
    ...a,
    rawQuery: 'annulation',
    parameters:
      a.intentType === 'SET_SILENT_MODE'
        ? { enabled: nextEnabled, mode: nextEnabled ? 'silent' : 'normal' }
        : { enabled: nextEnabled },
  };
}

// On garde le résumé, jamais les paramètres sensibles ni les données lues.
export function logAction(a: ResolvedAndroidAction, r: AndroidApiExecutionResult) {
  writeJournal([
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: Date.now(),
      summary: r.actionSummary,
      ok: r.success,
      undo: r.success ? inverseOf(a) : undefined,
    },
    ...readJournal(),
  ]);
}
