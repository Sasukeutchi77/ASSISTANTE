import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import {
  MessageSquare,
  MessageCircle,
  Plus,
  Brain,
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
    { path: '/android', icon: Smartphone, label: 'Téléphone' },
    { path: '/settings', icon: Settings, label: 'Paramètres' },
  ];

  const renderNavButton = (item: { path: string; icon: any; label: string }) => {
    const isActive = location.pathname === item.path;
    return (
      <button
        key={item.path}
        onClick={() => {
          navigate(item.path);
          closeIfMobile();
        }}
        className="relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors w-full text-left cursor-pointer whitespace-nowrap"
        style={{
          background: isActive ? 'var(--color-accent-subtle)' : 'transparent',
          color: isActive ? 'var(--color-text)' : 'var(--color-text-secondary)',
          fontWeight: isActive ? 500 : 400,
        }}
        onMouseEnter={(e) => {
          if (!isActive) e.currentTarget.style.background = 'var(--color-bg-secondary)';
        }}
        onMouseLeave={(e) => {
          if (!isActive) e.currentTarget.style.background = 'transparent';
        }}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full"
            style={{
              background: 'var(--color-accent)',
              boxShadow: '0 0 8px var(--color-accent-glow)',
            }}
          />
        )}
        <item.icon size={16} style={isActive ? { color: 'var(--color-accent)' } : undefined} />
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  return (
    <>
      {!sidebarOpen && (
        <button
          onClick={toggleSidebar}
          className="fixed top-2 left-3 z-40 p-1.5 rounded-lg transition-colors cursor-pointer border border-slate-800/80"
          style={{ color: 'var(--color-text-secondary)', background: 'var(--color-bg-secondary)' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-bg-tertiary)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--color-bg-secondary)')}
          title="Ouvrir le menu"
          aria-label="Ouvrir le menu"
        >
          <PanelLeft size={18} />
        </button>
      )}

      {sidebarOpen && (
        <div
          onClick={toggleSidebar}
          className="fixed inset-0 bg-black/50 z-20 md:hidden"
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          flex flex-col h-full shrink-0 transition-all duration-200 ease-in-out overflow-hidden
          fixed md:relative z-30
          ${sidebarOpen ? 'w-[260px]' : 'w-0'}
        `}
        style={{
          background: 'var(--color-sidebar)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          borderRight: sidebarOpen ? '1px solid var(--color-border)' : 'none',
        }}
      >
        <div className="flex flex-col h-full w-[260px]">
          {/* Header */}
          <div className="flex items-center justify-between px-3 pt-3 pb-2">
            <div
              onClick={() => {
                navigate('/');
                closeIfMobile();
              }}
              className="flex items-center gap-2 cursor-pointer select-none group"
            >
              <img
                src={appIcon}
                alt="OpenJarvis"
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-lg border border-cyan-500/40 object-cover"
              />
              <span className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap">
                OpenJarvis
              </span>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => updateSettings({ theme: nextTheme })}
                className="p-1.5 rounded-lg transition-colors cursor-pointer"
                style={{ color: 'var(--color-text-secondary)' }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-bg-tertiary)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                title={`Thème : ${settings.theme}`}
              >
                <ThemeIcon size={15} />
              </button>
              <button
                onClick={handleNewChat}
                className="p-1.5 rounded-lg transition-colors cursor-pointer"
                style={{ color: 'var(--color-text-secondary)' }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-bg-tertiary)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                title="Nouvelle discussion"
              >
                <Plus size={16} />
              </button>
              <button
                onClick={toggleSidebar}
                className="p-1.5 rounded-lg transition-colors cursor-pointer"
                style={{ color: 'var(--color-text-secondary)' }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-bg-tertiary)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                title="Fermer le menu"
              >
                <PanelLeftClose size={16} />
              </button>
            </div>
          </div>

          {/* Search chats */}
          <div className="px-3 mb-2">
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm"
              style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            >
              <Search size={14} style={{ color: 'var(--color-text-tertiary)' }} />
              <input
                type="text"
                placeholder="Rechercher..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="flex-1 bg-transparent outline-none text-sm"
                style={{ color: 'var(--color-text)' }}
              />
            </div>
          </div>

          {/* Conversation list */}
          <div className="flex-1 overflow-y-auto px-2 min-h-[100px]">
            <ConversationList searchQuery={searchQuery} />
          </div>

          {/* Essential Navigation */}
          <nav
            className="px-2 pb-3 pt-2 flex flex-col gap-0.5"
            style={{ borderTop: '1px solid var(--color-border)' }}
          >
            {navItems.map(renderNavButton)}
          </nav>
        </div>
      </aside>
    </>
  );
}
