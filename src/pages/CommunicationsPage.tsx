import { useState, useEffect, useMemo } from 'react';
import {
  MessageSquare,
  Shield,
  Bell,
  Volume2,
  CheckCircle2,
  AlertCircle,
  Clock,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Lock,
  Search,
  RefreshCw,
  ExternalLink,
  Brain,
  SendHorizonal,
  Phone,
  CalendarClock,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  IncomingMessage,
  CommunicationSettings,
  CommunicationSummary,
  CommunicationSourceType,
  MessageCategory,
  AutoReplyRule,
} from '../types';
import { CommunicationAgent, DEFAULT_COMMUNICATION_SETTINGS } from '../lib/services/communication-agent';
import { COMMUNICATION_SOURCES } from '../lib/services/communication-sources';
import { AndroidBridge } from '../lib/android-bridge';
import { useJarvisVoice } from '../hooks/useJarvisVoice';
import {
  apiFetch,
  placePhoneCall,
  sendDirectPhoneMessage,
  schedulePhoneMessage,
} from '../lib/api';

export function CommunicationsPage() {
  const [messages, setMessages] = useState<IncomingMessage[]>([]);
  const [settings, setSettings] = useState<CommunicationSettings>(DEFAULT_COMMUNICATION_SETTINGS);
  const [summary, setSummary] = useState<CommunicationSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'inbox' | 'rules' | 'settings'>('inbox');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MessageCategory | CommunicationSourceType>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Reply Composer State
  const [selectedMessage, setSelectedMessage] = useState<IncomingMessage | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyInstruction, setReplyInstruction] = useState('');
  const [replyTone, setReplyTone] = useState<'polite' | 'casual' | 'short' | 'direct'>('polite');
  const [isGeneratingDraft, setIsGeneratingDraft] = useState(false);
  const [isSendingReply, setIsSendingReply] = useState(false);
  const [, setReplySuccessModal] = useState<string | null>(null);

  // New Rule Modal
  const [newRuleContact, setNewRuleContact] = useState('');
  const [newRuleCondition, setNewRuleCondition] = useState('');
  const [newRuleTemplate, setNewRuleTemplate] = useState('');
  const [newRuleSource, setNewRuleSource] = useState<CommunicationSourceType | 'all'>('all');
  const [showAddRule, setShowAddRule] = useState(false);

  // New Protected Contact
  const [newProtectedContact, setNewProtectedContact] = useState('');

  // Quick Call / Direct Send / Schedule Bar
  const [quickTarget, setQuickTarget] = useState('');
  const [quickBody, setQuickBody] = useState('');
  const [quickChannel, setQuickChannel] = useState<'sms' | 'whatsapp' | 'telegram'>('sms');
  const [quickTime, setQuickTime] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);

  // Voice Engine
  const { speak, isSpeaking } = useJarvisVoice();

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [msgs, stgs, sum] = await Promise.all([
        CommunicationAgent.getMessages(),
        CommunicationAgent.getSettings(),
        CommunicationAgent.getSummary(),
      ]);
      setMessages(msgs);
      setSettings(stgs);
      setSummary(sum);
    } catch (e) {
      toast.error('Erreur lors du chargement des communications.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 10000);
    return () => clearInterval(interval);
  }, []);

  const handleUpdateSettings = async (partial: Partial<CommunicationSettings>) => {
    try {
      const updated = await CommunicationAgent.saveSettings(partial);
      setSettings(updated);
      toast.success('Paramètres de communication mis à jour.');
    } catch {
      toast.error('Échec de la sauvegarde des paramètres.');
    }
  };

  const handleSpeakSummary = () => {
    if (summary?.spokenSummary) {
      speak(summary.spokenSummary);
    } else {
      speak('Aucun nouveau message pour le moment.');
    }
  };

  const handleReadMessageVoice = (msg: IncomingMessage) => {
    AndroidBridge.vibrate('light');
    const isProt = CommunicationAgent.isProtected(msg, settings);
    const spokenText = CommunicationAgent.formatVocalReading(msg, isProt);
    speak(spokenText);
    CommunicationAgent.markAsRead(msg.id);
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isRead: true } : m)));
  };

  const handleOpenReplyModal = async (msg: IncomingMessage) => {
    AndroidBridge.vibrate('light');
    setSelectedMessage(msg);
    setReplyInstruction('');
    setIsGeneratingDraft(true);

    try {
      const res = await CommunicationAgent.generateReplyDraft(msg, undefined, replyTone);
      setReplyDraft(res.suggestedReply);
    } catch {
      setReplyDraft(`Bonjour ${msg.sender}, bien reçu !`);
    } finally {
      setIsGeneratingDraft(false);
    }
  };

  const handleRegenerateDraft = async (tone = replyTone, customInstruction = replyInstruction) => {
    if (!selectedMessage) return;
    setIsGeneratingDraft(true);
    try {
      const res = await CommunicationAgent.generateReplyDraft(selectedMessage, customInstruction, tone);
      setReplyDraft(res.suggestedReply);
    } catch {
      toast.error('Erreur lors de la génération du brouillon.');
    } finally {
      setIsGeneratingDraft(false);
    }
  };

  const handleSendReply = async () => {
    if (!selectedMessage || !replyDraft.trim()) return;
    setIsSendingReply(true);

    try {
      const res = await CommunicationAgent.sendReply(selectedMessage, replyDraft.trim());
      toast.success(res.message);
      setReplySuccessModal(`Réponse transmise à ${selectedMessage.sender}`);
      setSelectedMessage(null);
      await loadData();
    } catch (e: any) {
      toast.error('Échec de l\'envoi de la réponse.');
    } finally {
      setIsSendingReply(false);
    }
  };

  const handleMemorize = async (msg: IncomingMessage) => {
    AndroidBridge.vibrate('medium');
    try {
      const res = await CommunicationAgent.memorizeMessage(msg);
      toast.success(res.message);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isMemorized: true } : m)));
    } catch {
      toast.error('Impossible d\'enregistrer dans la mémoire.');
    }
  };

  const handleTriggerTest = async (source: CommunicationSourceType, sender: string, content: string, category: MessageCategory) => {
    AndroidBridge.vibrate('medium');
    try {
      const res = await apiFetch('/api/communications/test-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, sender, content, category }),
      });
      if (res.ok) {
        toast.success(`Notification de test ${source.toUpperCase()} reçue !`);
        await loadData();
      }
    } catch {
      toast.error('Échec du test de notification.');
    }
  };

  const handleAddRule = () => {
    if (!newRuleCondition.trim() || !newRuleTemplate.trim()) {
      toast.error('Veuillez remplir la condition et le modèle de réponse.');
      return;
    }

    const rule: AutoReplyRule = {
      id: `rule_${Date.now()}`,
      contact: newRuleContact.trim() || '*',
      source: newRuleSource,
      conditionText: newRuleCondition.trim(),
      replyTemplate: newRuleTemplate.trim(),
      isEnabled: true,
      safetyGuard: true,
    };

    const updatedRules = [...settings.autoReplyRules, rule];
    handleUpdateSettings({ autoReplyRules: updatedRules });
    setShowAddRule(false);
    setNewRuleContact('');
    setNewRuleCondition('');
    setNewRuleTemplate('');
  };

  const handleDeleteRule = (id: string) => {
    const updated = settings.autoReplyRules.filter((r) => r.id !== id);
    handleUpdateSettings({ autoReplyRules: updated });
  };

  const handleAddProtectedContact = () => {
    if (!newProtectedContact.trim()) return;
    const updated = [...settings.protectedContacts, newProtectedContact.trim()];
    handleUpdateSettings({ protectedContacts: updated });
    setNewProtectedContact('');
  };

  const handleRemoveProtectedContact = (name: string) => {
    const updated = settings.protectedContacts.filter((c) => c !== name);
    handleUpdateSettings({ protectedContacts: updated });
  };

  // Filter messages
  const filteredMessages = useMemo(() => {
    return messages.filter((msg) => {
      // Category / Source filter
      if (categoryFilter !== 'all') {
        const isCat = ['urgent', 'important', 'to_reply', 'info', 'other'].includes(categoryFilter);
        if (isCat && msg.category !== categoryFilter) return false;
        const isSrc = ['whatsapp', 'sms', 'telegram', 'messenger', 'signal', 'generic'].includes(categoryFilter);
        if (isSrc && msg.source !== categoryFilter) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          msg.sender.toLowerCase().includes(q) ||
          msg.content.toLowerCase().includes(q) ||
          msg.appName.toLowerCase().includes(q)
        );
      }

      return true;
    });
  }, [messages, categoryFilter, searchQuery]);

  return (
    <div
      className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      style={{ color: 'var(--color-text)' }}
    >
      <div className="max-w-7xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Top Header */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div
              className="p-2.5 rounded-xl shrink-0"
              style={{
                backgroundColor: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-accent)',
              }}
            >
              <MessageSquare className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                Messages & Appels
              </h1>
              <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                Lecture des notifications Android, résumés vocaux et réponses assistées
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Voice Summary */}
          <button
            onClick={handleSpeakSummary}
            disabled={isSpeaking}
            className="flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-lg text-xs sm:text-sm font-medium transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap disabled:opacity-60"
            style={{
              backgroundColor: 'var(--color-accent-subtle)',
              border: '1px solid var(--color-accent)',
              color: 'var(--color-accent)',
            }}
          >
            <Volume2 className="w-4 h-4 shrink-0" />
            <span>{isSpeaking ? 'Lecture en cours...' : 'Résumer à voix haute'}</span>
          </button>

          {/* Private Mode Toggle */}
          <button
            onClick={() => handleUpdateSettings({ privateMode: !settings.privateMode })}
            className={`flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-lg text-xs sm:text-sm font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              settings.privateMode
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-300'
                : ''
            }`}
            style={
              settings.privateMode
                ? undefined
                : {
                    backgroundColor: 'var(--color-surface)',
                    borderColor: 'var(--color-border)',
                    color: 'var(--color-text)',
                  }
            }
          >
            {settings.privateMode ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
            <span>Mode privé : {settings.privateMode ? 'Actif' : 'Inactif'}</span>
          </button>

          {/* Refresh */}
          <button
            onClick={loadData}
            disabled={isLoading}
            className="p-2.5 min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
            title="Actualiser les messages"
            aria-label="Actualiser les messages"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
        <div
          className="p-4 rounded-xl flex items-center justify-between gap-2 min-w-0"
          style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
        >
          <div className="min-w-0">
            <span className="text-xs font-medium block truncate" style={{ color: 'var(--color-text-secondary)' }}>
              Non lus
            </span>
            <div className="text-2xl font-semibold tabular-nums mt-0.5" style={{ color: 'var(--color-text)' }}>
              {summary?.totalCount || 0}
            </div>
            <span className="text-[11px] block truncate" style={{ color: 'var(--color-text-tertiary)' }}>
              Boîte de réception
            </span>
          </div>
          <div
            className="p-2.5 rounded-lg shrink-0"
            style={{ backgroundColor: 'var(--color-bg-secondary)', color: 'var(--color-accent)' }}
          >
            <Bell className="w-4 h-4" />
          </div>
        </div>

        <div
          className="p-4 rounded-xl flex items-center justify-between gap-2 min-w-0"
          style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
        >
          <div className="min-w-0">
            <span className="text-xs font-medium block truncate" style={{ color: 'var(--color-text-secondary)' }}>
              Urgents
            </span>
            <div className="text-2xl font-semibold tabular-nums mt-0.5" style={{ color: 'var(--color-error)' }}>
              {summary?.urgentCount || 0}
            </div>
            <span className="text-[11px] block truncate" style={{ color: 'var(--color-text-tertiary)' }}>
              Priorité haute
            </span>
          </div>
          <div
            className="p-2.5 rounded-lg shrink-0"
            style={{ backgroundColor: 'var(--color-bg-secondary)', color: 'var(--color-error)' }}
          >
            <AlertCircle className="w-4 h-4" />
          </div>
        </div>

        <div
          className="p-4 rounded-xl flex items-center justify-between gap-2 min-w-0"
          style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
        >
          <div className="min-w-0">
            <span className="text-xs font-medium block truncate" style={{ color: 'var(--color-text-secondary)' }}>
              À répondre
            </span>
            <div className="text-2xl font-semibold tabular-nums mt-0.5" style={{ color: 'var(--color-warning)' }}>
              {summary?.toReplyCount || 0}
            </div>
            <span className="text-[11px] block truncate" style={{ color: 'var(--color-text-tertiary)' }}>
              Brouillon prêt
            </span>
          </div>
          <div
            className="p-2.5 rounded-lg shrink-0"
            style={{ backgroundColor: 'var(--color-bg-secondary)', color: 'var(--color-warning)' }}
          >
            <MessageSquare className="w-4 h-4" />
          </div>
        </div>

        <div
          className="p-4 rounded-xl flex items-center justify-between gap-2 min-w-0"
          style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
        >
          <div className="min-w-0">
            <span className="text-xs font-medium block truncate" style={{ color: 'var(--color-text-secondary)' }}>
              Écoute système
            </span>
            <div className="text-sm font-semibold mt-1 truncate" style={{ color: 'var(--color-success)' }}>
              Opérationnel
            </div>
            <span className="text-[11px] block truncate" style={{ color: 'var(--color-text-tertiary)' }}>
              Réponse directe active
            </span>
          </div>
          <div
            className="p-2.5 rounded-lg shrink-0"
            style={{ backgroundColor: 'var(--color-bg-secondary)', color: 'var(--color-success)' }}
          >
            <Shield className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Tabs Switcher */}
      <div
        className="w-full max-w-full flex items-center justify-between gap-2 pb-2 overflow-x-auto"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center gap-2 shrink-0">
          {[
            { id: 'inbox', label: `Boîte de réception (${messages.length})` },
            { id: 'rules', label: `Règles (${settings.autoReplyRules.length})` },
            { id: 'settings', label: 'Confidentialité' },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className="px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--color-accent-subtle)',
                        border: '1px solid var(--color-accent)',
                        color: 'var(--color-accent)',
                      }
                    : {
                        color: 'var(--color-text-secondary)',
                        border: '1px solid transparent',
                      }
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Test Notification Simulator Button */}
        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <span className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
            Tester :
          </span>
          <button
            onClick={() => handleTriggerTest('whatsapp', 'Sophie Durand', 'Tu viens au point de synchronisation à 14h30 ?', 'to_reply')}
            className="px-2 py-1 rounded bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-mono transition-colors cursor-pointer"
          >
            + WhatsApp
          </button>
          <button
            onClick={() => handleTriggerTest('sms', 'Alexandre Martin', 'URGENT : Valide le déploiement sur le cluster !', 'urgent')}
            className="px-2 py-1 rounded bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-blue-600 dark:text-blue-400 text-xs font-mono transition-colors cursor-pointer"
          >
            + SMS
          </button>
          <button
            onClick={() => handleTriggerTest('telegram', 'DevOps Alert', 'Sauvegarde nocturne terminée avec succès.', 'info')}
            className="px-2 py-1 rounded bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-600 dark:text-sky-400 text-xs font-mono transition-colors cursor-pointer"
          >
            + Telegram
          </button>
        </div>
      </div>

      {/* TAB 1: INBOX */}
      {activeTab === 'inbox' && (
        <div className="space-y-4">
          {/* Quick Phone Call / Direct Send / Scheduled Message Bar */}
          <div
            className="p-3.5 rounded-xl space-y-2.5"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span
                className="text-xs font-semibold flex items-center gap-1.5"
                style={{ color: 'var(--color-accent)' }}
              >
                <Phone className="w-3.5 h-3.5" />
                Action téléphone rapide (appeler, envoyer ou programmer)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                placeholder="Contact ou numéro (ex : Sophie, Marc)"
                value={quickTarget}
                onChange={(e) => setQuickTarget(e.target.value)}
                className="sm:col-span-1 md:col-span-3 w-full min-w-0 px-3 py-2 min-h-[42px] md:min-h-0 rounded-lg text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
              <input
                type="text"
                placeholder="Message à envoyer ou programmer..."
                value={quickBody}
                onChange={(e) => setQuickBody(e.target.value)}
                className="sm:col-span-1 md:col-span-4 w-full min-w-0 px-3 py-2 min-h-[42px] md:min-h-0 rounded-lg text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
              <select
                value={quickChannel}
                onChange={(e) => setQuickChannel(e.target.value as any)}
                className="md:col-span-1 w-full min-w-0 px-2.5 py-2 min-h-[42px] md:min-h-0 rounded-lg text-xs"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              >
                <option value="sms">SMS</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="telegram">Telegram</option>
              </select>
              <input
                type="text"
                placeholder="Heure (optionnel : 18h30)"
                value={quickTime}
                onChange={(e) => setQuickTime(e.target.value)}
                className="md:col-span-2 w-full min-w-0 px-2.5 py-2 min-h-[42px] md:min-h-0 rounded-lg text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
              <div className="sm:col-span-2 md:col-span-2 flex items-center gap-2">
                <button
                  type="button"
                  disabled={quickBusy || !quickTarget.trim()}
                  onClick={async () => {
                    setQuickBusy(true);
                    try {
                      const res = await placePhoneCall(quickTarget.trim());
                      toast.success(res.spokenMessage);
                      speak(res.spokenMessage);
                      if (res.deepLink) {
                        const a = document.createElement('a');
                        a.href = res.deepLink;
                        a.style.display = 'none';
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                      }
                    } catch (e: any) {
                      toast.error(e?.message || 'Erreur lors de l\'appel');
                    } finally {
                      setQuickBusy(false);
                    }
                  }}
                  title="Appeler maintenant"
                  className="px-3 py-2 min-h-[42px] md:min-h-0 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Appeler</span>
                </button>
                <button
                  type="button"
                  disabled={quickBusy || !quickTarget.trim() || !quickBody.trim()}
                  onClick={async () => {
                    setQuickBusy(true);
                    try {
                      if (quickTime.trim()) {
                        const res = await schedulePhoneMessage({
                          recipient: quickTarget.trim(),
                          message: quickBody.trim(),
                          channel: quickChannel,
                          timeText: quickTime.trim(),
                        });
                        toast.success(res.spokenMessage);
                        speak(res.spokenMessage);
                      } else {
                        const res = await sendDirectPhoneMessage({
                          recipient: quickTarget.trim(),
                          message: quickBody.trim(),
                          channel: quickChannel,
                        });
                        toast.success(res.spokenMessage);
                        speak(res.spokenMessage);
                      }
                      setQuickBody('');
                      setQuickTime('');
                    } catch (e: any) {
                      toast.error(e?.message || 'Erreur lors de l\'envoi');
                    } finally {
                      setQuickBusy(false);
                    }
                  }}
                  title={quickTime.trim() ? 'Programmer l\'envoi' : 'Envoyer maintenant'}
                  className="flex-1 px-3 py-2 min-h-[42px] md:min-h-0 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-40"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  {quickTime.trim() ? <CalendarClock className="w-3.5 h-3.5" /> : <SendHorizonal className="w-3.5 h-3.5" />}
                  <span>{quickTime.trim() ? 'Programmer' : 'Envoyer'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Filters Bar */}
          <div
            className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 rounded-xl"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            {/* Search Bar */}
            <div className="relative w-full md:w-80 min-w-0">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--color-text-tertiary)' }}
              />
              <input
                type="text"
                placeholder="Rechercher un contact, message..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 min-h-[42px] md:min-h-0 rounded-lg text-sm focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
            </div>

            {/* Category Filters */}
            <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0">
              {[
                { id: 'all', label: 'Tous' },
                { id: 'urgent', label: 'Urgents' },
                { id: 'to_reply', label: 'À répondre' },
                { id: 'important', label: 'Importants' },
                { id: 'whatsapp', label: 'WhatsApp' },
                { id: 'sms', label: 'SMS' },
                { id: 'telegram', label: 'Telegram' },
                { id: 'signal', label: 'Signal' },
              ].map((pill) => {
                const active = categoryFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    onClick={() => setCategoryFilter(pill.id as any)}
                    className="px-3 py-1.5 min-h-[36px] rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--color-accent-subtle)',
                            border: '1px solid var(--color-accent)',
                            color: 'var(--color-accent)',
                          }
                        : {
                            backgroundColor: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                          }
                    }
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Messages Stream */}
          {filteredMessages.length === 0 ? (
            <div
              className="p-10 text-center rounded-xl space-y-3"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <MessageSquare className="w-9 h-9 mx-auto" style={{ color: 'var(--color-text-tertiary)' }} />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Aucun message trouvé
              </h3>
              <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--color-text-secondary)' }}>
                Vos notifications reçues sur WhatsApp, SMS, Telegram, Signal et Messenger apparaîtront ici en temps réel.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMessages.map((msg) => {
                const sourceConfig = COMMUNICATION_SOURCES[msg.source] || COMMUNICATION_SOURCES.generic;
                const isProt = CommunicationAgent.isProtected(msg, settings);

                return (
                  <div
                    key={msg.id}
                    className="p-4 rounded-xl transition-colors min-w-0"
                    style={{
                      backgroundColor: 'var(--color-surface)',
                      border: !msg.isRead
                        ? '1px solid var(--color-accent)'
                        : '1px solid var(--color-border)',
                    }}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      {/* Left: Contact Info & Message */}
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className="w-9 h-9 rounded-full flex items-center justify-center font-semibold text-sm shrink-0 border"
                          style={{
                            backgroundColor: `${sourceConfig.color}18`,
                            borderColor: `${sourceConfig.color}40`,
                            color: sourceConfig.color,
                          }}
                        >
                          {msg.sender.charAt(0).toUpperCase()}
                        </div>

                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm" style={{ color: 'var(--color-text)' }}>
                              {msg.sender}
                            </span>

                            <span
                              className="text-[11px] px-2 py-0.5 rounded-md font-mono"
                              style={{
                                backgroundColor: 'var(--color-bg-secondary)',
                                border: '1px solid var(--color-border)',
                                color: 'var(--color-text-secondary)',
                              }}
                            >
                              {sourceConfig.name}
                            </span>

                            {msg.category === 'urgent' && (
                              <span className="text-[11px] px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 font-medium">
                                Urgent
                              </span>
                            )}
                            {msg.category === 'to_reply' && (
                              <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 font-medium">
                                À répondre
                              </span>
                            )}
                            {msg.category === 'important' && (
                              <span className="text-[11px] px-2 py-0.5 rounded-md bg-orange-500/10 border border-orange-500/25 text-orange-600 dark:text-orange-400 font-medium">
                                Important
                              </span>
                            )}

                            {isProt && (
                              <span className="text-[11px] px-2 py-0.5 rounded-md bg-purple-500/10 border border-purple-500/25 text-purple-600 dark:text-purple-400 flex items-center gap-1 font-mono">
                                <Lock className="w-3 h-3" /> Protégé
                              </span>
                            )}

                            {msg.isGroup && msg.groupTitle && (
                              <span className="text-[11px] italic" style={{ color: 'var(--color-text-tertiary)' }}>
                                ({msg.groupTitle})
                              </span>
                            )}
                          </div>

                          {/* Message Content */}
                          <div className="text-sm mt-1 leading-relaxed break-words" style={{ color: 'var(--color-text)' }}>
                            {isProt ? (
                              <span className="italic" style={{ color: 'var(--color-text-tertiary)' }}>
                                [ Contenu confidentiel masqué en mode protégé ]
                              </span>
                            ) : (
                              msg.content
                            )}
                          </div>

                          {/* Timestamp & Meta */}
                          <div
                            className="flex items-center gap-3 text-xs mt-2 flex-wrap"
                            style={{ color: 'var(--color-text-tertiary)' }}
                          >
                            <span className="flex items-center gap-1 tabular-nums">
                              <Clock className="w-3 h-3" />
                              {new Date(msg.timestamp).toLocaleTimeString('fr-FR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>

                            {msg.repliedAt && (
                              <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1 break-words">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                Répondu : "{msg.sentReplyText}"
                              </span>
                            )}

                            {msg.isMemorized && (
                              <span
                                className="flex items-center gap-1 font-mono"
                                style={{ color: 'var(--color-accent)' }}
                              >
                                <Brain className="w-3 h-3" />
                                Mémorisé
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right Actions */}
                      <div className="flex items-center gap-1.5 flex-wrap self-end sm:self-start shrink-0">
                        <button
                          onClick={() => handleReadMessageVoice(msg)}
                          className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer"
                          style={{
                            backgroundColor: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                          }}
                          title="Lire le message à voix haute"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>

                        {msg.replyAvailable && (
                          <button
                            onClick={() => handleOpenReplyModal(msg)}
                            className="flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-medium transition-opacity hover:opacity-90 cursor-pointer"
                            style={{
                              backgroundColor: 'var(--color-accent-subtle)',
                              border: '1px solid var(--color-accent)',
                              color: 'var(--color-accent)',
                            }}
                          >
                            <SendHorizonal className="w-3.5 h-3.5" />
                            <span>Répondre</span>
                          </button>
                        )}

                        <button
                          onClick={() => handleMemorize(msg)}
                          className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer"
                          style={{
                            backgroundColor: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                          }}
                          title="Enregistrer dans la mémoire"
                        >
                          <Brain className="w-4 h-4" />
                        </button>

                        <button
                          onClick={() => AndroidBridge.openApp(msg.appName)}
                          className="p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer"
                          style={{
                            backgroundColor: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                          }}
                          title={`Ouvrir dans l'application ${msg.appName}`}
                        >
                          <ExternalLink className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: AUTO-REPLY RULES */}
      {activeTab === 'rules' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
                Règles de réponse automatique & sécurité
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                Par défaut, une confirmation est toujours demandée. Les réponses automatiques s'appliquent uniquement aux règles configurées.
              </p>
            </div>

            <button
              onClick={() => setShowAddRule(true)}
              className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-opacity hover:opacity-90 cursor-pointer"
              style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
            >
              <Plus className="w-4 h-4" />
              <span>Nouvelle règle</span>
            </button>
          </div>

          {/* Rules List */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {settings.autoReplyRules.map((rule) => (
              <div
                key={rule.id}
                className="p-4 rounded-xl space-y-3"
                style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="text-xs font-mono px-2 py-0.5 rounded"
                    style={{
                      backgroundColor: 'var(--color-accent-subtle)',
                      color: 'var(--color-accent)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    {rule.source === 'all' ? 'Toutes les applications' : rule.source.toUpperCase()}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const updated = settings.autoReplyRules.map((r) =>
                          r.id === rule.id ? { ...r, isEnabled: !r.isEnabled } : r
                        );
                        handleUpdateSettings({ autoReplyRules: updated });
                      }}
                      className={`text-xs px-2.5 py-0.5 rounded-md border transition-colors cursor-pointer ${
                        rule.isEnabled
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-400'
                          : ''
                      }`}
                      style={
                        rule.isEnabled
                          ? undefined
                          : {
                              backgroundColor: 'var(--color-bg-secondary)',
                              borderColor: 'var(--color-border)',
                              color: 'var(--color-text-secondary)',
                            }
                      }
                    >
                      {rule.isEnabled ? 'Active' : 'Désactivée'}
                    </button>
                    <button
                      onClick={() => handleDeleteRule(rule.id)}
                      className="p-1 rounded hover:text-red-500 transition-colors cursor-pointer"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                  <div>
                    Condition déclenchante :{' '}
                    <strong style={{ color: 'var(--color-text)' }}>"{rule.conditionText}"</strong>
                  </div>
                  <div>
                    Contact ciblé :{' '}
                    <strong style={{ color: 'var(--color-text)' }}>
                      {rule.contact === '*' ? 'Tous les contacts' : rule.contact}
                    </strong>
                  </div>
                </div>

                <div
                  className="p-2.5 rounded-lg text-xs italic"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border-subtle)',
                    color: 'var(--color-text)',
                  }}
                >
                  "{rule.replyTemplate}"
                </div>
              </div>
            ))}
          </div>

          {/* Add Rule Form */}
          {showAddRule && (
            <div
              className="p-5 rounded-xl space-y-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-accent)' }}
            >
              <h3 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                <MessageSquare className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
                Ajouter une règle de réponse conditionnelle
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                    Application source
                  </label>
                  <select
                    value={newRuleSource}
                    onChange={(e) => setNewRuleSource(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <option value="all">Toutes les applications</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="sms">SMS</option>
                    <option value="telegram">Telegram</option>
                    <option value="signal">Signal</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs block mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                    Contact ciblé (* pour tous)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Sophie ou *"
                    value={newRuleContact}
                    onChange={(e) => setNewRuleContact(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs block mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Mot-clé ou condition dans le message
                </label>
                <input
                  type="text"
                  placeholder="Ex: es-tu disponible, en réunion, rdv"
                  value={newRuleCondition}
                  onChange={(e) => setNewRuleCondition(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              <div>
                <label className="text-xs block mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Message de réponse automatique
                </label>
                <textarea
                  rows={2}
                  placeholder="Ex: Bonjour, je suis en réunion et je vous recontacte dès que possible."
                  value={newRuleTemplate}
                  onChange={(e) => setNewRuleTemplate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={() => setShowAddRule(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  Annuler
                </button>
                <button
                  onClick={handleAddRule}
                  className="px-4 py-2 rounded-lg text-xs font-medium transition-opacity hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  Enregistrer la règle
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SETTINGS & PRIVACY */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Audio & Vocal Settings */}
          <div
            className="p-5 rounded-xl space-y-4"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <h3 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
              <Volume2 className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
              Options de vocalisation & écoute
            </h3>

            <div className="space-y-3">
              <label
                className="flex items-center justify-between p-3 rounded-lg cursor-pointer"
                style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}
              >
                <div>
                  <span className="text-sm font-medium block" style={{ color: 'var(--color-text)' }}>
                    Lecture vocale automatique
                  </span>
                  <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    Vocalise les messages dès leur réception sans attendre d'ordre
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoRead}
                  onChange={(e) => handleUpdateSettings({ autoRead: e.target.checked })}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label
                className="flex items-center justify-between p-3 rounded-lg cursor-pointer"
                style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}
              >
                <div>
                  <span className="text-sm font-medium block" style={{ color: 'var(--color-text)' }}>
                    Lire uniquement les messages importants
                  </span>
                  <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    Ignore les messages d'information ou non urgents en vocal
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.readOnlyImportant}
                  onChange={(e) => handleUpdateSettings({ readOnlyImportant: e.target.checked })}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label
                className="flex items-center justify-between p-3 rounded-lg cursor-pointer"
                style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}
              >
                <div>
                  <span className="text-sm font-medium block" style={{ color: 'var(--color-text)' }}>
                    Toujours demander confirmation avant envoi
                  </span>
                  <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    Sécurité 3 niveaux : aucune réponse n'est transmise sans votre accord
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.confirmBeforeSend}
                  onChange={(e) => handleUpdateSettings({ confirmBeforeSend: e.target.checked })}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Protected Contacts & Privacy Mode */}
          <div
            className="p-5 rounded-xl space-y-4"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <h3 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
              <Shield className="w-4 h-4 text-purple-500" />
              Contacts & applications protégés
            </h3>

            <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              Les messages provenant de ces contacts ne seront jamais lus à voix haute et ne seront stockés dans aucune mémoire permanente.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                placeholder="Nom du contact (ex : Banquier, RH, Dr Dupont)..."
                value={newProtectedContact}
                onChange={(e) => setNewProtectedContact(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddProtectedContact()}
                className="flex-1 min-w-0 px-3 py-2 min-h-[42px] rounded-lg text-sm focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
              <button
                onClick={handleAddProtectedContact}
                className="px-4 py-2 min-h-[42px] rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium text-sm transition-colors cursor-pointer w-full sm:w-auto"
              >
                Ajouter
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2">
              {settings.protectedContacts.map((contact) => (
                <span
                  key={contact}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-500/10 border border-purple-500/30 text-purple-600 dark:text-purple-300 text-xs font-medium"
                >
                  <Lock className="w-3 h-3" />
                  {contact}
                  <button
                    onClick={() => handleRemoveProtectedContact(contact)}
                    aria-label={`Retirer ${contact}`}
                    className="hover:text-red-500 ml-1 cursor-pointer p-0.5"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* QUICK REPLY COMPOSER MODAL (3 LEVELS CONFIRMATION) */}
      {selectedMessage && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl shadow-2xl p-4 sm:p-6 space-y-4"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div
              className="flex items-center justify-between gap-2 pb-3"
              style={{ borderBottom: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <SendHorizonal className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                <h3 className="text-sm sm:text-base font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                  Réponse à {selectedMessage.sender}
                </h3>
              </div>
              <button
                onClick={() => setSelectedMessage(null)}
                aria-label="Fermer"
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg cursor-pointer shrink-0 hover:bg-[var(--color-bg-secondary)]"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Level 1: Original Message */}
            <div
              className="p-3 rounded-lg text-xs space-y-1"
              style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            >
              <span className="font-mono" style={{ color: 'var(--color-text-tertiary)' }}>
                Message reçu sur {selectedMessage.appName} :
              </span>
              <p className="italic font-medium break-words" style={{ color: 'var(--color-text)' }}>
                "{selectedMessage.content}"
              </p>
            </div>

            {/* Tone Selector */}
            <div className="flex items-center flex-wrap gap-1.5">
              <span className="text-xs mr-1" style={{ color: 'var(--color-text-secondary)' }}>
                Ton :
              </span>
              {[
                { id: 'polite', label: 'Poli' },
                { id: 'short', label: 'Court' },
                { id: 'casual', label: 'Décontracté' },
                { id: 'direct', label: 'Direct' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    setReplyTone(t.id as any);
                    handleRegenerateDraft(t.id as any);
                  }}
                  className="px-3 py-1.5 min-h-[36px] rounded text-xs font-medium transition-colors cursor-pointer"
                  style={
                    replyTone === t.id
                      ? {
                          backgroundColor: 'var(--color-accent-subtle)',
                          border: '1px solid var(--color-accent)',
                          color: 'var(--color-accent)',
                        }
                      : {
                          backgroundColor: 'var(--color-bg-secondary)',
                          border: '1px solid var(--color-border)',
                          color: 'var(--color-text-secondary)',
                        }
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Instruction input */}
            <div className="space-y-1.5">
              <label className="text-xs block" style={{ color: 'var(--color-text-secondary)' }}>
                Consigne optionnelle (ex : dis que je serai en retard de 10 min)
              </label>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  placeholder="Ex : confirme pour 14h30..."
                  value={replyInstruction}
                  onChange={(e) => setReplyInstruction(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleRegenerateDraft(replyTone, replyInstruction)}
                  className="flex-1 min-w-0 px-3 py-2 min-h-[42px] sm:min-h-0 rounded-lg text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
                <button
                  onClick={() => handleRegenerateDraft(replyTone, replyInstruction)}
                  disabled={isGeneratingDraft}
                  className="px-3.5 py-2 min-h-[42px] sm:min-h-0 rounded-lg text-xs font-medium transition-colors cursor-pointer w-full sm:w-auto"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  Régénérer
                </button>
              </div>
            </div>

            {/* Level 2: Draft Output */}
            <div className="space-y-1">
              <label className="text-xs font-medium block" style={{ color: 'var(--color-text-secondary)' }}>
                Texte de la réponse à envoyer :
              </label>
              <textarea
                rows={3}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                className="w-full p-3 rounded-lg text-sm focus:outline-none font-sans"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
            </div>

            {/* Level 3: Confirm and Dispatch */}
            <div
              className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-3"
              style={{ borderTop: '1px solid var(--color-border)' }}
            >
              <button
                onClick={() => setSelectedMessage(null)}
                className="px-4 py-2.5 min-h-[44px] sm:min-h-0 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                Annuler
              </button>

              <button
                onClick={handleSendReply}
                disabled={isSendingReply || !replyDraft.trim()}
                className="flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] sm:min-h-0 rounded-lg font-medium text-xs transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
              >
                <SendHorizonal className="w-4 h-4" />
                <span>{isSendingReply ? 'Envoi en cours...' : 'Confirmer et envoyer'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
