import { useState, useEffect, useCallback } from 'react';
import {
  Smartphone,
  Shield,
  ShieldCheck,
  Mic,
  Camera,
  Users,
  Phone,
  MessageSquare,
  Calendar,
  MapPin,
  Bell,
  Eye,
  Layers,
  Monitor,
  Bot,
  Bluetooth,
  Zap,
  FolderLock,
  RefreshCw,
  Sliders,
  Info,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AndroidCapabilityKey,
  AndroidCapabilityInfo,
  AndroidCapabilityState,
  AndroidDeviceCapabilitiesReport,
} from '../../types';
import { androidControlEngine } from '../../lib/android/android-control-engine';

interface JarvisDeviceAccessProps {
  onClose?: () => void;
  isModal?: boolean;
}

export function JarvisDeviceAccess({ onClose, isModal = false }: JarvisDeviceAccessProps) {
  const [report, setReport] = useState<AndroidDeviceCapabilitiesReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'hardware' | 'privacy' | 'system_service' | 'communication' | 'storage_network'>('all');
  const [stateFilter, setStateFilter] = useState<'all' | AndroidCapabilityState>('all');
  const [configuringKey, setConfiguringKey] = useState<AndroidCapabilityKey | null>(null);

  const loadCapabilities = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const res = await androidControlEngine.checkAllCapabilities(force);
      setReport(res);
    } catch {
      toast.error('Erreur lors du diagnostic des capacités Android.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCapabilities(true);

    const unsubscribe = androidControlEngine.subscribe((updatedReport) => {
      setReport(updatedReport);
    });

    return () => unsubscribe();
  }, [loadCapabilities]);

  const handleConfigure = async (cap: AndroidCapabilityInfo) => {
    setConfiguringKey(cap.id);
    try {
      const res = await androidControlEngine.configureCapability(cap.id);
      if (res.success) {
        toast.success(res.message || `Paramètre Android ouvert pour ${cap.name}`);
      } else {
        toast.error(res.message || `Impossible d'ouvrir le réglage Android.`);
      }
      // Re-vérifier l'état après tentative
      setTimeout(() => {
        loadCapabilities(true);
      }, 1000);
    } catch {
      toast.error(`Erreur de configuration pour ${cap.name}`);
    } finally {
      setConfiguringKey(null);
    }
  };

  const getCapabilityIcon = (iconName: string) => {
    switch (iconName) {
      case 'Mic': return <Mic className="w-5 h-5" />;
      case 'Camera': return <Camera className="w-5 h-5" />;
      case 'Users': return <Users className="w-5 h-5" />;
      case 'Phone': return <Phone className="w-5 h-5" />;
      case 'MessageSquare': return <MessageSquare className="w-5 h-5" />;
      case 'Calendar': return <Calendar className="w-5 h-5" />;
      case 'MapPin': return <MapPin className="w-5 h-5" />;
      case 'Bell': return <Bell className="w-5 h-5" />;
      case 'Eye': return <Eye className="w-5 h-5" />;
      case 'Layers': return <Layers className="w-5 h-5" />;
      case 'Monitor': return <Monitor className="w-5 h-5" />;
      case 'Bot': return <Bot className="w-5 h-5" />;
      case 'Bluetooth': return <Bluetooth className="w-5 h-5" />;
      case 'Zap': return <Zap className="w-5 h-5" />;
      case 'FolderLock': return <FolderLock className="w-5 h-5" />;
      default: return <Shield className="w-5 h-5" />;
    }
  };

  const renderStateBadge = (state: AndroidCapabilityState) => {
    switch (state) {
      case 'ACTIVE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
            ACTIVE
          </span>
        );
      case 'INACTIVE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30">
            INACTIVE
          </span>
        );
      case 'REQUIRES_PERMISSION':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/30">
            AUTORISATION
          </span>
        );
      case 'REQUIRES_SPECIAL_ACCESS':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30">
            ACCÈS SPÉCIAL
          </span>
        );
      case 'UNAVAILABLE':
        return (
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-tertiary)',
            }}
          >
            INDISPONIBLE
          </span>
        );
    }
  };

  const capabilitiesList = report ? Object.values(report.capabilities) : [];

  const filteredCapabilities = capabilitiesList.filter((cap) => {
    const matchesSearch =
      cap.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cap.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cap.technicalDetails.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesCategory = categoryFilter === 'all' || cap.category === categoryFilter;
    const matchesState = stateFilter === 'all' || cap.state === stateFilter;

    return matchesSearch && matchesCategory && matchesState;
  });

  return (
    <div
      className={`flex flex-col h-full ${isModal ? 'p-6 max-h-[90vh] overflow-y-auto' : 'space-y-6'}`}
      style={isModal ? { backgroundColor: 'var(--color-surface)', color: 'var(--color-text)' } : undefined}
    >
      {/* Top Header */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="p-2.5 rounded-lg"
            style={{
              backgroundColor: 'var(--color-accent-subtle)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-accent)',
            }}
          >
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
              Accès appareil Android
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Vérification en temps réel des 16 capacités système et passerelles d&apos;accès Android
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            id="jarvis-btn-recheck-all"
            onClick={() => loadCapabilities(true)}
            disabled={loading}
            className="flex items-center gap-2 px-4 py-2 font-medium rounded-lg text-xs transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Réévaluer tout</span>
          </button>
          {isModal && onClose && (
            <button
              id="jarvis-btn-close-device-access"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium transition cursor-pointer"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              Fermer
            </button>
          )}
        </div>
      </div>

      {/* System Telemetry Bar */}
      {report && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div
            className="p-3.5 rounded-xl"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
              Système
            </div>
            <div className="text-sm font-semibold mt-1 flex items-center gap-1.5" style={{ color: 'var(--color-accent)' }}>
              <Smartphone className="w-4 h-4" />
              <span>{report.osVersion}</span>
            </div>
            <div className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
              API Level {report.sdkInt}
            </div>
          </div>

          <div
            className="p-3.5 rounded-xl"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
              Terminal
            </div>
            <div className="text-sm font-semibold mt-1 truncate" style={{ color: 'var(--color-text)' }}>
              {report.deviceModel}
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              {report.isAndroid ? 'Android natif' : 'Navigateur web'}
            </div>
          </div>

          <div
            className="p-3.5 rounded-xl"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
              Batterie
            </div>
            <div className="text-sm font-semibold mt-1 flex items-center gap-1.5 tabular-nums" style={{ color: 'var(--color-text)' }}>
              <Zap className="w-4 h-4 text-amber-500" />
              <span>{report.battery.level}% {report.battery.charging ? '(En charge)' : ''}</span>
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Alimentation continue
            </div>
          </div>

          <div
            className="p-3.5 rounded-xl"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
              Connectivité
            </div>
            <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1.5">
              <span className="truncate">{report.network.type}</span>
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Profil {report.network.effectiveType || '4g'}
            </div>
          </div>

          <div
            className="p-3.5 rounded-xl col-span-2 md:col-span-1"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="text-[11px] uppercase tracking-wider font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
              Bilan
            </div>
            <div className="text-sm font-semibold mt-1 flex items-center gap-1.5 tabular-nums" style={{ color: 'var(--color-text)' }}>
              <ShieldCheck className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
              <span>{report.activeCount} / {report.totalCapabilities} actives</span>
            </div>
            <div className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
              {report.requiresPermissionCount + report.requiresSpecialAccessCount} en attente
            </div>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div
        className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 rounded-xl"
        style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
      >
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--color-text-tertiary)' }}
          />
          <input
            id="jarvis-search-capabilities"
            type="text"
            placeholder="Rechercher une capacité (Microphone, Overlay, Notifications, Stockage, etc.)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-lg text-xs md:text-sm focus:outline-none"
            style={{
              backgroundColor: 'var(--color-input-bg)',
              border: '1px solid var(--color-input-border)',
              color: 'var(--color-text)',
            }}
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
          <select
            id="jarvis-select-category-filter"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as any)}
            className="px-3 py-2 rounded-lg text-xs md:text-sm focus:outline-none"
            style={{
              backgroundColor: 'var(--color-input-bg)',
              border: '1px solid var(--color-input-border)',
              color: 'var(--color-text)',
            }}
          >
            <option value="all">Toutes catégories</option>
            <option value="hardware">Matériel & Capteurs</option>
            <option value="system_service">Services Système</option>
            <option value="privacy">Données Privées</option>
            <option value="communication">Communication</option>
            <option value="storage_network">Stockage & Réseau</option>
          </select>

          <select
            id="jarvis-select-state-filter"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value as any)}
            className="px-3 py-2 rounded-lg text-xs md:text-sm focus:outline-none"
            style={{
              backgroundColor: 'var(--color-input-bg)',
              border: '1px solid var(--color-input-border)',
              color: 'var(--color-text)',
            }}
          >
            <option value="all">Tous les statuts</option>
            <option value="ACTIVE">ACTIVE (Opérationnelle)</option>
            <option value="INACTIVE">INACTIVE</option>
            <option value="REQUIRES_PERMISSION">REQUIRES_PERMISSION</option>
            <option value="REQUIRES_SPECIAL_ACCESS">REQUIRES_SPECIAL_ACCESS</option>
            <option value="UNAVAILABLE">UNAVAILABLE</option>
          </select>
        </div>
      </div>

      {/* Main Capabilities List */}
      <div className="space-y-2.5">
        <div
          className="flex items-center justify-between px-2 text-xs font-semibold uppercase tracking-wider"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          <span>Capacité système ({filteredCapabilities.length})</span>
          <span>Statut & action</span>
        </div>

        {filteredCapabilities.length === 0 ? (
          <div
            className="text-center py-12 rounded-xl"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <Info className="w-8 h-8 mx-auto mb-2" style={{ color: 'var(--color-text-tertiary)' }} />
            <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
              Aucune capacité ne correspond à vos filtres.
            </p>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
              Modifiez vos critères de recherche ou réinitialisez les filtres.
            </p>
          </div>
        ) : (
          filteredCapabilities.map((cap) => {
            const isConfiguring = configuringKey === cap.id;
            return (
              <div
                key={cap.id}
                id={`jarvis-capability-card-${cap.id}`}
                className="flex flex-col md:flex-row md:items-center justify-between p-4 rounded-xl transition-colors gap-4 group"
                style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              >
                <div className="flex items-start gap-3.5 flex-1">
                  <div
                    className={`p-2.5 rounded-lg border transition-colors ${
                      cap.state === 'ACTIVE'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                        : cap.state === 'REQUIRES_SPECIAL_ACCESS'
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
                          : cap.state === 'REQUIRES_PERMISSION'
                            ? 'bg-purple-500/10 border-purple-500/30 text-purple-600 dark:text-purple-400'
                            : ''
                    }`}
                    style={
                      cap.state === 'ACTIVE' || cap.state === 'REQUIRES_SPECIAL_ACCESS' || cap.state === 'REQUIRES_PERMISSION'
                        ? undefined
                        : {
                            backgroundColor: 'var(--color-bg-secondary)',
                            borderColor: 'var(--color-border)',
                            color: 'var(--color-text-tertiary)',
                          }
                    }
                  >
                    {getCapabilityIcon(cap.iconName)}
                  </div>

                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                        {cap.name}
                      </span>
                      {cap.isSpecialAccess && (
                        <span className="text-[11px] px-2 py-0.5 bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 font-medium rounded-md">
                          Accès spécial système
                        </span>
                      )}
                    </div>
                    <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                      {cap.description}
                    </p>
                    <div
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-[11px]"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      <span>• {cap.technicalDetails}</span>
                      <span>• {cap.modernApiNotes}</span>
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center justify-between md:justify-end gap-3 border-t md:border-t-0 pt-3 md:pt-0"
                  style={{ borderColor: 'var(--color-border)' }}
                >
                  <div>{renderStateBadge(cap.state)}</div>

                  <button
                    id={`jarvis-btn-configure-${cap.id}`}
                    onClick={() => handleConfigure(cap)}
                    disabled={isConfiguring}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    {isConfiguring ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sliders className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} />
                    )}
                    <span>Configurer</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Security Notice Footer */}
      <div
        className="p-4 rounded-xl flex items-start gap-3 text-xs"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          color: 'var(--color-text-secondary)',
        }}
      >
        <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--color-accent)' }} />
        <div className="space-y-1">
          <div className="font-semibold" style={{ color: 'var(--color-text)' }}>
            Architecture de sécurité & respect strict des permissions
          </div>
          <p>
            Le système vérifie dynamiquement l&apos;état matériel et logiciel de chaque API Android sans utiliser de valeurs fictives. Toute commande nécessitant un accès non accordé refusera l&apos;exécution et vous guidera vers l&apos;écran officiel des paramètres Android correspondants.
          </p>
        </div>
      </div>
    </div>
  );
}
