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
      sub: 'Mode plein écran mains libres',
      icon: Mic,
      action: onOpenAssistant,
    },
    {
      id: 'messages',
      title: 'Messages & Appels',
      sub: 'SMS, WhatsApp et appels',
      icon: MessageSquare,
      action: onOpenMessages,
    },
    {
      id: 'screen_vision',
      title: 'Screen Vision',
      sub: 'Analyser l’écran en direct',
      icon: Monitor,
      action: onOpenScreenVision || onOpenPhone || onOpenAssistant,
    },
    {
      id: 'notifications',
      title: 'Notifications',
      sub: 'Alertes et résumés vocaux',
      icon: Bell,
      action: onOpenNotifications,
    },
    {
      id: 'automations',
      title: 'Routines',
      sub: 'Rappels et règles automatiques',
      icon: Zap,
      action: onOpenAutomations,
    },
    {
      id: 'device',
      title: 'Téléphone',
      sub: 'Contrôle et réglages Android',
      icon: Smartphone,
      action: onOpenDevice || onOpenSettings || onOpenPhone || onOpenAssistant,
    },
  ];

  return (
    <div className={`w-full select-none ${className}`}>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {commands.map((cmd) => {
          const Icon = cmd.icon;
          return (
            <button
              key={cmd.id}
              type="button"
              onClick={cmd.action}
              className="group p-4 rounded-xl text-left transition-colors flex flex-col justify-between gap-3 cursor-pointer hover:border-[var(--color-accent)]"
              style={{
                backgroundColor: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
              }}
            >
              <div className="flex items-center justify-between w-full">
                <div
                  className="p-2 rounded-lg"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <ArrowUpRight
                  className="w-4 h-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  style={{ color: 'var(--color-text-tertiary)' }}
                />
              </div>

              <div className="w-full">
                <span
                  className="text-sm font-semibold block truncate"
                  style={{ color: 'var(--color-text)' }}
                >
                  {cmd.title}
                </span>
                <span
                  className="text-xs block truncate mt-0.5"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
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
