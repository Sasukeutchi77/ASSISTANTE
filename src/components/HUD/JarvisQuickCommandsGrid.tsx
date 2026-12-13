import React from 'react';
import {
  Mic,
  MessageSquare,
  Bell,
  Monitor,
  Zap,
  Smartphone,
  ArrowUpRight,
} from 'lucide-react';

export interface QuickCommandItem {
  id: string;
  title: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accentColor: string;
  borderColor: string;
  action: () => void;
}

interface JarvisQuickCommandsGridProps {
  onOpenAssistant: () => void;
  onOpenMessages: () => void;
  onOpenNotifications: () => void;
  onOpenScreenVision?: () => void;
  onOpenPhone?: () => void;
  onOpenWeather?: () => void;
  onOpenSearch?: () => void;
  onOpenAutomations: () => void;
  onOpenMemory?: () => void;
  onOpenSettings?: () => void;
  onOpenDevice?: () => void;
  notificationCount?: number;
  className?: string;
}

export const JarvisQuickCommandsGrid: React.FC<JarvisQuickCommandsGridProps> = ({
  onOpenAssistant,
  onOpenMessages,
  onOpenNotifications,
  onOpenScreenVision,
  onOpenPhone,
  onOpenAutomations,
  onOpenDevice,
  onOpenSettings,
  className = '',
}) => {
  const commands: QuickCommandItem[] = [
    {
      id: 'assistant',
      title: 'Assistant vocal',
      sub: 'Parler en direct',
      icon: Mic,
      accentColor: 'text-cyan-400',
      borderColor: 'hover:border-cyan-400/60',
      action: onOpenAssistant,
    },
    {
      id: 'messages',
      title: 'Messages & Appels',
      sub: 'SMS, WhatsApp, appels',
      icon: MessageSquare,
      accentColor: 'text-emerald-400',
      borderColor: 'hover:border-emerald-400/60',
      action: onOpenMessages,
    },
    {
      id: 'screen_vision',
      title: 'Screen Vision',
      sub: 'Voir votre écran',
      icon: Monitor,
      accentColor: 'text-sky-400',
      borderColor: 'hover:border-sky-400/60',
      action: onOpenScreenVision || onOpenPhone || onOpenAssistant,
    },
    {
      id: 'notifications',
      title: 'Notifications',
      sub: 'Alertes reçues',
      icon: Bell,
      accentColor: 'text-amber-400',
      borderColor: 'hover:border-amber-400/60',
      action: onOpenNotifications,
    },
    {
      id: 'automations',
      title: 'Routines',
      sub: 'Rappels et tâches',
      icon: Zap,
      accentColor: 'text-orange-400',
      borderColor: 'hover:border-orange-400/60',
      action: onOpenAutomations,
    },
    {
      id: 'device',
      title: 'Téléphone',
      sub: 'Contrôle et réglages',
      icon: Smartphone,
      accentColor: 'text-slate-200',
      borderColor: 'hover:border-slate-500',
      action: onOpenDevice || onOpenSettings || onOpenPhone || onOpenAssistant,
    },
  ];

  return (
    <div className={`w-full select-none ${className}`}>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {commands.map((cmd) => {
          const Icon = cmd.icon;
          return (
            <button
              key={cmd.id}
              type="button"
              onClick={cmd.action}
              className={`group relative p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/90 text-left transition-colors flex flex-col justify-between cursor-pointer ${cmd.borderColor}`}
            >
              <div className="flex items-center justify-between w-full mb-2">
                <div className={`p-1.5 rounded-lg bg-slate-900 border border-slate-800 ${cmd.accentColor}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-cyan-400 transition-colors" />
              </div>

              <div className="w-full">
                <span className="text-xs sm:text-sm font-semibold text-slate-100 block truncate">
                  {cmd.title}
                </span>
                <span className="text-[11px] text-slate-400 block truncate">
                  {cmd.sub}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
