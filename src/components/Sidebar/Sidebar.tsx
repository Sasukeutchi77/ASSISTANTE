import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import {
  MessageSquare,
  MessageCircle,
  Plus,
  Brain,
  ScrollText,
  Wrench,
  Settings,
  Search,
  PanelLeftClose,
  PanelLeft,
  Monitor,
  Smartphone,
  Zap,
  Sun,
  Moon,
} from 'lucide-react';
import { ConversationList } from './ConversationList';
import { useAppStore } from '../../lib/store';
import appIcon from '../../assets/images/openjarvis_app_icon_1787449013809.jpg';

export function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchQuery, setSearchQuery] = useState('');

  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const createConversation = useAppStore((s) => s.createConversation);
  const selectedModel = useAppStore((s) => s.selectedModel);

  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const ThemeIcon = settings.theme === 'light' ? Sun : settings.theme === 'dark' ? Moon : Monitor;
  const nextTheme = settings.theme === 'light' ? 'dark' : settings.theme === 'dark' ? 'system' : 'light';

  const closeIfMobile = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768 && sidebarOpen) {
      toggleSidebar();
    }
  };

  const messages = useAppStore((s) => s.messages);
  const handleNewChat = () => {
    if (messages.length > 0) {
      createConversation(selectedModel);
    }
    navigate('/');
    closeIfMobile();
  };

  const navItems = [
    { path: '/', icon: MessageSquare, label: 'Assistant' },
    { path: '/communications', icon: MessageCircle, label: 'Messages & Appels' },
    { path: '/screen-vision', icon: Monitor, label: 'Screen Vision' },
    { path: '/automations', icon: Zap, label: 'Routines & Tâches' },
    { path: '/memory', icon: Brain, label: 'Mémoire' },
    { path: '/journal', icon: ScrollText, label: 'Journal' },
    { path: '/outils', icon: Wrench, label: 'Outils' },
    { path: '/android', icon: Smartphone, label: 'Téléphone' },
    { path: '/settings', icon: Settings, label: 'Paramètres' },
  ];

  return (
    <>
      {!sidebarOpen && (
        <button
          type="button"
          onClick={toggleSidebar}
          className="fixed top-2 left-2.5 z-40 h-10 w-10 md:h-8 md:w-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer"
          style={{
            color: 'var(--color-text-secondary)',
            backgroundColor: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
          }}
          title="Ouvrir le menu"
          aria-label="Ouvrir le menu"
        >
          <PanelLeft size={18} className="md:w-4 md:h-4" />
        </button>
      )}

      {sidebarOpen && (
        <div
          onClick={toggleSidebar}
          className="fixed inset-0 bg-black/45 z-20 md:hidden"
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          flex flex-col h-dvh md:h-full shrink-0 transition-all duration-200 ease-in-out overflow-hidden
          fixed md:relative z-30
          ${sidebarOpen ? 'w-[272px] md:w-[260px]' : 'w-0'}
        `}
        style={{
          backgroundColor: 'var(--color-sidebar)',
          borderRight: sidebarOpen ? '1px solid var(--color-border)' : 'none',
        }}
      >
        <div className="flex flex-col h-full w-[272px] md:w-[260px] pb-[env(safe-area-inset-bottom)]">
          {/* Brand Header */}
          <div
            className="h-14 md:h-12 flex items-center justify-between px-3.5 shrink-0"
            style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => {
                navigate('/');
                closeIfMobile();
              }}
              className="flex items-center gap-2.5 cursor-pointer select-none text-left min-h-[40px] md:min-h-0"
            >
              <img
                src={appIcon}
                alt="OpenJarvis"
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-lg object-cover"
                style={{ border: '1px solid var(--color-border)' }}
              />
              <span
                className="text-sm font-semibold tracking-tight whitespace-nowrap"
                style={{ color: 'var(--color-text)', fontFamily: 'var(--font-display)' }}
              >
                OpenJarvis
              </span>
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => updateSettings({ theme: nextTheme })}
                className="p-2 md:p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
                style={{ color: 'var(--color-text-secondary)' }}
                title={`Thème : ${settings.theme}`}
                aria-label="Changer de thème"
              >
                <ThemeIcon size={16} className="md:w-[15px] md:h-[15px]" />
              </button>
              <button
                type="button"
                onClick={handleNewChat}
                className="p-2 md:p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
                style={{ color: 'var(--color-text-secondary)' }}
                title="Nouvelle discussion"
                aria-label="Nouvelle discussion"
              >
                <Plus size={17} className="md:w-4 md:h-4" />
              </button>
              <button
                type="button"
                onClick={toggleSidebar}
                className="p-2 md:p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
                style={{ color: 'var(--color-text-secondary)' }}
                title="Fermer le menu"
                aria-label="Fermer le menu"
              >
                <PanelLeftClose size={16} className="md:w-[15px] md:h-[15px]" />
              </button>
            </div>
          </div>

          {/* Search conversations */}
          <div className="px-3 pt-3 pb-2">
            <div
              className="flex items-center gap-2 px-3 py-2 md:py-1.5 rounded-lg text-xs"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              <Search size={14} className="shrink-0" style={{ color: 'var(--color-text-tertiary)' }} />
              <input
                type="text"
                placeholder="Rechercher..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="flex-1 min-w-0 bg-transparent outline-none text-xs"
                style={{ color: 'var(--color-text)' }}
              />
            </div>
          </div>

          {/* Conversations */}
          <div className="flex-1 overflow-y-auto px-2 min-h-[100px]">
            <div
              className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Discussions
            </div>
            <ConversationList searchQuery={searchQuery} />
          </div>

          {/* Navigation */}
          <nav
            className="px-2.5 pb-3 pt-2.5 flex flex-col gap-0.5 overflow-y-auto max-h-[55vh] md:max-h-none shrink-0"
            style={{ borderTop: '1px solid var(--color-border)' }}
          >
            {navItems.map((item) => {
              const isActive = location.pathname === item.path;
              const Icon = item.icon;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => {
                    navigate(item.path);
                    closeIfMobile();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2.5 md:py-2 min-h-[44px] md:min-h-0 rounded-lg text-[13px] transition-colors w-full text-left cursor-pointer whitespace-nowrap hover:bg-[var(--color-bg-secondary)]"
                  style={{
                    backgroundColor: isActive ? 'var(--color-accent-subtle)' : undefined,
                    color: isActive ? 'var(--color-text)' : 'var(--color-text-secondary)',
                    fontWeight: isActive ? 500 : 400,
                  }}
                >
                  <Icon
                    size={16}
                    className="shrink-0"
                    style={{ color: isActive ? 'var(--color-accent)' : 'var(--color-text-tertiary)' }}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>
    </>
  );
}
