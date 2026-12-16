import React, { useState } from 'react';
import { 
  Phone, 
  PhoneCall, 
  Delete, 
  Bell, 
  Volume2, 
  X, 
  Sun, 
  Wind, 
  Droplets,
} from 'lucide-react';
import { toast } from 'sonner';
import { AndroidBridge } from '../../lib/android-bridge';

/* ----------------------------------------------------
   1. Phone Dialer Modal
---------------------------------------------------- */
interface PhoneDialerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlaceCall?: (phoneNumber: string) => void;
}

export const PhoneDialerModal: React.FC<PhoneDialerModalProps> = ({
  isOpen,
  onClose,
  onPlaceCall,
}) => {
  const [number, setNumber] = useState('');

  if (!isOpen) return null;

  const handleDigit = (digit: string) => {
    if (number.length < 16) {
      setNumber((prev) => prev + digit);
    }
  };

  const handleDelete = () => {
    setNumber((prev) => prev.slice(0, -1));
  };

  const handleCall = async () => {
    if (!number) {
      toast.error('Veuillez composer un numéro');
      return;
    }
    const res = await AndroidBridge.makePhoneCall(number);
    if (res.success) {
      toast.success(res.message || `Appel en cours vers ${number}...`);
    } else {
      toast.error(res.message || 'Impossible de lancer l’appel.');
    }
    if (onPlaceCall) onPlaceCall(number);
    onClose();
  };

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto p-4 sm:p-5 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl relative text-[var(--color-text)]">
        <button
          onClick={onClose}
          aria-label="Fermer"
          className="absolute top-3 right-3 p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 mb-4 pr-10">
          <Phone className="w-4 h-4 text-[var(--color-accent)]" />
          <h3 className="font-semibold text-sm tracking-tight text-[var(--color-text)]">
            Numéroteur Android
          </h3>
        </div>

        {/* Display Screen */}
        <div className="w-full h-12 px-3.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] flex items-center justify-between font-mono text-lg text-[var(--color-text)] tracking-widest mb-4 tabular-nums">
          <span className="truncate">{number || <span className="text-[var(--color-text-tertiary)] text-sm tracking-normal font-sans">Composer un numéro...</span>}</span>
          {number && (
            <button
              onClick={handleDelete}
              aria-label="Effacer le dernier chiffre"
              className="p-2 text-[var(--color-text-secondary)] hover:text-rose-500 transition-colors cursor-pointer"
            >
              <Delete className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Keypad Grid */}
        <div className="grid grid-cols-3 gap-2.5 mb-4">
          {digits.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => handleDigit(d)}
              className="py-3 min-h-[48px] rounded-xl bg-[var(--color-bg-secondary)] hover:bg-[var(--color-accent-subtle)] border border-[var(--color-border)] hover:border-[var(--color-accent)]/40 text-base font-mono font-semibold text-[var(--color-text)] hover:text-[var(--color-accent)] transition-colors active:scale-95 cursor-pointer"
            >
              {d}
            </button>
          ))}
        </div>

        {/* Action Button */}
        <button
          type="button"
          onClick={handleCall}
          className="w-full py-3 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors active:scale-95 cursor-pointer"
        >
          <PhoneCall className="w-4 h-4" />
          <span>Lancer l'appel</span>
        </button>
      </div>
    </div>
  );
};

/* ----------------------------------------------------
   2. Notifications Reader Modal
---------------------------------------------------- */
interface NotificationItem {
  id: string;
  app: string;
  sender: string;
  message: string;
  time: string;
}

interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReadVocal?: (text: string) => void;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  onClose,
  onReadVocal,
}) => {
  const [notifications] = useState<NotificationItem[]>([
    {
      id: '1',
      app: 'WhatsApp',
      sender: 'Marc Durant',
      message: 'On se retrouve au bureau à 14h30 pour la réunion technique ?',
      time: 'Il y a 5 min',
    },
    {
      id: '2',
      app: 'Google Agenda',
      sender: 'Rappel Événement',
      message: 'Revue de projet dans 45 minutes.',
      time: 'Il y a 20 min',
    },
    {
      id: '3',
      app: 'Système Android',
      sender: 'Sécurité Téléphone',
      message: 'Sauvegarde automatique des données réussie.',
      time: 'Il y a 1 heure',
    },
  ]);

  if (!isOpen) return null;

  const handleReadAll = () => {
    const summary = notifications
      .map((n) => `De ${n.sender} sur ${n.app}: ${n.message}`)
      .join('. ');
    toast.success('Lecture vocale des notifications...');
    if (onReadVocal) {
      onReadVocal(`Voici vos dernières notifications : ${summary}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-md p-4 sm:p-5 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl relative text-[var(--color-text)] max-h-[88dvh] flex flex-col">
        <button
          onClick={onClose}
          aria-label="Fermer"
          className="absolute top-3 right-3 p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-border)] mb-4 pr-11 flex-wrap">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-500" />
            <h3 className="font-semibold text-sm text-[var(--color-text)]">
              Notifications Android
            </h3>
          </div>
          <button
            onClick={handleReadAll}
            className="px-3 py-1.5 min-h-[38px] rounded-lg bg-[var(--color-accent)] hover:opacity-90 text-xs font-semibold text-[var(--color-on-accent)] flex items-center gap-1.5 transition-opacity cursor-pointer active:scale-95"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Lire tout</span>
          </button>
        </div>

        {/* Notifications List */}
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
          {notifications.map((n) => (
            <div
              key={n.id}
              className="p-3 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-accent)]">
                  {n.app}
                </span>
                <span className="text-[10px] text-[var(--color-text-tertiary)] font-mono">{n.time}</span>
              </div>
              <div className="font-semibold text-xs text-[var(--color-text)]">{n.sender}</div>
              <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">{n.message}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ----------------------------------------------------
   3. Detailed Weather Modal
---------------------------------------------------- */
interface WeatherModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const WeatherModal: React.FC<WeatherModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto p-4 sm:p-5 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl relative text-[var(--color-text)]">
        <button
          onClick={onClose}
          aria-label="Fermer"
          className="absolute top-3 right-3 p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 mb-4 pr-10">
          <Sun className="w-4 h-4 text-amber-500" />
          <h3 className="font-semibold text-sm text-[var(--color-text)]">
            Météo locale
          </h3>
        </div>

        {/* Current Weather Card */}
        <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] mb-3 text-center">
          <span className="text-[11px] font-mono text-[var(--color-accent)] uppercase tracking-wider block mb-1">
            Localisation actuelle
          </span>
          <div className="text-3xl font-bold font-mono text-[var(--color-text)] mb-1 tabular-nums">28°C</div>
          <div className="text-xs text-[var(--color-text-secondary)]">Ciel dégagé • Ensoleillé</div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)]">
            <Droplets className="w-4 h-4 text-[var(--color-accent)] mx-auto mb-1" />
            <span className="text-[10px] text-[var(--color-text-secondary)] block">Humidité</span>
            <span className="font-semibold text-[var(--color-text)] tabular-nums">62%</span>
          </div>

          <div className="p-2.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)]">
            <Wind className="w-4 h-4 text-sky-500 mx-auto mb-1" />
            <span className="text-[10px] text-[var(--color-text-secondary)] block">Vent</span>
            <span className="font-semibold text-[var(--color-text)] tabular-nums">14 km/h</span>
          </div>

          <div className="p-2.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)]">
            <Sun className="w-4 h-4 text-amber-500 mx-auto mb-1" />
            <span className="text-[10px] text-[var(--color-text-secondary)] block">Indice UV</span>
            <span className="font-semibold text-[var(--color-text)]">Modéré (4)</span>
          </div>
        </div>
      </div>
    </div>
  );
};
