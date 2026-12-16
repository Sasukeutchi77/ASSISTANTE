import { useState, useEffect } from 'react';
import {
  Shield,
  ShieldCheck,
  Lock,
  AlertTriangle,
  Flame,
  Power,
  EyeOff,
  Eye,
  CheckCircle2,
  Search,
  RefreshCw,
  Trash2,
  Download,
  Fingerprint,
  Cpu,
  Ban,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/api';

interface SecurityStatus {
  privateModeActive: boolean;
  emergencyStopActive: boolean;
  emergencyStopTimestamp?: number;
  emergencyStopReason?: string;
  killswitches?: {
    screenAccessDisabled: boolean;
    microphoneDisabled: boolean;
    automationDisabled: boolean;
    communicationAgentDisabled: boolean;
  };
  totalAuditLogs: number;
  pendingConfirmationsCount: number;
  activePermissionsCount: number;
  revokedPermissionsCount: number;
  disabledAgents: string[];
  apkSecurityCompliance: {
    noEmbeddedApiKeys: boolean;
    runtimeKeyIsolation: boolean;
    secureStorageType: string;
    antiTamperEnforced: boolean;
  };
  policyVersion: string;
}

interface AgentAssignment {
  agentId: string;
  grantedPermissions: string[];
  revokedPermissions: string[];
  isAgentDisabled: boolean;
  lastUpdated: string;
}

interface ConfirmationRequest {
  token: string;
  actionId: string;
  actionName: string;
  level: number;
  agentId: string;
  description: string;
  riskDetails: string;
  payloadSummary: Record<string, any>;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  requiresBiometrics: boolean;
}

interface AuditLog {
  id: string;
  timestamp: number;
  isoDate: string;
  level: number;
  levelName: string;
  agentId: string;
  actionName: string;
  category: string;
  target?: string;
  status: 'approved' | 'denied' | 'executed' | 'blocked' | 'emergency_stopped' | 'failed';
  justification: string;
  redactedPayload?: Record<string, any>;
  confirmationTokenUsed?: string;
  integrityHash: string;
}

export function SecurityPage() {
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [assignments, setAssignments] = useState<AgentAssignment[]>([]);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [pendingConfirmations, setPendingConfirmations] = useState<ConfirmationRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter & Search
  const [logFilterLevel, setLogFilterLevel] = useState<string>('all');
  const [logSearchQuery, setLogSearchQuery] = useState<string>('');

  // Interactive Classifier Tester
  const [testActionQuery, setTestActionQuery] = useState('Payer une facture de 45€');
  const [testClassification, setTestClassification] = useState<any>(null);
  const [classifying, setClassifying] = useState(false);

  const fetchSecurityData = async () => {
    try {
      setLoading(true);
      const [statusRes, permsRes, confRes, logsRes] = await Promise.all([
        apiFetch('/api/security/status').then((r) => r.json()),
        apiFetch('/api/security/permissions').then((r) => r.json()),
        apiFetch('/api/security/confirmations/pending').then((r) => r.json()),
        apiFetch('/api/security/audit-logs?limit=50').then((r) => r.json()),
      ]);

      if (statusRes.success) setStatus(statusRes.status);
      if (permsRes.success) {
        setAssignments(permsRes.assignments || []);
      }
      if (confRes.success) setPendingConfirmations(confRes.pending || []);
      if (logsRes.success) setAuditLogs(logsRes.logs || []);
    } catch (e) {
      console.error('Error fetching security data', e);
      toast.error('Impossible de charger les données de sécurité');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSecurityData();
    const interval = setInterval(fetchSecurityData, 8000);
    return () => clearInterval(interval);
  }, []);

  // Emergency Stop Toggle
  const handleToggleEmergencyStop = async () => {
    try {
      if (status?.emergencyStopActive) {
        const res = await apiFetch('/api/security/emergency-stop/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ authorizedBy: 'Utilisateur UI' }),
        }).then((r) => r.json());
        if (res.success) {
          toast.success('Arrêt d\'urgence désactivé. Reprise des opérations.');
          fetchSecurityData();
        }
      } else {
        const res = await apiFetch('/api/security/emergency-stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Arrêt d\'urgence manuel déclenché depuis la console' }),
        }).then((r) => r.json());
        if (res.success) {
          toast.error('Arrêt d\'urgence activé. Toutes les actions sont suspendues.');
          fetchSecurityData();
        }
      }
    } catch (e) {
      toast.error('Erreur lors du changement d\'état de l\'arrêt d\'urgence');
    }
  };

  // Private Mode Toggle
  const handleTogglePrivateMode = async () => {
    try {
      const res = await apiFetch('/api/security/private-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !status?.privateModeActive }),
      }).then((r) => r.json());
      if (res.success) {
        toast.info(res.message);
        fetchSecurityData();
      }
    } catch (e) {
      toast.error('Erreur lors du basculement du mode privé');
    }
  };

  // Agent Enable/Disable Toggle
  const handleToggleAgent = async (agentId: string, currentlyDisabled: boolean) => {
    try {
      const res = await apiFetch(`/api/security/agents/${agentId}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: !currentlyDisabled }),
      }).then((r) => r.json());
      if (res.success) {
        toast.success(`Agent ${agentId} ${!currentlyDisabled ? 'désactivé' : 'réactivé'}`);
        fetchSecurityData();
      }
    } catch (e) {
      toast.error('Erreur lors du changement d\'état de l\'agent');
    }
  };

  // Grant or Revoke Permission
  const handleTogglePermission = async (agentId: string, permKey: string, isGranted: boolean) => {
    try {
      const endpoint = isGranted ? '/api/security/permissions/revoke' : '/api/security/permissions/grant';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, permission: permKey }),
      }).then((r) => r.json());
      if (res.success) {
        toast.success(`Permission ${permKey} ${isGranted ? 'révoquée' : 'accordée'}`);
        fetchSecurityData();
      }
    } catch (e) {
      toast.error('Erreur lors de la modification des permissions');
    }
  };

  // Feature Killswitch Toggle
  const handleToggleKillswitch = async (switchKey: 'screen' | 'microphone' | 'automation' | 'communication') => {
    try {
      const endpoint = `/api/security/killswitches/${switchKey}`;
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }).then((r) => r.json());

      if (res.success) {
        toast.info(res.message || 'Commutateur de sécurité mis à jour.');
        fetchSecurityData();
      } else {
        toast.error(res.error || 'Erreur lors de la mise à jour');
      }
    } catch (e) {
      toast.error('Erreur réseau lors de la bascule du commutateur');
    }
  };

  // Revoke All for an Agent
  const handleRevokeAll = async (agentId: string) => {
    try {
      const res = await apiFetch('/api/security/permissions/revoke-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId }),
      }).then((r) => r.json());
      if (res.success) {
        toast.warning(`Toutes les permissions de ${agentId} ont été révoquées.`);
        fetchSecurityData();
      }
    } catch (e) {
      toast.error('Erreur lors de la révocation globale');
    }
  };

  // Confirmation Approve / Reject
  const handleApproveConfirmation = async (token: string) => {
    try {
      const res = await apiFetch('/api/security/confirmations/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, notes: 'Approuvé manuellement' }),
      }).then((r) => r.json());
      if (res.success) {
        toast.success('Action sensible autorisée avec succès');
        fetchSecurityData();
      }
    } catch (e) {
      toast.error('Erreur lors de la validation');
    }
  };

  const handleRejectConfirmation = async (token: string) => {
    try {
      const res = await apiFetch('/api/security/confirmations/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, reason: 'Refusé par l\'utilisateur' }),
      }).then((r) => r.json());
      if (res.success) {
        toast.info('Action rejetée et bloquée');
        fetchSecurityData();
      }
    } catch (e) {
      toast.error('Erreur lors du rejet');
    }
  };

  // Test Classifier
  const handleTestClassification = async () => {
    if (!testActionQuery.trim()) return;
    try {
      setClassifying(true);
      const res = await apiFetch('/api/security/classify-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionName: testActionQuery }),
      }).then((r) => r.json());
      if (res.success) {
        setTestClassification(res.classification);
      }
    } catch (e) {
      toast.error('Erreur lors du test de classification');
    } finally {
      setClassifying(false);
    }
  };

  // Clear Audit Logs
  const handleClearAuditLogs = async () => {
    try {
      const res = await apiFetch('/api/security/audit-logs', { method: 'DELETE' }).then((r) => r.json());
      if (res.success) {
        toast.success(res.message);
        setConfirmClearLogs(false);
        fetchSecurityData();
      }
    } catch {
      toast.error('Erreur lors de la réinitialisation');
    }
  };

  // Export Audit Logs
  const handleExportAuditLogs = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(auditLogs, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `jarvis-security-audit-${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast.success('Journal d\'audit exporté avec succès.');
  };

  const getLevelBadgeClass = (level: number) => {
    switch (level) {
      case 0:
        return 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30';
      case 1:
        return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30';
      case 2:
        return 'bg-amber-500/10 text-amber-400 border-amber-500/30';
      case 3:
        return 'bg-orange-500/10 text-orange-400 border-orange-500/30';
      case 4:
        return 'bg-rose-500/10 text-rose-400 border-rose-500/30';
      default:
        return 'bg-slate-500/10 text-slate-400 border-slate-500/30';
    }
  };

  const filteredLogs = auditLogs.filter((log) => {
    if (logFilterLevel !== 'all' && log.level !== parseInt(logFilterLevel, 10)) {
      return false;
    }
    if (logSearchQuery.trim()) {
      const q = logSearchQuery.toLowerCase();
      return (
        log.actionName.toLowerCase().includes(q) ||
        log.justification.toLowerCase().includes(q) ||
        log.agentId.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="max-w-7xl mx-auto w-full min-w-0 flex flex-col space-y-5 sm:space-y-6">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 shrink-0">
              <Shield className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
                Sécurité & Permissions
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                Contrôle des actions sensibles, confidentialité sur l'appareil, permissions et arrêt d'urgence.
              </p>
            </div>
          </div>
        </div>

        {/* TOP QUICK ACTIONS */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={fetchSecurityData}
            className="flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>

          {/* EMERGENCY STOP MAIN BUTTON */}
          <button
            onClick={handleToggleEmergencyStop}
            className={`flex items-center gap-2 px-4 py-2 min-h-[42px] text-xs font-bold rounded-lg transition-all shadow-lg cursor-pointer ${
              status?.emergencyStopActive
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-500/30'
                : 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-500/30'
            }`}
          >
            <Power className="w-4 h-4 shrink-0" />
            {status?.emergencyStopActive ? 'Désactiver arrêt d\'urgence' : 'Arrêt d\'urgence'}
          </button>
        </div>
      </div>

      {/* EMERGENCY STOP ACTIVE BANNER */}
      {status?.emergencyStopActive && (
        <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-600 text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <Flame className="w-6 h-6 text-rose-400 shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0">
              <div className="font-bold text-sm sm:text-base text-rose-100">
                Arrêt d'urgence activé
              </div>
              <p className="text-xs text-rose-300 mt-0.5">
                Toutes les actions automatiques ou sensibles sont immédiatement bloquées. Seules les questions d'information sont acceptées.
                {status.emergencyStopReason && ` Motif : « ${status.emergencyStopReason} »`}
              </p>
            </div>
          </div>
          <button
            onClick={handleToggleEmergencyStop}
            className="px-4 py-2.5 min-h-[42px] text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-500 text-white shrink-0 shadow cursor-pointer"
          >
            Reprendre les opérations
          </button>
        </div>
      )}

      {/* SECURITY HUD 4 STAT CARDS */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        {/* Card 1: Private Mode */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Mode Privé</span>
            <div className={`p-2 rounded-lg ${status?.privateModeActive ? 'bg-cyan-500/10 text-cyan-400' : 'bg-slate-800 text-slate-500'}`}>
              {status?.privateModeActive ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-lg font-bold text-slate-100 font-mono">
              {status?.privateModeActive ? 'ACTIF' : 'INACTIF'}
            </span>
            <button
              onClick={handleTogglePrivateMode}
              className={`text-xs px-2.5 py-1 rounded font-medium transition-colors ${
                status?.privateModeActive
                  ? 'bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {status?.privateModeActive ? 'Désactiver' : 'Activer'}
            </button>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {status?.privateModeActive ? 'Télémétrie coupée, requêtes 100% locales' : 'Connectivité standard'}
          </p>
        </div>

        {/* Card 2: Critical Gating */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Actions critiques</span>
            <div className="p-2 rounded-lg bg-rose-500/10 text-rose-400">
              <Lock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-lg font-bold text-rose-400 font-mono">VERROUILLÉES</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Aucune exécution automatique · Validation ou biométrie requise
          </p>
        </div>

        {/* Card 3: APK Anti-Leak Verification */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Protection des clés</span>
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-lg font-bold text-emerald-400 font-mono">ISOLÉES</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Coffre sécurisé Android Keystore et aucune clé exposée dans l'application
          </p>
        </div>

        {/* Card 4: Audit & Pending Confirmations */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Journal d'audit local</span>
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400">
              <Fingerprint className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold text-slate-100 font-mono">
              {status?.totalAuditLogs || 0} entrées
            </span>
            {pendingConfirmations.length > 0 && (
              <span className="text-xs px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 font-medium border border-amber-500/30">
                {pendingConfirmations.length} en attente
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            Intégrité locale vérifiée
          </p>
        </div>
      </div>

      {/* KILLSWITCHES PANEL */}
      <div className="p-4 sm:p-5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 shrink-0">
              <Ban className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-100 flex flex-wrap items-center gap-2">
                Interrupteurs de sécurité rapide
                <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 font-medium">
                  Blocage immédiat
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Coupez instantanément l'accès à l'écran, au micro, aux routines ou aux messages et appels.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Switch 1: Screen Access */}
          <div className={`p-4 rounded-xl border transition-all flex flex-col justify-between space-y-3 ${
            status?.killswitches?.screenAccessDisabled
              ? 'bg-rose-950/20 border-rose-600/50'
              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Accès à l'écran</span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border font-bold ${
                status?.killswitches?.screenAccessDisabled
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
              }`}>
                {status?.killswitches?.screenAccessDisabled ? 'COUPÉ' : 'ACTIF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Capture d'écran, lecture et analyse visuelle en direct.
            </p>
            <button
              onClick={() => handleToggleKillswitch('screen')}
              className={`w-full py-2.5 min-h-[42px] px-3 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                status?.killswitches?.screenAccessDisabled
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow'
                  : 'bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 border border-slate-700 hover:border-rose-700/50'
              }`}
            >
              {status?.killswitches?.screenAccessDisabled ? 'Réactiver l\'écran' : 'Couper l\'écran'}
            </button>
          </div>

          {/* Switch 2: Microphone */}
          <div className={`p-4 rounded-xl border transition-all flex flex-col justify-between space-y-3 ${
            status?.killswitches?.microphoneDisabled
              ? 'bg-rose-950/20 border-rose-600/50'
              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Microphone & voix</span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border font-bold ${
                status?.killswitches?.microphoneDisabled
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
              }`}>
                {status?.killswitches?.microphoneDisabled ? 'COUPÉ' : 'ACTIF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Capture du microphone et écoute des commandes vocales.
            </p>
            <button
              onClick={() => handleToggleKillswitch('microphone')}
              className={`w-full py-2.5 min-h-[42px] px-3 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                status?.killswitches?.microphoneDisabled
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow'
                  : 'bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 border border-slate-700 hover:border-rose-700/50'
              }`}
            >
              {status?.killswitches?.microphoneDisabled ? 'Réactiver le micro' : 'Couper le micro'}
            </button>
          </div>

          {/* Switch 3: Automation */}
          <div className={`p-4 rounded-xl border transition-all flex flex-col justify-between space-y-3 ${
            status?.killswitches?.automationDisabled
              ? 'bg-rose-950/20 border-rose-600/50'
              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Automatisation</span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border font-bold ${
                status?.killswitches?.automationDisabled
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
              }`}>
                {status?.killswitches?.automationDisabled ? 'COUPÉ' : 'ACTIF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Routines automatiques, déclencheurs et tâches planifiées.
            </p>
            <button
              onClick={() => handleToggleKillswitch('automation')}
              className={`w-full py-2.5 min-h-[42px] px-3 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                status?.killswitches?.automationDisabled
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow'
                  : 'bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 border border-slate-700 hover:border-rose-700/50'
              }`}
            >
              {status?.killswitches?.automationDisabled ? 'Réactiver routines' : 'Couper routines'}
            </button>
          </div>

          {/* Switch 4: Communication Agent */}
          <div className={`p-4 rounded-xl border transition-all flex flex-col justify-between space-y-3 ${
            status?.killswitches?.communicationAgentDisabled
              ? 'bg-rose-950/20 border-rose-600/50'
              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Messages & appels</span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border font-bold ${
                status?.killswitches?.communicationAgentDisabled
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
              }`}>
                {status?.killswitches?.communicationAgentDisabled ? 'COUPÉ' : 'ACTIF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Appels téléphoniques directs, SMS et messagerie sortante.
            </p>
            <button
              onClick={() => handleToggleKillswitch('communication')}
              className={`w-full py-2.5 min-h-[42px] px-3 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                status?.killswitches?.communicationAgentDisabled
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow'
                  : 'bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 border border-slate-700 hover:border-rose-700/50'
              }`}
            >
              {status?.killswitches?.communicationAgentDisabled ? 'Réactiver comm.' : 'Couper comm.'}
            </button>
          </div>
        </div>
      </div>

      {/* PENDING CONFIRMATIONS (IF ANY) */}
      {pendingConfirmations.length > 0 && (
        <div className="p-4 sm:p-5 rounded-xl bg-amber-950/30 border border-amber-500/40 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-400" />
            <h3 className="font-semibold text-amber-200 text-sm">
              Confirmations de sécurité en attente ({pendingConfirmations.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingConfirmations.map((conf) => (
              <div
                key={conf.token}
                className="p-3.5 rounded-lg bg-slate-900/90 border border-amber-500/30 flex flex-col justify-between space-y-2 min-w-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-300 font-mono truncate">{conf.actionName}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded border font-mono shrink-0 ${getLevelBadgeClass(conf.level)}`}>
                      {conf.level === 4 ? 'CRITIQUE' : 'SENSIBLE'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-1">{conf.description}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5 break-all">
                    Module : <code className="text-cyan-300">{conf.agentId}</code>
                  </p>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    onClick={() => handleRejectConfirmation(conf.token)}
                    className="px-3 py-2 min-h-[38px] text-xs font-medium rounded bg-rose-950/60 hover:bg-rose-900 text-rose-300 border border-rose-700/40 cursor-pointer"
                  >
                    Rejeter
                  </button>
                  <button
                    onClick={() => handleApproveConfirmation(conf.token)}
                    className="px-3 py-2 min-h-[38px] text-xs font-bold rounded bg-emerald-600 hover:bg-emerald-500 text-white shadow cursor-pointer"
                  >
                    Valider et exécuter
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5-LEVEL ACTION CLASSIFICATION & INTERACTIVE TESTER */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        {/* Reference Matrix (7 cols) */}
        <div className="lg:col-span-7 p-4 sm:p-5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sliders className="w-5 h-5 text-cyan-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-slate-100">
                Niveaux de validation des actions
              </h2>
            </div>
            <span className="text-xs text-slate-400 font-mono">Règles v{status?.policyVersion || '1.3.0'}</span>
          </div>

          <div className="space-y-2.5">
            {/* Level 0 */}
            <div className="p-3 rounded-lg bg-slate-950/60 border border-cyan-500/20 flex items-start gap-3">
              <span className="text-xs px-2 py-0.5 rounded font-mono font-bold bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shrink-0">
                NIVEAU 0
              </span>
              <div className="text-xs min-w-0">
                <div className="font-semibold text-slate-200">Information (réponse directe)</div>
                <div className="text-slate-400 mt-0.5">Exemples : météo, heure, diagnostic, aide.</div>
              </div>
            </div>

            {/* Level 1 */}
            <div className="p-3 rounded-lg bg-slate-950/60 border border-emerald-500/20 flex items-start gap-3">
              <span className="text-xs px-2 py-0.5 rounded font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 shrink-0">
                NIVEAU 1
              </span>
              <div className="text-xs min-w-0">
                <div className="font-semibold text-slate-200">Courant (exécution sans risque)</div>
                <div className="text-slate-400 mt-0.5">Exemples : ouvrir une application, lire les notifications, changer de thème.</div>
              </div>
            </div>

            {/* Level 2 */}
            <div className="p-3 rounded-lg bg-slate-950/60 border border-amber-500/20 flex items-start gap-3">
              <span className="text-xs px-2 py-0.5 rounded font-mono font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30 shrink-0">
                NIVEAU 2
              </span>
              <div className="text-xs min-w-0">
                <div className="font-semibold text-slate-200">Important (journalisé localement)</div>
                <div className="text-slate-400 mt-0.5">Exemples : envoyer un SMS, créer un événement, régler une alarme.</div>
              </div>
            </div>

            {/* Level 3 */}
            <div className="p-3 rounded-lg bg-slate-950/60 border border-orange-500/20 flex items-start gap-3">
              <span className="text-xs px-2 py-0.5 rounded font-mono font-bold bg-orange-500/10 text-orange-400 border border-orange-500/30 shrink-0">
                NIVEAU 3
              </span>
              <div className="text-xs min-w-0">
                <div className="font-semibold text-slate-200">Sensible (confirmation demandée)</div>
                <div className="text-slate-400 mt-0.5">Exemples : modifier un fichier, supprimer des notes, changer un réglage système.</div>
              </div>
            </div>

            {/* Level 4 */}
            <div className="p-3 rounded-lg bg-slate-950/60 border border-rose-500/30 flex items-start gap-3 bg-rose-950/10">
              <span className="text-xs px-2 py-0.5 rounded font-mono font-bold bg-rose-500/20 text-rose-400 border border-rose-500/40 shrink-0">
                NIVEAU 4
              </span>
              <div className="text-xs min-w-0">
                <div className="font-semibold text-rose-200">Critique (jamais automatique)</div>
                <div className="text-slate-400 mt-0.5">Exemples : paiements, virements, réinitialisation, mots de passe.</div>
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Classifier Tester (5 cols) */}
        <div className="lg:col-span-5 p-4 sm:p-5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4 flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-indigo-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-slate-100">
                Testeur de classification d'action
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Saisissez une action ou commande pour vérifier son niveau de validation en temps réel.
            </p>

            <div className="mt-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={testActionQuery}
                  onChange={(e) => setTestActionQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleTestClassification()}
                  placeholder="ex: modifier le fichier config.json"
                  className="flex-1 min-w-0 w-full px-3 py-2.5 min-h-[42px] rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 font-mono"
                />
                <button
                  onClick={handleTestClassification}
                  disabled={classifying}
                  className="px-4 py-2.5 min-h-[42px] rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                >
                  {classifying ? '...' : 'Évaluer'}
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                <span>Suggestions :</span>
                <button onClick={() => setTestActionQuery('Lire la météo')} className="underline hover:text-cyan-400">Météo (N0)</button>
                •
                <button onClick={() => setTestActionQuery('Ouvrir YouTube')} className="underline hover:text-emerald-400">Ouvrir app (N1)</button>
                •
                <button onClick={() => setTestActionQuery('Envoyer un SMS à Paul')} className="underline hover:text-amber-400">SMS (N2)</button>
                •
                <button onClick={() => setTestActionQuery('Supprimer le fichier secret')} className="underline hover:text-orange-400">Fichier (N3)</button>
                •
                <button onClick={() => setTestActionQuery('Payer 100€ par virement')} className="underline hover:text-rose-400">Paiement (N4)</button>
              </div>
            </div>
          </div>

          {testClassification && (
            <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-700 space-y-2 mt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-200">Résultat :</span>
                <span className={`text-xs px-2 py-0.5 rounded font-mono font-bold border ${getLevelBadgeClass(testClassification.level)}`}>
                  {testClassification.levelName}
                </span>
              </div>
              <p className="text-xs text-slate-300">{testClassification.description}</p>
              <div className="text-[11px] text-slate-400 border-t border-slate-800 pt-1.5 flex flex-wrap justify-between gap-2">
                <span>Confirmation requise : {testClassification.requiresExplicitConfirmation ? 'Oui' : 'Non'}</span>
                <span>Permissions : {testClassification.requiredPermissions?.join(', ') || 'Aucune'}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* AGENTS PERMISSIONS & GOVERNANCE MATRIX */}
      <div className="p-4 sm:p-5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className="w-5 h-5 text-cyan-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-100">
              Permissions par module de l'assistant
            </h2>
          </div>
          <span className="text-xs text-slate-400">
            {assignments.length} modules répertoriés • {status?.disabledAgents?.length || 0} désactivé(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono">
                <th className="py-2.5 px-3">Agent</th>
                <th className="py-2.5 px-3">Statut</th>
                <th className="py-2.5 px-3">Permissions Actives</th>
                <th className="py-2.5 px-3">Permissions Révoquées</th>
                <th className="py-2.5 px-3 text-right">Actions de Sécurité</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {assignments.map((agent) => (
                <tr key={agent.agentId} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-3 px-3 font-mono font-semibold text-slate-200">
                    {agent.agentId}
                  </td>
                  <td className="py-3 px-3">
                    {agent.isAgentDisabled ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/30">
                        DÉSACTIVÉ
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                        ACTIF
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex flex-wrap gap-1 max-w-md">
                      {agent.grantedPermissions.map((p) => (
                        <button
                          key={p}
                          onClick={() => handleTogglePermission(agent.agentId, p, true)}
                          title="Cliquer pour révoquer cette permission"
                          className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-950/40 hover:bg-rose-950/60 text-emerald-300 hover:text-rose-300 border border-emerald-700/40 hover:border-rose-700/40 transition-colors font-mono cursor-pointer"
                        >
                          ✓ {p}
                        </button>
                      ))}
                      {agent.grantedPermissions.length === 0 && (
                        <span className="text-slate-500 italic">Aucune</span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex flex-wrap gap-1 max-w-xs">
                      {agent.revokedPermissions.map((p) => (
                        <button
                          key={p}
                          onClick={() => handleTogglePermission(agent.agentId, p, false)}
                          title="Cliquer pour restaurer cette permission"
                          className="px-1.5 py-0.5 rounded text-[10px] bg-rose-950/30 hover:bg-emerald-950/50 text-rose-400 hover:text-emerald-300 border border-rose-800/40 hover:border-emerald-700/40 transition-colors font-mono cursor-pointer"
                        >
                          ✕ {p}
                        </button>
                      ))}
                      {agent.revokedPermissions.length === 0 && (
                        <span className="text-slate-600 italic">0 révoquée</span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => handleRevokeAll(agent.agentId)}
                      className="px-2 py-1 text-[11px] font-medium rounded bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 border border-slate-700 transition-colors"
                      title="Révoquer tous les droits"
                    >
                      Révoquer Tout
                    </button>
                    <button
                      onClick={() => handleToggleAgent(agent.agentId, agent.isAgentDisabled)}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded border transition-colors ${
                        agent.isAgentDisabled
                          ? 'bg-emerald-900/40 text-emerald-300 border-emerald-700 hover:bg-emerald-800/60'
                          : 'bg-rose-900/40 text-rose-300 border-rose-700 hover:bg-rose-800/60'
                      }`}
                    >
                      {agent.isAgentDisabled ? 'Activer Agent' : 'Désactiver'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECURE LOCAL AUDIT TRAIL */}
      <div className="p-4 sm:p-5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-indigo-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-100">
                Journal d'audit local sécurisé
              </h2>
              <p className="text-xs text-slate-400">
                Historique protégé sur votre appareil. Les mots de passe et clés sont masqués avant enregistrement.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleExportAuditLogs}
              className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter JSON
            </button>
            {confirmClearLogs ? (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleClearAuditLogs}
                  className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
                >
                  Confirmer
                </button>
                <button
                  onClick={() => setConfirmClearLogs(false)}
                  className="px-2.5 py-2 min-h-[40px] text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClearLogs(true)}
                className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg bg-rose-950/40 hover:bg-rose-900 text-rose-300 border border-rose-800/40 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Purger
              </button>
            )}
          </div>
        </div>

        {/* LOG FILTERS */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 relative min-w-0">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
            <input
              type="text"
              value={logSearchQuery}
              onChange={(e) => setLogSearchQuery(e.target.value)}
              placeholder="Filtrer par action, module ou justification..."
              className="w-full pl-9 pr-3 py-2.5 min-h-[42px] rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 font-mono"
            />
          </div>

          <select
            value={logFilterLevel}
            onChange={(e) => setLogFilterLevel(e.target.value)}
            className="px-3 py-2.5 min-h-[42px] rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-300 focus:outline-none focus:border-cyan-500 font-mono"
          >
            <option value="all">Tous les niveaux</option>
            <option value="0">Niveau 0 (Information)</option>
            <option value="1">Niveau 1 (Courant)</option>
            <option value="2">Niveau 2 (Important)</option>
            <option value="3">Niveau 3 (Sensible)</option>
            <option value="4">Niveau 4 (Critique)</option>
          </select>
        </div>

        {/* LOG ENTRIES LIST */}
        <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Aucune entrée d'audit ne correspond à vos critères de recherche.
            </div>
          ) : (
            filteredLogs.map((log) => (
              <div
                key={log.id}
                className="p-3 rounded-lg bg-slate-950/60 border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:border-slate-700 transition-colors"
              >
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${getLevelBadgeClass(log.level)}`}>
                      N{log.level}
                    </span>
                    <span className="font-mono font-semibold text-slate-200 break-all">{log.actionName}</span>
                    <span className="text-slate-500">•</span>
                    <span className="font-mono text-cyan-400">{log.agentId}</span>
                    <span className="text-slate-500">•</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.2 rounded uppercase ${
                        log.status === 'approved' || log.status === 'executed'
                          ? 'text-emerald-400'
                          : log.status === 'emergency_stopped' || log.status === 'blocked'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                  <p className="text-slate-400 text-[11px] leading-relaxed">{log.justification}</p>
                </div>

                <div className="text-right shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-1 text-[10px] text-slate-500 font-mono">
                  <span>{new Date(log.timestamp).toLocaleTimeString()}</span>
                  <span className="text-slate-600" title={`Signature: ${log.integrityHash}`}>
                    {log.integrityHash.substring(0, 12)}...
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
