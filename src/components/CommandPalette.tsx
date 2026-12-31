import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Search, MessageSquare, Eye, Brain, Settings, X, Home, Zap, Globe, Smartphone, ScrollText, Wrench } from 'lucide-react';
import { useAppStore } from '../lib/store';

export function CommandPalette() {
  const [query, setQuery] = useState('');
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const navigate = useNavigate();

  const commands = [
    { title: 'Assistant', path: '/', icon: MessageSquare },
    { title: 'Messages & Appels', path: '/communications', icon: MessageSquare },
    { title: 'Screen Vision', path: '/screen-vision', icon: Eye },
    { title: 'Routines & Tâches', path: '/automations', icon: Zap },
    { title: 'Mémoire', path: '/memory', icon: Brain },
    { title: 'Journal', path: '/journal', icon: ScrollText },
    { title: 'Outils', path: '/outils', icon: Wrench },
    { title: 'Téléphone', path: '/android', icon: Smartphone },
    { title: 'Domotique', path: '/smart-home', icon: Home },
    { title: 'Caméra & Vision', path: '/vision', icon: Eye },
    { title: 'Recherche Web', path: '/search', icon: Globe },
    { title: 'Paramètres', path: '/settings', icon: Settings },
  ];

  const filtered = commands.filter((c) =>
    c.title.toLowerCase().includes(query.toLowerCase()),
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCommandPaletteOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setCommandPaletteOpen]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start justify-center pt-24 px-4">
      <div
        className="w-full max-w-lg rounded-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          boxShadow: 'var(--shadow-md)',
        }}
      >
        <div
          className="flex items-center px-4"
          style={{ borderBottom: '1px solid var(--color-border)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-tertiary)' }} />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher une commande ou une page..."
            className="w-full px-3 py-3 bg-transparent text-sm focus:outline-none"
            style={{ color: 'var(--color-text)' }}
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(false)}
            className="p-1 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2 space-y-0.5 max-h-72 overflow-y-auto">
          {filtered.map((cmd) => {
            const Icon = cmd.icon;
            return (
              <button
                key={cmd.path}
                type="button"
                onClick={() => {
                  navigate(cmd.path);
                  setCommandPaletteOpen(false);
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-colors hover:bg-[var(--color-bg-secondary)] text-left"
                style={{ color: 'var(--color-text)' }}
              >
                <Icon className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                <span>{cmd.title}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
