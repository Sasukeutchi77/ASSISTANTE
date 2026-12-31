import { X, ShieldCheck } from 'lucide-react';

interface Props {
  onClose: () => void;
}

export function OptInModal({ onClose }: Props) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-md w-full p-6 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[var(--color-accent)] font-semibold text-sm">
            <ShieldCheck className="w-5 h-5" />
            <span>Confidentialité & Télémétrie</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 rounded-lg text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-[var(--color-bg-secondary)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
          Pour répondre, l’assistant peut envoyer vos demandes, et les contenus que vous partagez, à des services externes (IA, recherche web, météo). Une mesure d’usage peut aussi être active. Évitez de partager des informations sensibles.
        </p>

        <button
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] font-semibold text-xs transition-opacity cursor-pointer"
        >
          Compris
        </button>
      </div>
    </div>
  );
}
