import { useState } from 'react';
import { 
  Wrench, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  ChevronDown, 
  ChevronUp, 
  Search, 
  Calculator, 
  Clock, 
  Smartphone, 
  Eye,
  FolderGit2,
  Terminal,
  Database
} from 'lucide-react';
import type { ToolCallInfo } from '../../types';

interface Props {
  toolCall: ToolCallInfo;
}

export function ToolCallCard({ toolCall }: Props) {
  const [expanded, setExpanded] = useState(false);
  const isRunning = toolCall.status === 'running';
  const isSuccess = toolCall.status === 'success';
  const isError = toolCall.status === 'error';

  const getToolIcon = (name: string) => {
    const lower = name.toLowerCase();
    if (lower.includes('calc')) return <Calculator className="w-3.5 h-3.5 text-amber-400" />;
    if (lower.includes('search') || lower.includes('web')) return <Search className="w-3.5 h-3.5 text-cyan-400" />;
    if (lower.includes('remind') || lower.includes('sched') || lower.includes('time')) return <Clock className="w-3.5 h-3.5 text-emerald-400" />;
    if (lower.includes('android') || lower.includes('intent') || lower.includes('device')) return <Smartphone className="w-3.5 h-3.5 text-green-400" />;
    if (lower.includes('vision') || lower.includes('camera')) return <Eye className="w-3.5 h-3.5 text-purple-400" />;
    if (lower.includes('shell') || lower.includes('bash')) return <Terminal className="w-3.5 h-3.5 text-yellow-400" />;
    if (lower.includes('memory') || lower.includes('graph')) return <Database className="w-3.5 h-3.5 text-blue-400" />;
    if (lower.includes('file')) return <FolderGit2 className="w-3.5 h-3.5 text-indigo-400" />;
    return <Wrench className="w-3.5 h-3.5 text-cyan-400" />;
  };

  const getToolLabel = (name: string) => {
    switch (name) {
      case 'web_search': return 'Recherche Web Intelligente';
      case 'calculator': return 'Moteur de Calcul & Précision';
      case 'reminder_scheduler': return 'Planification & Rappel Android';
      case 'vision_analyzer': return 'Analyse Multimodale & Vision';
      case 'android_intent': return 'Contrôle & Intent Android';
      case 'knowledge_graph': return 'Mémoire & Base de Connaissances';
      case 'shell_execution': return 'Exécution Système Sécurisée';
      case 'file_system': return 'Système de Fichiers';
      default: return name;
    }
  };

  return (
    <div 
      className="my-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden text-xs transition-colors"
      id={`tool-call-${toolCall.id}`}
    >
      <div 
        onClick={() => setExpanded(!expanded)}
        className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer hover:bg-[var(--color-bg-secondary)] transition-colors select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          {getToolIcon(toolCall.tool)}
          <span className="font-semibold text-[var(--color-text)] truncate">{getToolLabel(toolCall.tool)}</span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-bg-secondary)] text-[var(--color-accent)] border border-[var(--color-border)]">
            {toolCall.tool}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {toolCall.latency !== undefined && (
            <span className="text-[10px] text-[var(--color-text-tertiary)] font-mono tabular-nums">
              {toolCall.latency}ms
            </span>
          )}

          {isRunning && (
            <span className="flex items-center gap-1 text-[var(--color-accent)] font-medium">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>En cours...</span>
            </span>
          )}
          {isSuccess && (
            <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="w-3 h-3" />
              <span>Exécuté</span>
            </span>
          )}
          {isError && (
            <span className="flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
              <AlertCircle className="w-3 h-3" />
              <span>Erreur</span>
            </span>
          )}

          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
          )}
        </div>
      </div>

      {expanded && (
        <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] space-y-2.5">
          {toolCall.arguments && (
            <div>
              <span className="text-[10px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider block mb-1">
                Paramètres d'entrée
              </span>
              <pre className="font-mono text-[11px] p-2.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)] overflow-x-auto">
                {toolCall.arguments}
              </pre>
            </div>
          )}

          {toolCall.result && (
            <div>
              <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block mb-1">
                Résultat obtenu
              </span>
              <pre className="font-mono text-[11px] p-2.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] text-emerald-700 dark:text-emerald-300 overflow-x-auto max-h-48">
                {typeof toolCall.result === 'object' 
                  ? JSON.stringify(toolCall.result, null, 2) 
                  : String(toolCall.result)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
