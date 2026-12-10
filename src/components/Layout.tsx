import { useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router';
import { Mic, ShieldCheck, ArrowLeft } from 'lucide-react';
import { Sidebar } from './Sidebar/Sidebar';
import { JarvisVoiceOverlay } from './Voice/JarvisVoiceOverlay';
import { IdentityConfirmationModal } from './Security/IdentityConfirmationModal';
import { ScreenContextIndicator } from './HUD/ScreenContextIndicator';
import { JarvisPermissionCenterModal } from './Android/JarvisPermissionCenterModal';
import { useAppStore } from '../lib/store';

export function Layout() {
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [permissionCenterOpen, setPermissionCenterOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 antialiased relative">
      <Sidebar />
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
        {!isHomeHud && (
          <header className="h-11 px-4 border-b border-slate-800/80 bg-slate-950/70 backdrop-blur-md flex items-center justify-between text-xs shrink-0 z-20">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex items-center gap-1.5 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Assistant</span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <button
                id="btn-layout-voice-trigger"
                onClick={handleVoiceTrigger}
                className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>Voix JARVIS</span>
              </button>

              <button
                onClick={() => setPermissionCenterOpen(true)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                <span className="hidden sm:inline">Permissions</span>
              </button>
            </div>
          </header>
        )}

        <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
          <Outlet />
        </div>
      </main>

      <JarvisVoiceOverlay
        isOpen={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        onNavigateToVision={() => navigate('/vision')}
      />

      {/* Visible Screen Privacy & MediaProjection Indicator (Phase 6) */}
      <ScreenContextIndicator />

      {/* JARVIS Permission & Capability Center Modal */}
      <JarvisPermissionCenterModal
        isOpen={permissionCenterOpen}
        onClose={() => setPermissionCenterOpen(false)}
      />

      {/* Identity Verification Modal */}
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
