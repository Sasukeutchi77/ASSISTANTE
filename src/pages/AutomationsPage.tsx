import { useState, useEffect } from 'react';
import {
  Zap,
  Play,
  Plus,
  Trash2,
  Clock,
  Battery,
  MapPin,
  Power,
  RefreshCw,
  ArrowRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { AutomationRule } from '../types';
import { useJarvisVoice } from '../hooks/useJarvisVoice';
import { apiFetch } from '../lib/api';

export function AutomationsPage() {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [simulating, setSimulating] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [activeFilter, setActiveFilter] = useState<'all' | 'time' | 'battery' | 'location'>('all');

  const { speak } = useJarvisVoice();

  // Create form state
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCondType, setNewCondType] = useState<'time' | 'battery' | 'location' | 'state'>('time');
  const [newCondOperator, setNewCondOperator] = useState<string>('eq');
  const [newCondValue, setNewCondValue] = useState<string>('20:00');
  const [newColor] = useState('#06b6d4');

  const [actions, setActions] = useState<Array<{ type: string; label: string; params: any }>>([
    { type: 'sound_mode', label: 'Activer le mode silencieux', params: { mode: 'silent' } },
    { type: 'open_app', label: 'Ouvrir Spotify', params: { app: 'Spotify' } },
    { type: 'spotify_play', label: 'Lancer playlist Chill Soirée', params: { query: 'Chill Night' } },
    { type: 'screen_brightness', label: 'Diminuer la luminosité à 20%', params: { level: 20 } },
  ]);

  const fetchRules = async () => {
    try {
      setLoading(true);
      const res = await apiFetch('/v1/automations');
      const data = await res.json();
      if (data.rules) {
        setRules(data.rules);
      }
    } catch {
      toast.error('Erreur lors du chargement des automatisations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRules();
  }, []);

  const handleEvaluate = async (rule: AutomationRule) => {
    try {
      setExecutingId(rule.id);
      const res = await apiFetch(`/v1/automations/${rule.id}/evaluate`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        toast.success(`Règle "${rule.name}" déclenchée avec succès !`);
        if (data.spokenMessage) {
          speak(data.spokenMessage);
        }
      }
    } catch {
      toast.error("Échec de l'évaluation de la règle");
    } finally {
      setExecutingId(null);
    }
  };

  const handleSimulateTrigger = async (eventType: string, eventValue: any) => {
    try {
      setSimulating(eventType);
      const res = await apiFetch('/v1/automations/simulate-trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType, eventValue }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(
          `Événement simulé (${eventType}) : ${data.triggeredCount} règle(s) déclenchée(s)`
        );
        fetchRules();
      }
    } catch {
      toast.error("Erreur lors de la simulation de l'événement");
    } finally {
      setSimulating(null);
    }
  };

  const handleToggle = async (rule: AutomationRule) => {
    const updated = !rule.isEnabled;
    try {
      await apiFetch(`/v1/automations/${rule.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEnabled: updated }),
      });
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, isEnabled: updated } : r))
      );
      toast.info(`Règle "${rule.name}" ${updated ? 'activée' : 'mise en veille'}`);
    } catch {
      toast.error('Erreur lors de la mise à jour');
    }
  };

  const handleDelete = async (id: string, name: string) => {
    try {
      await apiFetch(`/v1/automations/${id}`, { method: 'DELETE' });
      setRules((prev) => prev.filter((r) => r.id !== id));
      toast.success(`Règle "${name}" supprimée`);
    } catch {
      toast.error('Erreur lors de la suppression');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      toast.error('Veuillez renseigner un titre pour la règle');
      return;
    }

    try {
      const res = await apiFetch('/v1/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          description: newDesc,
          color: newColor,
          condition: {
            type: newCondType,
            operator: newCondOperator,
            value: newCondValue,
          },
          actions,
        }),
      });
      const data = await res.json();
      if (data.id) {
        setRules((prev) => [data, ...prev]);
        toast.success(`Automatisation "${newName}" créée avec succès !`);
        setShowCreateModal(false);
        setNewName('');
        setNewDesc('');
      }
    } catch {
      toast.error("Erreur lors de la création de l'automatisation");
    }
  };

  const getConditionBadge = (cond?: AutomationRule['condition']) => {
    if (!cond) {
      return (
        <div
          className="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-lg"
          style={{
            backgroundColor: 'var(--color-accent-subtle)',
            color: 'var(--color-accent)',
            border: '1px solid var(--color-border)',
          }}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>Condition personnalisée</span>
        </div>
      );
    }
    switch (cond.type) {
      case 'time':
        return (
          <div className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-300 font-mono bg-amber-500/10 border border-amber-500/25 px-2 py-1 rounded-lg">
            <Clock className="w-3.5 h-3.5" />
            <span>SI Heure {cond.operator === 'eq' ? '==' : cond.operator} {String(cond.value)}</span>
          </div>
        );
      case 'battery':
        return (
          <div className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-300 font-mono bg-rose-500/10 border border-rose-500/25 px-2 py-1 rounded-lg">
            <Battery className="w-3.5 h-3.5" />
            <span>SI Batterie {cond.operator === 'lt' ? '<' : cond.operator === 'gt' ? '>' : '=='} {String(cond.value)}%</span>
          </div>
        );
      case 'location':
        return (
          <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-300 font-mono bg-emerald-500/10 border border-emerald-500/25 px-2 py-1 rounded-lg">
            <MapPin className="w-3.5 h-3.5" />
            <span>SI Position == "{String(cond.value)}"</span>
          </div>
        );
      default:
        return (
          <div
            className="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-lg"
            style={{
              backgroundColor: 'var(--color-accent-subtle)',
              color: 'var(--color-accent)',
              border: '1px solid var(--color-border)',
            }}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>SI Événement == {String(cond.value)}</span>
          </div>
        );
    }
  };

  const filteredRules = rules.filter((r) => {
    const cond = r.condition || r.trigger;
    if (activeFilter === 'time') return cond?.type === 'time';
    if (activeFilter === 'battery') return cond?.type === 'battery';
    if (activeFilter === 'location') return cond?.type === 'location';
    return true;
  });

  return (
    <div
      className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      style={{ backgroundColor: 'var(--color-bg-primary)', color: 'var(--color-text)' }}
    >
      <div className="max-w-7xl mx-auto w-full min-w-0 flex flex-col">
      {/* Header */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div
              className="p-2 rounded-lg shrink-0"
              style={{
                backgroundColor: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-accent)',
              }}
            >
              <Zap className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
              Routines & Automatisations
            </h1>
          </div>
          <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            Règles conditionnelles basées sur l'heure, la batterie ou votre localisation
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg text-xs font-medium transition-opacity hover:opacity-90 cursor-pointer shrink-0"
          style={{
            backgroundColor: 'var(--color-accent)',
            color: 'var(--color-on-accent)',
          }}
        >
          <Plus className="w-4 h-4" />
          <span>Nouvelle règle</span>
        </button>
      </div>

      {/* Simulator Sandbox */}
      <div
        className="mt-6 p-4 md:p-5 rounded-xl"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
        }}
      >
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold" style={{ color: 'var(--color-accent)' }}>
              Simulateur d’événements
            </div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Testez immédiatement vos règles avec un événement système simulé.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => handleSimulateTrigger('time', '20:00')}
              disabled={simulating === 'time'}
              className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 text-amber-600 dark:text-amber-300 border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/15"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Simuler 20h00</span>
            </button>
            <button
              onClick={() => handleSimulateTrigger('battery', 18)}
              disabled={simulating === 'battery'}
              className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 text-rose-600 dark:text-rose-300 border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/15"
            >
              <Battery className="w-3.5 h-3.5" />
              <span>Batterie &lt; 20%</span>
            </button>
            <button
              onClick={() => handleSimulateTrigger('location', 'Domicile')}
              disabled={simulating === 'location'}
              className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 text-emerald-600 dark:text-emerald-300 border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Arrivée Domicile</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 mt-6 flex-wrap">
        {[
          { id: 'all', label: `Toutes les règles (${rules.length})` },
          { id: 'time', label: 'Horaires / Heures' },
          { id: 'battery', label: 'Batterie & Énergie' },
          { id: 'location', label: 'Géolocalisation' },
        ].map((tab) => {
          const active = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveFilter(tab.id as any)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
              style={
                active
                  ? {
                      backgroundColor: 'var(--color-accent-subtle)',
                      color: 'var(--color-accent)',
                      border: '1px solid var(--color-accent)',
                    }
                  : {
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text-secondary)',
                      border: '1px solid var(--color-border)',
                    }
              }
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Rules Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
        {loading ? (
          <div
            className="col-span-full py-12 flex items-center justify-center gap-2 text-xs"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <RefreshCw className="w-4 h-4 animate-spin" style={{ color: 'var(--color-accent)' }} />
            <span>Chargement des règles d'automatisation...</span>
          </div>
        ) : filteredRules.length === 0 ? (
          <div className="col-span-full py-12 text-center text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
            Aucune règle trouvée pour ce filtre.
          </div>
        ) : (
          filteredRules.map((rule) => (
            <div
              key={rule.id}
              className={`p-5 rounded-xl transition-opacity duration-200 flex flex-col justify-between ${
                rule.isEnabled ? '' : 'opacity-65'
              }`}
              style={{
                backgroundColor: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
              }}
            >
              <div>
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-sm" style={{ color: 'var(--color-text)' }}>
                      {rule.name}
                    </h3>
                    <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
                      {rule.description}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleToggle(rule)}
                      className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                        rule.isEnabled
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                          : 'hover:opacity-80'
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
                      title={rule.isEnabled ? 'Désactiver' : 'Activer'}
                    >
                      <Power className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(rule.id, rule.name)}
                      className="p-1.5 rounded-lg border border-transparent hover:border-rose-500/30 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      style={{ color: 'var(--color-text-secondary)' }}
                      title="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* IF Logic Container */}
                <div
                  className="mt-4 p-3 rounded-lg space-y-2"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span
                      className="text-[11px] font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      1. Déclencheur (SI)
                    </span>
                    {getConditionBadge(rule.condition || rule.trigger)}
                  </div>
                </div>

                {/* THEN Logic Container */}
                <div
                  className="mt-2.5 p-3 rounded-lg space-y-2"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-2">
                    2. Actions à déclencher (ALORS)
                  </div>
                  <div className="space-y-1.5">
                    {rule.actions?.map((act, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-md"
                        style={{
                          backgroundColor: 'var(--color-surface)',
                          border: '1px solid var(--color-border)',
                          color: 'var(--color-text)',
                        }}
                      >
                        <ArrowRight className="w-3 h-3 shrink-0" style={{ color: 'var(--color-accent)' }} />
                        <span className="truncate">{act.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Bottom footer */}
              <div
                className="mt-5 pt-3 flex items-center justify-between gap-2"
                style={{ borderTop: '1px solid var(--color-border)' }}
              >
                <span className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--color-text-tertiary)' }}>
                  {rule.lastTriggeredAt
                    ? `Dernier déclenchement : ${new Date(rule.lastTriggeredAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                    : 'En attente de condition'}
                </span>

                <button
                  onClick={() => handleEvaluate(rule)}
                  disabled={executingId === rule.id}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--color-accent-subtle)',
                    color: 'var(--color-accent)',
                    border: '1px solid var(--color-accent)',
                  }}
                >
                  <Play className={`w-3.5 h-3.5 ${executingId === rule.id ? 'animate-spin' : ''}`} />
                  <span>{executingId === rule.id ? 'Test en cours...' : 'Exécuter les actions'}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div
            className="w-full max-w-lg rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <h2 className="text-lg font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
              <Zap className="w-5 h-5" style={{ color: 'var(--color-accent)' }} />
              Créer une règle automatique
            </h2>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
              Définissez la condition de déclenchement et les actions à effectuer.
            </p>

            <form onSubmit={handleCreate} className="space-y-4 mt-5">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Nom de la règle
                </label>
                <input
                  type="text"
                  placeholder="Ex: Soirée Détente 20h00, Économie Batterie"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg text-xs focus:outline-none"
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
                  Description
                </label>
                <textarea
                  rows={2}
                  placeholder="Ex: À 20h00, passer en silencieux, lancer la musique et baisser la luminosité."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              {/* Condition Builder */}
              <div
                className="p-3 rounded-lg space-y-3"
                style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
              >
                <span
                  className="text-xs font-semibold uppercase tracking-wider block"
                  style={{ color: 'var(--color-accent)' }}
                >
                  Condition déclencheur (SI)
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                      Type de capteur
                    </label>
                    <select
                      value={newCondType}
                      onChange={(e) => setNewCondType(e.target.value as any)}
                      className="w-full px-2 py-1.5 rounded-lg text-xs"
                      style={{
                        backgroundColor: 'var(--color-input-bg)',
                        border: '1px solid var(--color-input-border)',
                        color: 'var(--color-text)',
                      }}
                    >
                      <option value="time">Heure (Horloge)</option>
                      <option value="battery">Niveau Batterie</option>
                      <option value="location">Position GPS</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                      Opérateur
                    </label>
                    <select
                      value={newCondOperator}
                      onChange={(e) => setNewCondOperator(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg text-xs"
                      style={{
                        backgroundColor: 'var(--color-input-bg)',
                        border: '1px solid var(--color-input-border)',
                        color: 'var(--color-text)',
                      }}
                    >
                      <option value="eq">Égal à (==)</option>
                      <option value="lt">Inférieur à (&lt;)</option>
                      <option value="gt">Supérieur à (&gt;)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--color-text-secondary)' }}>
                      Valeur cible
                    </label>
                    <input
                      type="text"
                      value={newCondValue}
                      onChange={(e) => setNewCondValue(e.target.value)}
                      placeholder="20:00 ou 20 ou Domicile"
                      className="w-full px-2 py-1.5 rounded-lg text-xs"
                      style={{
                        backgroundColor: 'var(--color-input-bg)',
                        border: '1px solid var(--color-input-border)',
                        color: 'var(--color-text)',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Actions Builder */}
              <div>
                <label className="block text-xs font-medium mb-2" style={{ color: 'var(--color-text-secondary)' }}>
                  Actions ALORS ({actions.length})
                </label>
                <div className="space-y-2 max-h-36 overflow-y-auto">
                  {actions.map((act, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2 rounded-lg text-xs"
                      style={{
                        backgroundColor: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        color: 'var(--color-text)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <ArrowRight className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} />
                        <span>{act.label}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActions((prev) => prev.filter((_, i) => i !== idx))}
                        className="hover:text-rose-500 cursor-pointer"
                        style={{ color: 'var(--color-text-tertiary)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={() =>
                      setActions((prev) => [
                        ...prev,
                        { type: 'notify', label: "Alerter l'utilisateur à l'écran", params: { title: 'Alerte Système' } },
                      ])
                    }
                    className="text-[11px] px-2.5 py-1 rounded-md cursor-pointer"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    + Notification
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setActions((prev) => [
                        ...prev,
                        { type: 'battery_saver', label: "Activer économie d'énergie", params: { state: true } },
                      ])
                    }
                    className="text-[11px] px-2.5 py-1 rounded-md cursor-pointer"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    + Économie Batterie
                  </button>
                </div>
              </div>

              <div
                className="flex items-center justify-end gap-2.5 pt-4"
                style={{ borderTop: '1px solid var(--color-border)' }}
              >
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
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
                  className="px-5 py-2.5 min-h-[42px] rounded-lg text-xs font-medium transition-opacity hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  Créer l'automatisation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
