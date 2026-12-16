import { useState, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { Copy, Check, Volume2, ShieldAlert, CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { AudioPlayer } from './AudioPlayer';
import { ToolCallCard } from './ToolCallCard';
import { ResearchTimeline } from './ResearchTimeline';
import { rehypeCitations } from '../../lib/rehype-citations';
import { useJarvisVoice } from '../../hooks/useJarvisVoice';
import { authorizeJarvisAction, cancelJarvisAuthorization } from '../../lib/api';
import { useAppStore } from '../../lib/store';
import { AndroidBridge } from '../../lib/android-bridge';
import type { ChatMessage } from '../../types';

function stripThinkTags(text: string): string {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>\s*/gi, '');
  cleaned = cleaned.replace(/^[\s\S]*?<\/think>\s*/i, '');
  return cleaned.trim();
}

function safeUrlTransform(url: string): string {
  const trimmed = (url || '').replace(/[\u0000-\u0020\u007F]/g, '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return trimmed.startsWith('//') ? '' : trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('mailto:')) {
    return trimmed;
  }
  return '';
}

function isSafeImageSrc(src: string): boolean {
  const trimmed = (src || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('blob:')) {
    return true;
  }
  if (lower.startsWith('/') && !lower.startsWith('//')) {
    return true;
  }
  // Allow raster data URLs only; block SVG / scriptable data URLs
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed);
}

interface Props {
  message: ChatMessage;
  isLive?: boolean;
}

function getTextContent(node: any): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(getTextContent).join('');
  }
  if (node?.props?.children) {
    return getTextContent(node.props.children);
  }
  return '';
}

function CodeBlockPre({ children, ...props }: any) {
  const [copied, setCopied] = useState(false);
  const codeElement = Array.isArray(children) ? children[0] : children;
  const className = codeElement?.props?.className || '';
  const match = /language-([\w-]+)/.exec(className);
  const lang = match ? match[1] : '';
  const code = getTextContent(codeElement?.props?.children).replace(/\n$/, '');

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="code-block-wrapper relative my-3"
      style={{ borderRadius: 'var(--radius-md)', overflow: 'hidden' }}
    >
      <div
        className="flex items-center justify-between px-4 py-1.5 text-xs"
        style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-tertiary)' }}
      >
        <span className="font-mono">{lang || 'code'}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 px-2 py-0.5 rounded transition-colors cursor-pointer"
          style={{ color: 'var(--color-text-tertiary)' }}
          onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--color-text-secondary)')}
          onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--color-text-tertiary)')}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copié' : 'Copier'}
        </button>
      </div>
      <pre {...props} style={{ margin: 0, borderRadius: 0 }}>
        {children}
      </pre>
    </div>
  );
}

function CopyMessageButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      className="p-2 sm:p-1 rounded opacity-80 md:opacity-0 md:group-hover:opacity-100 transition-opacity cursor-pointer"
      style={{ color: 'var(--color-text-tertiary)' }}
      title="Copier le message"
      aria-label="Copier le message"
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

export function MessageBubble({ message, isLive = false }: Props) {
  const isUser = message.role === 'user';
  const { speak, isSpeaking, stopSpeaking } = useJarvisVoice();
  const [isPlayingThis, setIsPlayingThis] = useState(false);
  const [authBusy, setAuthBusy] = useState<'authorize' | 'cancel' | null>(null);
  const activeId = useAppStore((s) => s.activeId);
  const updateMessageAuthorization = useAppStore((s) => s.updateMessageAuthorization);

  const cleanContent = useMemo(() => stripThinkTags(message.content), [message.content]);

  // Build a ref→source lookup once per render. Memoized so the rehype plugin
  // identity stays stable until the source list actually changes.
  const sourcesMap = useMemo(() => {
    const m = new Map<number, NonNullable<ChatMessage['researchSources']>[number]>();
    for (const s of message.researchSources ?? []) {
      if (typeof s.ref === 'number') m.set(s.ref, s);
    }
    return m;
  }, [message.researchSources]);

  const rehypePlugins = useMemo(() => {
    const base: any[] = [
      [rehypeHighlight, { detect: true }],
      [rehypeKatex, { strict: false, trust: false }],
    ];
    if (sourcesMap.size > 0) base.push([rehypeCitations, { sources: sourcesMap }]);
    return base;
  }, [sourcesMap]);

  const handleSpeakToggle = () => {
    if (isPlayingThis && isSpeaking) {
      stopSpeaking();
      setIsPlayingThis(false);
    } else {
      const textToSpeak = message.vocalSummary || cleanContent;
      if (textToSpeak) {
        setIsPlayingThis(true);
        speak(textToSpeak);
      }
    }
  };

  if (isUser) {
    return (
      <div className="flex flex-col items-end mb-4">
        {/* User Attached Images */}
        {message.images && message.images.length > 0 && (
          <div className="flex flex-wrap gap-2 justify-end mb-2 max-w-[85%]">
            {message.images.filter(isSafeImageSrc).map((img, i) => (
              <img
                key={i}
                src={img}
                alt="Upload"
                className="max-h-48 rounded-2xl object-cover border border-slate-700 shadow-md"
              />
            ))}
          </div>
        )}
        <div
          className="max-w-[85%] px-4 py-2.5 text-sm leading-relaxed"
          style={{
            background: 'var(--color-user-bubble)',
            color: 'var(--color-user-bubble-text)',
            borderRadius: 'var(--radius-xl) var(--radius-xl) var(--radius-sm) var(--radius-xl)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="group mb-6">
      {/* Deep Research timeline (steps + status) */}
      {(message.isResearch || (message.researchTraces && message.researchTraces.length > 0)) && (
        <ResearchTimeline
          traces={message.researchTraces ?? []}
          isLive={isLive}
          hasContent={cleanContent.length > 0}
        />
      )}

      {/* Tool calls */}
      {message.toolCalls && message.toolCalls.length > 0 && (
        <div className="mb-3 flex flex-col gap-2">
          {message.toolCalls.map((tc) => (
            <ToolCallCard key={tc.id} toolCall={tc} />
          ))}
        </div>
      )}

      {/* Audio player (e.g. morning digest) */}
      {message.audio?.url && <AudioPlayer src={message.audio.url} />}

      {/* Vocal Summary Highlight if present */}
      {message.vocalSummary && (
        <div
          className="mb-3 p-3.5 rounded-xl text-xs flex items-start gap-2.5"
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            border: '1px solid var(--color-border)',
          }}
        >
          <Volume2 className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--color-accent)' }} />
          <div className="flex-1">
            <span className="font-semibold block mb-0.5" style={{ color: 'var(--color-text)' }}>
              Résumé vocal
            </span>
            <p style={{ color: 'var(--color-text-secondary)' }}>{message.vocalSummary}</p>
          </div>
        </div>
      )}

      {/* Assistant message */}
      {cleanContent && (
        <div className="prose max-w-none">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={rehypePlugins}
            urlTransform={safeUrlTransform}
            components={{
              pre: CodeBlockPre,
              a: ({ href, children, ...props }) => {
                const safeHref = safeUrlTransform(href || '');
                if (!safeHref) return <span>{children}</span>;
                return (
                  <a href={safeHref} target="_blank" rel="noopener noreferrer" {...props}>
                    {children}
                  </a>
                );
              },
            }}
          >
            {cleanContent}
          </ReactMarkdown>
        </div>
      )}

      {/* Critical Phone Action Authorization Card */}
      {message.pendingAuthorization && (
        <div
          className="mt-3 p-4 rounded-xl space-y-3"
          style={{
            backgroundColor: 'var(--color-surface)',
            border: `1px solid ${
              message.pendingAuthorization.status === 'authorized'
                ? 'var(--color-success)'
                : message.pendingAuthorization.status === 'cancelled'
                ? 'var(--color-border)'
                : 'var(--color-error)'
            }`,
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="p-2 rounded-lg shrink-0"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              {message.pendingAuthorization.status === 'authorized' ? (
                <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--color-success)' }} />
              ) : message.pendingAuthorization.status === 'cancelled' ? (
                <XCircle className="w-4 h-4" style={{ color: 'var(--color-text-tertiary)' }} />
              ) : (
                <ShieldAlert className="w-4 h-4" style={{ color: 'var(--color-error)' }} />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: 'var(--color-error)' }}>
                  Autorisation requise
                </span>
                <span className="text-[11px] font-mono" style={{ color: 'var(--color-text-tertiary)' }}>
                  {message.pendingAuthorization.status === 'authorized'
                    ? 'Exécutée'
                    : message.pendingAuthorization.status === 'cancelled'
                    ? 'Annulée'
                    : 'En attente'}
                </span>
              </div>
              <h4 className="text-sm font-semibold mt-0.5" style={{ color: 'var(--color-text)' }}>
                {message.pendingAuthorization.title}
              </h4>
              <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
                {message.pendingAuthorization.prompt}
              </p>
              {message.pendingAuthorization.targetDescription && (
                <p className="text-xs mt-1.5 font-medium" style={{ color: 'var(--color-warning)' }}>
                  {message.pendingAuthorization.targetDescription}
                </p>
              )}
              {message.pendingAuthorization.resolutionMessage && (
                <p className="text-xs mt-2 font-medium" style={{ color: 'var(--color-success)' }}>
                  {message.pendingAuthorization.resolutionMessage}
                </p>
              )}
            </div>
          </div>

          {(!message.pendingAuthorization.status || message.pendingAuthorization.status === 'pending') && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={authBusy !== null}
                onClick={async () => {
                  const token = message.pendingAuthorization?.token;
                  if (!token || !activeId) return;
                  setAuthBusy('authorize');
                  try {
                    const res = await authorizeJarvisAction(token, true);
                    updateMessageAuthorization(activeId, message.id, 'authorized', res.message);
                    AndroidBridge.vibrate('success');
                    toast.success(res.message);
                    if (res.message) speak(res.message);
                  } catch (err: any) {
                    const msg = err?.message || "Échec de l'autorisation";
                    updateMessageAuthorization(activeId, message.id, 'error', msg);
                    toast.error(msg);
                  } finally {
                    setAuthBusy(null);
                  }
                }}
                className="px-3.5 py-2 rounded-lg text-white text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--color-error)' }}
              >
                {authBusy === 'authorize' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Autoriser et exécuter</span>
              </button>

              <button
                type="button"
                disabled={authBusy !== null}
                onClick={async () => {
                  const token = message.pendingAuthorization?.token;
                  if (!token || !activeId) return;
                  setAuthBusy('cancel');
                  try {
                    const res = await cancelJarvisAuthorization(token);
                    updateMessageAuthorization(activeId, message.id, 'cancelled', res.message || 'Action annulée.');
                    AndroidBridge.vibrate('light');
                    toast.info(res.message || 'Action annulée.');
                  } catch (err: any) {
                    updateMessageAuthorization(activeId, message.id, 'cancelled', 'Action annulée.');
                    toast.error(err?.message || 'Annulation effectuée.');
                  } finally {
                    setAuthBusy(null);
                  }
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                {authBusy === 'cancel' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <XCircle className="w-3.5 h-3.5" />}
                <span>Annuler</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Footer: copy + vocal playback */}
      <div className="flex items-center gap-2 mt-1.5">
        <CopyMessageButton content={cleanContent} />
        {cleanContent && (
          <button
            type="button"
            onClick={handleSpeakToggle}
            className="px-2 py-1 rounded-md transition-colors flex items-center gap-1 text-xs cursor-pointer hover:bg-[var(--color-bg-secondary)]"
            style={{ color: isPlayingThis && isSpeaking ? 'var(--color-accent)' : 'var(--color-text-tertiary)' }}
            title="Écouter la réponse"
          >
            <Volume2 size={14} />
            <span className="text-[11px]">{isPlayingThis && isSpeaking ? 'Arrêter' : 'Écouter'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
