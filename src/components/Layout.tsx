import { useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router';
import { Mic, ArrowLeft } from 'lucide-react';
import { Sidebar } from './Sidebar/Sidebar';
import { JarvisVoiceOverlay } from './Voice/JarvisVoiceOverlay';
import { IdentityConfirmationModal } from './Security/IdentityConfirmationModal';
import { ScreenContextIndicator } from './HUD/ScreenContextIndicator';
import { useAppStore } from '../lib/store';

const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Résumé quotidien',
  '/communications': 'Messages & Appels',
  '/messages': 'Messages & Appels',
  '/screen-vision': 'Screen Vision',
  '/automations': 'Routines & Tâches',
  '/memory': 'Mémoire',
  '/journal': 'Journal',
  '/outils': 'Outils',
  '/android': 'Téléphone Android',
  '/settings': 'Paramètres',
  '/vision': 'Caméra & Vision',
  '/smart-home': 'Domotique',
  '/search': 'Recherche Web',
  '/security': 'Sécurité',
  '/governance': 'Sécurité',
  '/agents': 'Agents',
  '/logs': 'Journaux',
  '/diagnostics': 'Diagnostics',
  '/health': 'Diagnostics',
};

export function Layout() {
  const [voiceOpen, setVoiceOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const jarvisIsLocked = useAppStore((s) => s.jarvisIsLocked);
  const jarvisAuthEnabled = useAppStore((s) => s.jarvisAuthEnabled);
  const identityModalOpen = useAppStore((s) => s.identityModalOpen);
  const setIdentityModalOpen = useAppStore((s) => s.setIdentityModalOpen);

  const handleVoiceTrigger = () => {
    if (jarvisAuthEnabled && jarvisIsLocked) {
      setIdentityModalOpen(true);
    } else {
      setVoiceOpen(true);
    }
  };

  const isHomeHud = location.pathname === '/';
  const routeTitle = ROUTE_TITLES[location.pathname] || 'OpenJarvis';

  return (
    <div
      className="flex h-dvh w-full max-w-full overflow-hidden antialiased relative"
      style={{
        backgroundColor: 'var(--color-bg-primary)',
        color: 'var(--color-text)',
      }}
    >
      <Sidebar />
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden relative">
        {!isHomeHud && (
          <header
            className={`h-14 md:h-12 pr-3 sm:pr-4 ${
              sidebarOpen ? 'pl-3 sm:pl-4' : 'pl-14 md:pl-14'
            } flex items-center justify-between gap-2 sm:gap-3 text-xs shrink-0 z-20 transition-all`}
            style={{
              backgroundColor: 'var(--color-surface)',
              borderBottom: '1px solid var(--color-border)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex items-center gap-1.5 min-h-[38px] md:min-h-0 px-1.5 sm:px-0 -ml-1 sm:ml-0 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 hover:opacity-80"
                style={{ color: 'var(--color-text-secondary)' }}
                aria-label="Retour à l'assistant"
              >
                <ArrowLeft className="w-4 h-4 md:w-3.5 md:h-3.5" />
                <span className="hidden sm:inline">Assistant</span>
              </button>
              <span className="hidden sm:inline" style={{ color: 'var(--color-text-tertiary)' }}>/</span>
              <span className="font-semibold text-sm md:text-xs truncate" style={{ color: 'var(--color-text)' }}>
                {routeTitle}
              </span>
            </div>

            <button
              id="btn-layout-voice-trigger"
              type="button"
              onClick={handleVoiceTrigger}
              className="px-3 py-2 md:py-1.5 min-h-[38px] md:min-h-0 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Voix</span>
            </button>
          </header>
        )}

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative">
          <Outlet />
        </div>
      </main>

      <JarvisVoiceOverlay
        isOpen={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        onNavigateToVision={() => navigate('/vision')}
      />

      <ScreenContextIndicator />

      <IdentityConfirmationModal
        isOpen={identityModalOpen}
        onSuccess={() => {
          setIdentityModalOpen(false);
          setVoiceOpen(true);
        }}
        onCancel={() => setIdentityModalOpen(false)}
        title="Confirmation d'Identité Vocale ou PIN"
        reason="Accès complet au téléphone protégé contre toute utilisation non autorisée."
      />
    </div>
  );
}
