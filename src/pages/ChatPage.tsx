import { useState, useEffect, useRef } from 'react';
import {
  Zap,
  LayoutGrid,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { useAppStore } from '../lib/store';
import { MessageBubble } from '../components/Chat/MessageBubble';
import { InputArea } from '../components/Chat/InputArea';
import { JarvisFuturisticHUD } from '../components/HUD/JarvisFuturisticHUD';

export function ChatPage() {
  const navigate = useNavigate();

  const messages = useAppStore((s) => s.messages);
  const streamState = useAppStore((s) => s.streamState);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);

  // View mode: 'hud' vs 'chat'
  const [viewMode, setViewMode] = useState<'hud' | 'chat'>('hud');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll in chat mode
  useEffect(() => {
    if (viewMode === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, streamState.content, viewMode]);

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-black text-slate-100 relative">
      {viewMode === 'hud' ? (
        <JarvisFuturisticHUD
          viewMode="hud"
          onToggleViewMode={() => setViewMode('chat')}
          onNavigateToVision={() => navigate('/vision')}
        />
      ) : (
        <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-950 text-slate-100 relative">
          {/* Top Bar */}
          <div
            className={`w-full pr-4 ${
              sidebarOpen ? 'pl-4' : 'pl-14'
            } py-2.5 bg-slate-900/90 border-b border-slate-800 backdrop-blur-md flex items-center justify-between z-20 transition-all`}
          >
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-200">
                Discussion
              </span>
              {messages.length > 0 && (
                <span className="text-slate-500 tabular-nums">
                  · {messages.length} messages
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setViewMode('hud')}
              className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Assistant</span>
            </button>
          </div>

          {/* Messages Stream */}
          <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 max-w-4xl mx-auto w-full z-10">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-16">
                <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 mb-3">
                  <Zap className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-slate-100 mb-1">
                  Nouvelle discussion
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed mb-4">
                  Posez une question, envoyez une photo ou demandez une action sur votre téléphone.
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode('hud')}
                  className="px-4 py-2 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-xs font-semibold hover:bg-cyan-500/30 transition-all cursor-pointer"
                >
                  Retour à l'assistant
                </button>
              </div>
            ) : (
              messages.map((msg) => (
                <MessageBubble key={msg.id} message={msg} />
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Bottom Chat Input Bar */}
          <div className="relative z-20">
            <InputArea />
          </div>
        </div>
      )}
    </div>
  );
}
