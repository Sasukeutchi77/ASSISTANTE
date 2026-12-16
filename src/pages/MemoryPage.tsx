import React, { useState, useEffect } from 'react';
import {
  Brain,
  Search,
  Plus,
  Trash2,
  Edit2,
  Shield,
  Clock,
  CheckCircle2,
  Heart,
  Cpu,
  FolderGit2,
  Activity,
  Layers,
  Terminal,
  Zap,
  RefreshCw,
  ShieldCheck,
  AlertTriangle
} from 'lucide-react';
import {
  MemoryEntry,
  MemoryTier,
  MemoryCategory,
  MemoryStats,
  SemanticSearchResult,
  ProjectMemoryContext,
} from '../lib/memory/types';
import { memoryStore } from '../lib/memory/memory-store';
import { memoryRetriever } from '../lib/memory/memory-retriever';
import { memoryManager } from '../lib/memory/memory-manager';

const TIERS: { id: MemoryTier | 'ALL'; label: string; icon: React.ComponentType<{ className?: string; size?: number }> }[] = [
  { id: 'ALL', label: 'Tous les Paliers', icon: Layers },
  { id: 'user_preferences', label: 'Préférences & Habitudes', icon: Heart },
  { id: 'project', label: 'Mémoire Projets', icon: FolderGit2 },
  { id: 'long_term', label: 'Mémoire long terme', icon: Brain },
  { id: 'semantic', label: 'Mémoire sémantique', icon: Search },
  { id: 'short_term', label: 'Court terme / session', icon: Clock },
  { id: 'temporary', label: 'Mémoire temporaire', icon: Zap },
];

const CATEGORIES: { id: MemoryCategory | 'ALL'; label: string }[] = [
  { id: 'ALL', label: 'Toutes catégories' },
  { id: 'PREFERENCE', label: 'Préférence' },
  { id: 'PROJECT', label: 'Projet' },
  { id: 'HABIT', label: 'Habitude' },
  { id: 'IMPORTANT_FACT', label: 'Fait important' },
  { id: 'USER_PROFILE', label: 'Profil utilisateur' },
  { id: 'CONVERSATION_CONTEXT', label: 'Contexte' },
  { id: 'AUTOMATION_NOTE', label: 'Automatisation' },
  { id: 'TEMPORARY_SCRATCHPAD', label: 'Notes rapides' },
];

export function MemoryPage() {
  const [activeTab, setActiveTab] = useState<'memories' | 'projects' | 'tester' | 'stats'>('memories');
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [selectedTier, setSelectedTier] = useState<MemoryTier | 'ALL'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<MemoryCategory | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [semanticResults, setSemanticResults] = useState<SemanticSearchResult[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [stats, setStats] = useState<MemoryStats | null>(null);
  const [projects, setProjects] = useState<ProjectMemoryContext[]>([]);
  const [systemEnabled, setSystemEnabled] = useState(true);

  // Modals & UI States
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MemoryEntry | null>(null);
  const [modalContent, setModalContent] = useState('');
  const [modalTitle, setModalTitle] = useState('');
  const [modalTier, setModalTier] = useState<MemoryTier>('user_preferences');
  const [modalCategory, setModalCategory] = useState<MemoryCategory>('PREFERENCE');
  const [modalEncrypted, setModalEncrypted] = useState(false);
  const [modalTags, setModalTags] = useState('');

  // Interactive Voice Simulator in Tester Tab
  const [testVoiceQuery, setTestVoiceQuery] = useState('');
  const [testVoiceResponse, setTestVoiceResponse] = useState<any | null>(null);
  const [isExecutingCommand, setIsExecutingCommand] = useState(false);

  // Status message
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const reloadData = () => {
    const all = memoryStore.getAllEntries();
    setMemories(all);
    setProjects(memoryStore.getProjects());
    setStats(memoryStore.getStats());
    setSystemEnabled(memoryStore.isSystemEnabled());
  };

  useEffect(() => {
    reloadData();
  }, []);

  // Semantic search trigger
  useEffect(() => {
    const performSearch = async () => {
      if (!searchQuery.trim()) {
        setSemanticResults(null);
        return;
      }
      setIsSearching(true);
      try {
        const results = await memoryRetriever.search({
          query: searchQuery,
          tier: selectedTier === 'ALL' ? undefined : selectedTier,
          category: selectedCategory === 'ALL' ? undefined : selectedCategory,
          topK: 12,
          minScore: 0.15,
        });
        setSemanticResults(results);
      } catch (err) {
        console.error('Semantic search error:', err);
      } finally {
        setIsSearching(false);
      }
    };

    const timer = setTimeout(performSearch, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, selectedTier, selectedCategory]);

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3500);
  };

  const handleToggleSystem = () => {
    const newState = !systemEnabled;
    memoryStore.setSystemEnabled(newState);
    setSystemEnabled(newState);
    reloadData();
    showToast(newState ? 'Système de mémoire globale réactivé' : 'Système de mémoire suspendu');
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalContent.trim()) return;

    const tagsArray = modalTags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    if (editingEntry) {
      await memoryStore.updateEntry(editingEntry.id, {
        title: modalTitle.trim() || undefined,
        content: modalContent.trim(),
        tier: modalTier,
        category: modalCategory,
        isEncrypted: modalEncrypted,
        tags: tagsArray.length > 0 ? tagsArray : undefined,
      });
      showToast('Souvenir mis à jour avec succès');
    } else {
      await memoryStore.addEntry({
        title: modalTitle.trim() || undefined,
        content: modalContent.trim(),
        tier: modalTier,
        category: modalCategory,
        isEncrypted: modalEncrypted,
        tags: tagsArray,
        source: 'Console Studio Mémoire',
        isExplicit: true,
      });
      showToast('Nouveau souvenir consigné et indexé sémantiquement');
    }

    setShowAddModal(false);
    setEditingEntry(null);
    setModalContent('');
    setModalTitle('');
    setModalTags('');
    reloadData();
  };

  const handleDelete = async (id: string) => {
    await memoryStore.deleteEntry(id);
    showToast('Souvenir purgé de la base et désindexé du vecteur');
    reloadData();
  };

  const handleClearAll = async () => {
    await memoryStore.clearAll();
    setShowClearConfirm(false);
    showToast('Toutes les mémoires ont été effacées');
    reloadData();
  };

  const handleExecuteVoiceCommand = async (preset?: string) => {
    const query = preset || testVoiceQuery;
    if (!query.trim()) return;

    setIsExecutingCommand(true);
    try {
      const result = await memoryManager.handleCommand(query);
      setTestVoiceResponse(result);
      if (result.success) {
        showToast(`Commande exécutée : ${result.action}`);
        reloadData();
      }
    } catch (err: any) {
      setTestVoiceResponse({
        success: false,
        message: err?.message || 'Erreur d’exécution',
        spokenSummary: 'Erreur mémoire',
        action: 'unknown',
      });
    } finally {
      setIsExecutingCommand(false);
    }
  };

  // Filtered displayed items
  const displayedEntries = semanticResults
    ? semanticResults.map((r) => r.entry)
    : memories.filter((m) => {
        const matchesTier = selectedTier === 'ALL' || m.tier === selectedTier;
        const matchesCategory = selectedCategory === 'ALL' || m.category === selectedCategory;
        return matchesTier && matchesCategory;
      });

  return (
    <div className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="max-w-7xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Toast Notification */}
      {statusMessage && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 z-50 flex items-center gap-2 px-4 py-3 bg-cyan-950 border border-cyan-500/50 text-cyan-200 rounded-xl shadow-2xl animate-fade-in text-sm font-medium">
          <CheckCircle2 size={16} className="text-cyan-400 shrink-0" />
          <span className="min-w-0 break-words">{statusMessage}</span>
        </div>
      )}

      {/* Header Banner */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-xl"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
        }}
      >
        <div className="flex items-center gap-3.5">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-accent)',
            }}
          >
            <Brain size={22} />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
              Mémoire contextuelle
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Préférences, contexte de projet et faits mémorisés localement
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleSystem}
            className="flex items-center gap-2 px-3.5 py-2.5 min-h-[42px] rounded-lg text-xs font-medium transition-colors cursor-pointer"
            style={{
              backgroundColor: systemEnabled ? 'var(--color-accent-subtle)' : 'var(--color-bg-secondary)',
              border: `1px solid ${systemEnabled ? 'var(--color-accent)' : 'var(--color-border)'}`,
              color: systemEnabled ? 'var(--color-accent)' : 'var(--color-error)',
            }}
          >
            <Activity size={14} />
            {systemEnabled ? 'Mémoire active' : 'Mémoire en pause'}
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingEntry(null);
              setModalTitle('');
              setModalContent('');
              setModalTags('');
              setModalTier('user_preferences');
              setModalCategory('PREFERENCE');
              setModalEncrypted(false);
              setShowAddModal(true);
            }}
            className="flex items-center gap-2 px-3.5 py-2.5 min-h-[42px] rounded-lg font-medium text-xs transition-opacity hover:opacity-90 cursor-pointer"
            style={{
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <Plus size={14} />
            Ajouter un souvenir
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex gap-2 overflow-x-auto" style={{ borderBottom: '1px solid var(--color-border)' }}>
        {[
          { id: 'memories', label: `Registre mémoriel (${memories.length})`, icon: Brain },
          { id: 'projects', label: `Mémoire projets (${projects.length})`, icon: FolderGit2 },
          { id: 'tester', label: 'Simulateur vocal', icon: Terminal },
          { id: 'stats', label: 'Architecture & statistiques', icon: Cpu },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className="flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer"
              style={{
                borderColor: active ? 'var(--color-accent)' : 'transparent',
                color: active ? 'var(--color-accent)' : 'var(--color-text-secondary)',
              }}
            >
              <Icon size={15} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MEMORIES EXPLORER */}
      {activeTab === 'memories' && (
        <div className="space-y-6">
          {/* Controls: Tiers & Categories Filter */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
            {/* Search Input */}
            <div className="md:col-span-6 relative">
              <Search
                className="absolute left-3.5 top-1/2 -translate-y-1/2"
                size={16}
                style={{ color: 'var(--color-text-tertiary)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Recherche sémantique (ex: 'café', 'code', 'sécurité')..."
                className="w-full pl-10 pr-4 py-2.5 rounded-lg text-sm focus:outline-none transition-colors"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
              {isSearching && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                  <RefreshCw size={15} className="animate-spin" style={{ color: 'var(--color-accent)' }} />
                </div>
              )}
            </div>

            {/* Tier Selector */}
            <div className="md:col-span-3">
              <select
                value={selectedTier}
                onChange={(e) => setSelectedTier(e.target.value as any)}
                className="w-full px-3 py-2.5 rounded-lg text-sm focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              >
                {TIERS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Category Selector */}
            <div className="md:col-span-3">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value as any)}
                className="w-full px-3 py-2.5 rounded-lg text-sm focus:outline-none"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Semantic Results Indicator */}
          {semanticResults && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg text-xs"
              style={{
                backgroundColor: 'var(--color-accent-subtle)',
                border: '1px solid var(--color-accent)',
                color: 'var(--color-accent)',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search size={14} className="shrink-0" />
                <span className="break-words">Index sémantique : {semanticResults.length} souvenir(s) corrélé(s) pour « {searchQuery} »</span>
              </span>
              <button
                onClick={() => setSearchQuery('')}
                className="underline font-medium cursor-pointer py-1"
              >
                Réinitialiser la recherche
              </button>
            </div>
          )}

          {/* Memories Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {displayedEntries.length === 0 ? (
              <div
                className="md:col-span-2 text-center py-14 rounded-xl"
                style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              >
                <Brain className="w-10 h-10 mx-auto mb-3" style={{ color: 'var(--color-text-tertiary)' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                  Aucun souvenir trouvé
                </h3>
                <p className="text-xs mt-1 max-w-sm mx-auto" style={{ color: 'var(--color-text-secondary)' }}>
                  Demandez vocalement « retiens ceci » ou ajoutez-en un manuellement.
                </p>
              </div>
            ) : (
              displayedEntries.map((entry) => {
                const semanticScore = semanticResults?.find((r) => r.entry.id === entry.id)?.similarity;
                return (
                  <div
                    key={entry.id}
                    className="p-5 rounded-xl space-y-3 relative group transition-colors"
                    style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                  >
                    {/* Header */}
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="text-[11px] font-semibold px-2 py-0.5 rounded-md"
                            style={{
                              backgroundColor: 'var(--color-accent-subtle)',
                              color: 'var(--color-accent)',
                              border: '1px solid var(--color-border)',
                            }}
                          >
                            {entry.category}
                          </span>
                          <span
                            className="text-[11px] px-2 py-0.5 rounded-md font-mono"
                            style={{
                              backgroundColor: 'var(--color-bg-secondary)',
                              color: 'var(--color-text-secondary)',
                            }}
                          >
                            {entry.tier}
                          </span>
                          {entry.isEncrypted && (
                            <span className="text-[11px] flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                              <Shield size={11} /> Chiffré
                            </span>
                          )}
                          {semanticScore !== undefined && (
                            <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30">
                              Score: {(semanticScore * 100).toFixed(0)}%
                            </span>
                          )}
                        </div>
                        {entry.title && (
                          <h4 className="text-sm font-semibold mt-1.5" style={{ color: 'var(--color-text)' }}>
                            {entry.title}
                          </h4>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => {
                            setEditingEntry(entry);
                            setModalTitle(entry.title || '');
                            setModalContent(entry.content);
                            setModalTier(entry.tier);
                            setModalCategory(entry.category);
                            setModalEncrypted(entry.isEncrypted);
                            setModalTags(entry.tags.join(', '));
                            setShowAddModal(true);
                          }}
                          className="p-1.5 rounded-lg transition-colors cursor-pointer"
                          style={{ color: 'var(--color-text-secondary)' }}
                          title="Modifier"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          onClick={() => handleDelete(entry.id)}
                          className="p-1.5 hover:bg-red-500/10 hover:text-red-500 rounded-lg transition-colors cursor-pointer"
                          style={{ color: 'var(--color-text-secondary)' }}
                          title="Supprimer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Content */}
                    <p
                      className="text-sm leading-relaxed p-3 rounded-lg font-sans"
                      style={{
                        backgroundColor: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border-subtle)',
                        color: 'var(--color-text)',
                      }}
                    >
                      {entry.content}
                    </p>

                    {/* Footer & Meta */}
                    <div
                      className="flex items-center justify-between text-xs pt-1"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        {entry.tags.map((tag) => (
                          <span key={tag} style={{ color: 'var(--color-text-secondary)' }}>
                            #{tag}
                          </span>
                        ))}
                      </div>
                      <span className="tabular-nums">
                        {new Date(entry.createdAt).toLocaleDateString('fr-FR', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Clear Zone */}
          <div className="flex justify-end pt-4">
            <button
              onClick={() => setShowClearConfirm(true)}
              className="text-xs text-red-500 hover:underline flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 size={13} />
              Purger l'ensemble de la mémoire locale
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: PROJECTS MEMORY */}
      {activeTab === 'projects' && (
        <div className="space-y-6">
          <div
            className="rounded-xl p-6 space-y-6"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                <FolderGit2 style={{ color: 'var(--color-accent)' }} size={18} />
                Mémoire de contexte projet
              </h2>
              <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
                Synthèse structurée des objectifs, choix d'architecture et décisions clés retenues pour vos projets.
              </p>
            </div>

            {projects.map((proj) => (
              <div
                key={proj.projectId}
                className="space-y-5 pt-5"
                style={{ borderTop: '1px solid var(--color-border)' }}
              >
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--color-accent)' }}>
                    {proj.projectName}
                  </h3>
                  <p className="text-sm mt-1 italic" style={{ color: 'var(--color-text-secondary)' }}>
                    {proj.description}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Highlights */}
                  <div
                    className="p-4 rounded-xl space-y-2"
                    style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                  >
                    <h4
                      className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      <Cpu size={14} /> Piliers d'architecture
                    </h4>
                    <ul className="space-y-1.5 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                      {proj.architectureHighlights.map((h, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span style={{ color: 'var(--color-accent)' }}>•</span>
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Milestones */}
                  <div
                    className="p-4 rounded-xl space-y-2"
                    style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                  >
                    <h4 className="text-xs font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Activity size={14} /> Jalons & progression
                    </h4>
                    <ul className="space-y-1.5 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                      {proj.activeMilestones.map((m, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="text-amber-500">•</span>
                          <span>{m}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Key Decisions */}
                <div
                  className="p-4 rounded-xl space-y-2"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <h4 className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldCheck size={14} /> Décisions clés & règles invariables
                  </h4>
                  <ul className="space-y-1.5 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    {proj.keyDecisions.map((d, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-emerald-500">•</span>
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Stack */}
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className="font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                    Technologies :
                  </span>
                  {proj.techStack.map((tech) => (
                    <span
                      key={tech}
                      className="px-2.5 py-1 rounded-md font-mono"
                      style={{
                        backgroundColor: 'var(--color-accent-subtle)',
                        color: 'var(--color-accent)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: VOICE COMMANDS SIMULATOR & TESTER */}
      {activeTab === 'tester' && (
        <div className="space-y-6">
          <div
            className="rounded-xl p-6 space-y-6"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                <Terminal style={{ color: 'var(--color-accent)' }} size={18} />
                Simulateur de commandes mémorielles explicites
              </h2>
              <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
                Testez les commandes vocales de mémorisation, d'oubli sélectif et de rappel de connaissances.
              </p>
            </div>

            {/* Presets */}
            <div className="space-y-2">
              <span
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                Exemples de commandes supportées :
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <button
                  onClick={() => handleExecuteVoiceCommand('JARVIS, retiens ceci : je préfère coder en TypeScript strict')}
                  className="p-3 rounded-lg text-left text-xs transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <span className="font-semibold block mb-1">« Retiens ceci »</span>
                  <span style={{ color: 'var(--color-text-secondary)' }}>
                    « retiens ceci : je préfère coder en TypeScript strict »
                  </span>
                </button>

                <button
                  onClick={() => handleExecuteVoiceCommand('Qu\'est-ce que tu sais sur mon projet ?')}
                  className="p-3 rounded-lg text-left text-xs transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <span className="font-semibold block mb-1">« Mon projet »</span>
                  <span style={{ color: 'var(--color-text-secondary)' }}>
                    « Qu'est-ce que tu sais sur mon projet ? »
                  </span>
                </button>

                <button
                  onClick={() => handleExecuteVoiceCommand('Quelles sont mes préférences ?')}
                  className="p-3 rounded-lg text-left text-xs transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <span className="font-semibold block mb-1">« Mes préférences »</span>
                  <span style={{ color: 'var(--color-text-secondary)' }}>
                    « Quelles sont mes préférences et habitudes ? »
                  </span>
                </button>

                <button
                  onClick={() => handleExecuteVoiceCommand('JARVIS, oublie ceci : TypeScript strict')}
                  className="p-3 rounded-lg text-left text-xs border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300 transition-colors cursor-pointer"
                >
                  <span className="font-semibold block mb-1">« Oublie ceci »</span>
                  « oublie ceci : TypeScript strict »
                </button>
              </div>
            </div>

            {/* Custom Input */}
            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
              <input
                type="text"
                value={testVoiceQuery}
                onChange={(e) => setTestVoiceQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleExecuteVoiceCommand()}
                placeholder="Entrez une commande vocale..."
                className="flex-1 min-w-0 w-full px-4 py-2.5 min-h-[44px] rounded-lg text-sm focus:outline-none font-mono"
                style={{
                  backgroundColor: 'var(--color-input-bg)',
                  border: '1px solid var(--color-input-border)',
                  color: 'var(--color-text)',
                }}
              />
              <button
                onClick={() => handleExecuteVoiceCommand()}
                disabled={isExecutingCommand || !testVoiceQuery.trim()}
                className="px-5 py-2.5 min-h-[44px] disabled:opacity-50 font-medium text-sm rounded-lg transition-opacity hover:opacity-90 flex items-center justify-center gap-2 cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
              >
                {isExecutingCommand ? <RefreshCw size={16} className="animate-spin" /> : <Zap size={16} />}
                Exécuter
              </button>
            </div>

            {/* Response Preview */}
            {testVoiceResponse && (
              <div
                className="p-5 rounded-xl space-y-4"
                style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-accent)' }}
              >
                <div
                  className="flex items-center justify-between pb-3 flex-wrap gap-2"
                  style={{ borderBottom: '1px solid var(--color-border)' }}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        testVoiceResponse.success ? 'bg-emerald-500' : 'bg-red-500'
                      }`}
                    />
                    <span
                      className="text-xs font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      Action résolue :{' '}
                      <span style={{ color: 'var(--color-accent)' }}>{testVoiceResponse.action}</span>
                    </span>
                  </div>
                  <span className="text-xs font-mono" style={{ color: 'var(--color-text-tertiary)' }}>
                    Vocal : « {testVoiceResponse.spokenSummary} »
                  </span>
                </div>

                <div className="text-sm whitespace-pre-wrap font-sans" style={{ color: 'var(--color-text)' }}>
                  {testVoiceResponse.message}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ARCHITECTURE & STATS */}
      {activeTab === 'stats' && stats && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-4 gap-3.5 sm:gap-4">
            <div
              className="p-5 rounded-xl space-y-1"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                Total souvenirs
              </span>
              <p className="text-2xl font-semibold tabular-nums font-mono" style={{ color: 'var(--color-text)' }}>
                {stats.totalCount}
              </p>
            </div>
            <div
              className="p-5 rounded-xl space-y-1"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                Mémorisés explicitement
              </span>
              <p className="text-2xl font-semibold tabular-nums font-mono" style={{ color: 'var(--color-accent)' }}>
                {stats.explicitCount}
              </p>
            </div>
            <div
              className="p-5 rounded-xl space-y-1"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                Chiffrés sécurisés
              </span>
              <p className="text-2xl font-semibold tabular-nums font-mono text-emerald-500">
                {stats.encryptedCount}
              </p>
            </div>
            <div
              className="p-5 rounded-xl space-y-1"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                Utilisation stockage
              </span>
              <p className="text-2xl font-semibold tabular-nums font-mono text-indigo-500 dark:text-indigo-400">
                {stats.storageUsageKb} Ko
              </p>
            </div>
          </div>

          {/* Architecture Breakdown */}
          <div
            className="p-6 rounded-xl space-y-4"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <h3
              className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2"
              style={{ color: 'var(--color-text)' }}
            >
              <Layers style={{ color: 'var(--color-accent)' }} size={16} />
              Paliers de mémoire
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {Object.entries(stats.byTier).map(([tier, count]) => (
                <div
                  key={tier}
                  className="p-3.5 rounded-lg flex items-center justify-between"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <span className="text-xs font-mono" style={{ color: 'var(--color-text)' }}>
                    {tier}
                  </span>
                  <span
                    className="text-xs font-semibold px-2 py-0.5 rounded tabular-nums"
                    style={{ backgroundColor: 'var(--color-accent-subtle)', color: 'var(--color-accent)' }}
                  >
                    {count}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div
            className="p-6 rounded-xl space-y-3"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <h3
              className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2"
              style={{ color: 'var(--color-text)' }}
            >
              <Cpu style={{ color: 'var(--color-accent)' }} size={16} />
              Moteur vectoriel sémantique
            </h3>
            <div className="text-xs space-y-2" style={{ color: 'var(--color-text-secondary)' }}>
              <p>
                - <strong>Stockage actif</strong> : <code style={{ color: 'var(--color-accent)' }}>{stats.vectorBackend}</code>
              </p>
              <p>
                - <strong>Indexation</strong> : Vecteurs sémantiques locaux et calcul de proximité instantané.
              </p>
              <p>
                - <strong>Confidentialité</strong> : Aucun envoi externe sans votre autorisation. Indexation et suppression locales en temps réel.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT MEMORY */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <h2 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
              <Brain size={18} style={{ color: 'var(--color-accent)' }} />
              {editingEntry ? 'Modifier le souvenir' : 'Nouveau souvenir explicite'}
            </h2>

            <form onSubmit={handleSaveEntry} className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Titre (optionnel)
                </label>
                <input
                  type="text"
                  value={modalTitle}
                  onChange={(e) => setModalTitle(e.target.value)}
                  placeholder="Ex : Préférence de synthèse vocale"
                  className="w-full px-3 py-2.5 rounded-lg text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                    Palier mémoriel
                  </label>
                  <select
                    value={modalTier}
                    onChange={(e) => setModalTier(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    {TIERS.filter((t) => t.id !== 'ALL').map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                    Catégorie
                  </label>
                  <select
                    value={modalCategory}
                    onChange={(e) => setModalCategory(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    {CATEGORIES.filter((c) => c.id !== 'ALL').map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Contenu à retenir
                </label>
                <textarea
                  value={modalContent}
                  onChange={(e) => setModalContent(e.target.value)}
                  placeholder="Ex : L'utilisateur préfère recevoir des synthèses sous forme de puces..."
                  rows={4}
                  className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Tags (séparés par des virgules)
                </label>
                <input
                  type="text"
                  value={modalTags}
                  onChange={(e) => setModalTags(e.target.value)}
                  placeholder="style, vocal, priorite"
                  className="w-full px-3 py-2 rounded-lg text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="modal-encrypted-check"
                  checked={modalEncrypted}
                  onChange={(e) => setModalEncrypted(e.target.checked)}
                  className="rounded accent-sky-500 cursor-pointer"
                />
                <label
                  htmlFor="modal-encrypted-check"
                  className="text-xs flex items-center gap-1 cursor-pointer"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <Shield size={13} className="text-emerald-500" />
                  Activer le chiffrement renforcé (secret / identifiant sensible)
                </label>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2.5 min-h-[42px] rounded-lg text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 min-h-[42px] rounded-lg font-medium text-xs transition-opacity hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  {editingEntry ? 'Mettre à jour' : 'Consigner le souvenir'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CLEAR CONFIRM MODAL */}
      {showClearConfirm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-error)' }}
          >
            <div className="flex items-center gap-3 text-red-500">
              <AlertTriangle size={22} />
              <h2 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
                Effacer toute la mémoire ?
              </h2>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
              Cette action supprimera irréversiblement tous les souvenirs, préférences et vecteurs sémantiques.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                onClick={() => setShowClearConfirm(false)}
                className="px-4 py-2.5 min-h-[42px] rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                Annuler
              </button>
              <button
                onClick={handleClearAll}
                className="px-4 py-2.5 min-h-[42px] rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold text-xs transition-colors cursor-pointer"
              >
                Confirmer la suppression
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
