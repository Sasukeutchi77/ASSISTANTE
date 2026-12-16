import { useState, useEffect, useRef } from 'react';
import {
  MessageSquare,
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

  const [viewMode, setViewMode] = useState<'hud' | 'chat'>('hud');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (viewMode === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, streamState.content, viewMode]);

  return (
    <div
      className="flex-1 flex flex-col h-full min-h-0 overflow-hidden relative"
      style={{
        backgroundColor: 'var(--color-bg-primary)',
        color: 'var(--color-text)',
      }}
    >
      {viewMode === 'hud' ? (
        <JarvisFuturisticHUD
          viewMode="hud"
          onToggleViewMode={() => setViewMode('chat')}
          onNavigateToVision={() => navigate('/vision')}
        />
      ) : (
        <div
          className="flex-1 flex flex-col h-full min-h-0 overflow-hidden relative"
          style={{
            backgroundColor: 'var(--color-bg-primary)',
            color: 'var(--color-text)',
          }}
        >
          {/* Top Bar */}
          <header
            className={`h-14 md:h-12 w-full pr-3 sm:pr-4 ${
              sidebarOpen ? 'pl-3 sm:pl-4' : 'pl-14'
            } flex items-center justify-between gap-2 z-20 transition-all shrink-0`}
            style={{
              backgroundColor: 'var(--color-surface)',
              borderBottom: '1px solid var(--color-border)',
            }}
          >
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span
                className="text-sm font-semibold tracking-tight truncate"
                style={{ color: 'var(--color-text)', fontFamily: 'var(--font-display)' }}
              >
                Discussion
              </span>
              {messages.length > 0 && (
                <span className="tabular-nums whitespace-nowrap shrink-0" style={{ color: 'var(--color-text-tertiary)' }}>
                  · {messages.length} messages
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setViewMode('hud')}
              className="px-3 py-1.5 min-h-[38px] md:min-h-0 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Assistant</span>
            </button>
          </header>

          {/* Messages Stream */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-4 sm:px-6 sm:py-6 space-y-4 max-w-3xl mx-auto w-full z-10">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-sm mx-auto py-16">
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center mb-3"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <MessageSquare className="w-5 h-5" />
                </div>
                <h3
                  className="text-base font-semibold mb-1"
                  style={{ color: 'var(--color-text)' }}
                >
                  Nouvelle discussion
                </h3>
                <p
                  className="text-xs leading-relaxed mb-4"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  Posez une question, joignez une image ou demandez une action sur votre téléphone.
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode('hud')}
                  className="px-4 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text)',
                  }}
                >
                  Retour à l’assistant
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
