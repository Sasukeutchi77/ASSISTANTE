import { ShieldAlert, Check, X, Trash2 } from 'lucide-react';
import { AndroidActionConfirmation } from '../../types';
import { AndroidBridge } from '../../lib/android-bridge';

interface Props {
  confirmation: AndroidActionConfirmation | null;
  onConfirm: (confirmation: AndroidActionConfirmation) => void;
  onCancel: () => void;
}

export function SecurityConfirmationModal({ confirmation, onConfirm, onCancel }: Props) {
  if (!confirmation) return null;

  const getSeverityBadge = () => {
    switch (confirmation.severity) {
      case 'critical':
        return {
          bg: 'bg-rose-500/20 border-rose-500/40 text-rose-300',
          label: 'Action Critique',
        };
      case 'high':
        return {
          bg: 'bg-amber-500/20 border-amber-500/40 text-amber-300',
          label: 'Action Sensible',
        };
      default:
        return {
          bg: 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300',
          label: 'Confirmation Requise',
        };
    }
  };

  const badge = getSeverityBadge();

  const handleConfirm = () => {
    AndroidBridge.vibrate('warning');
    onConfirm(confirmation);
  };

  const handleCancel = () => {
    AndroidBridge.vibrate('light');
    onCancel();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div
        className="w-full max-w-md rounded-2xl p-6 shadow-2xl space-y-5"
        style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
        role="dialog"
        aria-modal="true"
      >
        {/* Header */}
        <div className="flex items-start gap-4">
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${badge.bg}`}>
                {badge.label}
              </span>
              <span className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                Sécurité Android
              </span>
            </div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
              {confirmation.title}
            </h3>
          </div>
        </div>

        {/* Prompt & Target Description */}
        <div
          className="p-4 rounded-xl space-y-2"
          style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
            {confirmation.prompt}
          </p>
          <div
            className="text-xs font-mono p-2.5 rounded-lg flex items-center gap-2"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <span className="truncate">{confirmation.targetDescription}</span>
          </div>
          <p className="text-[11px] leading-relaxed pt-1" style={{ color: 'var(--color-text-tertiary)' }}>
            Par mesure de protection sur votre appareil, aucune suppression ou action destructrice n'est exécutée sans votre accord explicite.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3 pt-1">
          <button
            onClick={handleCancel}
            className="flex-1 px-4 py-2.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <X className="w-4 h-4" />
            Annuler
          </button>
          <button
            onClick={handleConfirm}
            className="flex-1 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Confirmer
          </button>
        </div>
      </div>
    </div>
  );
}
