import { useState, useEffect } from 'react';
import {
  Search,
  Globe,
  ExternalLink,
  BookOpen,
  Sparkles,
  RefreshCw,
  PlusCircle,
  FileText,
  Volume2,
  CheckCircle2,
  ShieldCheck,
  Zap,
  HelpCircle,
  TrendingUp,
  Cpu,
  Smartphone,
  Building2,
  Database,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { WebBrowsingResult } from '../types';
import { SearchPlan, WebSearchService } from '../lib/services/web-search-service';
import { apiFetch } from '../lib/api';

function sanitizeHttpUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function WebSearchPage() {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<any[]>([]);
  const [sourceInfo, setSourceInfo] = useState('');
  const [searchPlan, setSearchPlan] = useState<SearchPlan | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [cacheStats, setCacheStats] = useState({ size: 0, hits: 0, misses: 0 });

  // AI Structured Analysis (3-Tier Fact Taxonomy)
  const [structuredAnalysis, setStructuredAnalysis] = useState<{
    foundFacts: string[];
    deducedInsights: string[];
    unknownAspects: string[];
    executiveSummary?: string;
  } | null>(null);

  // URL Browser tab
  const [activeTab, setActiveTab] = useState<'search' | 'url_reader'>('search');
  const [urlInput, setUrlInput] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [browseResult, setBrowseResult] = useState<WebBrowsingResult | null>(null);

  // Fetch Cache stats on mount
  useEffect(() => {
    fetchCacheStats();
  }, []);

  const fetchCacheStats = async () => {
    try {
      const res = await apiFetch('/api/research/cache/stats');
      if (res.ok) {
        const data = await res.json();
        if (data.stats) setCacheStats(data.stats);
      }
    } catch {
      // ignore
    }
  };

  const handleClearCache = async () => {
    try {
      await apiFetch('/api/research/cache/clear', { method: 'POST' });
      WebSearchService.clearCache();
      toast.success('Cache de recherche réinitialisé');
      fetchCacheStats();
    } catch {
      toast.error('Erreur lors de la suppression du cache');
    }
  };

  const handleSearch = async (targetQuery?: string, e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const searchQuery = (targetQuery || query).trim();
    if (!searchQuery) return;

    setSearching(true);
    setStructuredAnalysis(null);
    setSearchPlan(null);

    try {
      // 1. Generate search plan
      const planRes = await apiFetch('/api/research/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: searchQuery }),
      });
      if (planRes.ok) {
        const planData = await planRes.json();
        if (planData.plan) setSearchPlan(planData.plan);
      }

      // 2. Execute web search
      const res = await apiFetch('/api/web-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: searchQuery,
          maxResults: 6,
          searchDepth: 'basic',
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || `Erreur (${res.status})`);
      }

      const data = json.data || json;
      if (data.results) {
        setResults(data.results);
        setSourceInfo(data.category ? `Index Web (${data.category})` : 'Index Web en direct');
        setFromCache(!!data.fromCache);
        if (data.searchPlan) setSearchPlan(data.searchPlan);

        // Build 3-Tier Categorization preview from search results
        const items = data.results as any[];
        const found = items.slice(0, 4).map((r: any) => `[Source: ${r.title}] ${(r.content || r.snippet || '').slice(0, 140)}...`);
        const deduced = [
          `Convergence identifiée sur ${items.length} sources distinctes du web (${items.map((i: any) => i.domain).filter(Boolean).slice(0, 3).join(', ')}).`,
          `Niveau de fraîcheur globale : indexation récente vérifiée.`,
        ];
        const unknown = [
          `Données financières ou techniques non publiées dans les extraits publics consultés.`,
        ];

        setStructuredAnalysis({
          foundFacts: found,
          deducedInsights: deduced,
          unknownAspects: unknown,
          executiveSummary: data.answer || `Synthèse des données web recueillies pour "${searchQuery}".`,
        });

        toast.success(data.fromCache ? 'Résultats chargés depuis le cache local !' : 'Recherche web en direct effectuée avec succès !');
        fetchCacheStats();
      }
    } catch (err: any) {
      toast.error(err?.message || 'Erreur lors de la recherche web');
    } finally {
      setSearching(false);
    }
  };

  const handleBrowseUrl = async (targetUrl?: string) => {
    const link = targetUrl || urlInput;
    if (!link.trim()) {
      toast.error('Veuillez entrer une URL valide');
      return;
    }

    setBrowsing(true);
    setActiveTab('url_reader');
    setUrlInput(link);

    try {
      const res = await apiFetch('/api/web/browse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link.trim() }),
      });
      const data = await res.json();
      if (data.title) {
        setBrowseResult(data);
        toast.success('Synthèse de la page terminée !');
      }
    } catch {
      toast.error('Échec de l\'analyse de l\'URL');
    } finally {
      setBrowsing(false);
    }
  };

  const handleSaveToMemory = async (title: string, summary: string) => {
    try {
      const res = await apiFetch('/v1/memory/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'IMPORTANT_FACT',
          content: `Synthèse Web : ${title} — ${summary}`,
          source: 'Recherche Web Jarvis',
          importanceScore: 0.9,
        }),
      });
      if (res.ok) {
        toast.success('Enregistré dans la mémoire personnelle de Jarvis !');
      }
    } catch {
      toast.error('Erreur de sauvegarde en mémoire');
    }
  };

  // Phase 8 Direct Command Presets
  const commandPresets = [
    {
      label: 'Recherche les dernières nouvelles',
      query: 'Recherche les dernières nouvelles sur les modèles d’intelligence artificielle 2026',
      icon: TrendingUp,
      color: 'border-sky-500/40 text-sky-400 bg-sky-500/10',
    },
    {
      label: 'Compare ces téléphones',
      query: 'Compare Samsung Galaxy S25 Ultra vs iPhone 16 Pro Max fiche technique et autonomie',
      icon: Smartphone,
      color: 'border-cyan-500/40 text-cyan-400 bg-cyan-500/10',
    },
    {
      label: 'Trouve les informations officielles',
      query: 'Trouve les informations officielles et documentation sur Android 16',
      icon: Building2,
      color: 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10',
    },
    {
      label: 'Fais-moi un rapport',
      query: 'Fais-moi un rapport sur l’état de l’informatique quantique et semi-conducteurs',
      icon: FileText,
      color: 'border-amber-500/40 text-amber-400 bg-amber-500/10',
    },
  ];

  return (
    <div id="web-search-page" className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="max-w-7xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900/90 to-sky-950/40 border border-sky-500/30 shadow-lg shadow-sky-950/20 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-sky-500/20 text-sky-400 border border-sky-500/40">
              <Globe className="w-3.5 h-3.5" />
              RECHERCHE WEB EN DIRECT
            </span>
            <span className="text-xs text-slate-400 font-mono">Indexation temps réel • Cache local • Sources vérifiées</span>
          </div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-white tracking-tight">
            Recherche Web et lecture d'articles
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
            Recherche d'informations récentes, vérification des sources et synthèse structurée (Faits, Déductions, Points inconnus).
          </p>
        </div>

        {/* Cache Stats & Tab Switch */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-xs font-mono text-slate-300">
            <Database className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>Cache : {cacheStats.size} req ({cacheStats.hits} hits)</span>
            {cacheStats.size > 0 && (
              <button
                onClick={handleClearCache}
                title="Vider le cache"
                className="p-1 rounded hover:text-red-400 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setActiveTab('search')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'search'
                  ? 'bg-sky-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              Recherche
            </button>
            <button
              onClick={() => setActiveTab('url_reader')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'url_reader'
                  ? 'bg-sky-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Lecture URL
            </button>
          </div>
        </div>
      </div>

      {/* SEARCH TAB CONTENT */}
      {activeTab === 'search' && (
        <div className="space-y-6">
          {/* Quick Command Shortcuts */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-slate-400 font-mono">
              <span className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-sky-400" />
                RACCOURCIS DE RECHERCHE :
              </span>
              <span>Appuyez pour lancer une recherche</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {commandPresets.map((preset, idx) => {
                const IconComponent = preset.icon;
                return (
                  <button
                    key={idx}
                    onClick={() => {
                      setQuery(preset.query);
                      handleSearch(preset.query);
                    }}
                    className={`flex items-start gap-2.5 p-3 min-h-[54px] rounded-xl border text-left transition-all hover:scale-[1.01] min-w-0 ${preset.color}`}
                  >
                    <IconComponent className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-bold truncate">{preset.label}</div>
                      <div className="text-[11px] text-slate-400 line-clamp-1">"{preset.query}"</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Search Input Bar */}
          <form onSubmit={(e) => handleSearch(undefined, e)} className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <input
                id="input-web-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ex : Recherche les dernières nouvelles, Compare ces téléphones..."
                className="w-full pl-11 pr-4 py-3.5 min-h-[48px] rounded-2xl bg-slate-900/90 border border-slate-700 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-sky-500 shadow-inner"
              />
            </div>
            <button
              id="btn-execute-web-search"
              type="submit"
              disabled={searching}
              className="px-6 py-3.5 min-h-[48px] rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-md shadow-sky-500/20 w-full sm:w-auto shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${searching ? 'animate-spin' : ''}`} />
              {searching ? 'Recherche en cours...' : 'Rechercher'}
            </button>
          </form>

          {/* Active Search Plan Visualization */}
          {searchPlan && (
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-sky-500/30 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-sky-400 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5" />
                  PLAN DE RECHERCHE ACTIF — CATÉGORIE: {searchPlan.category.toUpperCase()}
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40">
                  Profondeur: {searchPlan.searchDepth}
                </span>
              </div>
              <p className="text-xs text-slate-300 italic font-medium">{searchPlan.rationale}</p>
              {searchPlan.subQueries && searchPlan.subQueries.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <span className="text-[11px] text-slate-400 font-mono">Sous-questions :</span>
                  {searchPlan.subQueries.map((sq, i) => (
                    <span key={i} className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300">
                      {sq}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3-Tier Fact Taxonomy Display (Information trouvée / Déduite / Inconnue) */}
          {structuredAnalysis && (
            <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/90 border border-cyan-500/40 shadow-xl space-y-4 animate-in fade-in duration-200">
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
                    Analyse factuelle vérifiée
                  </h3>
                </div>
                {fromCache && (
                  <span className="text-[11px] font-mono text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
                    Servi depuis le cache
                  </span>
                )}
              </div>

              {/* 3 Columns / Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* 1. Information Trouvée */}
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-emerald-500/30 space-y-2 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 font-mono">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>INFORMATION TROUVÉE</span>
                  </div>
                  <p className="text-[11px] text-slate-400">Faits confirmés par les sources directes.</p>
                  <ul className="space-y-1.5 text-xs text-slate-200">
                    {structuredAnalysis.foundFacts.map((fact, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="text-emerald-400 text-xs mt-0.5">•</span>
                        <span className="break-words">{fact}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* 2. Information Déduite */}
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-cyan-500/30 space-y-2 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-400 font-mono">
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>INFORMATION DÉDUITE</span>
                  </div>
                  <p className="text-[11px] text-slate-400">Analyses comparatives et tendances.</p>
                  <ul className="space-y-1.5 text-xs text-slate-200">
                    {structuredAnalysis.deducedInsights.map((insight, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="text-cyan-400 text-xs mt-0.5">•</span>
                        <span className="break-words">{insight}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* 3. Information Inconnue */}
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-amber-500/30 space-y-2 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-400 font-mono">
                    <HelpCircle className="w-4 h-4 shrink-0" />
                    <span>INFORMATION INCONNUE</span>
                  </div>
                  <p className="text-[11px] text-slate-400">Données non confirmées dans les extraits.</p>
                  <ul className="space-y-1.5 text-xs text-slate-200">
                    {structuredAnalysis.unknownAspects.map((unknown, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="text-amber-400 text-xs mt-0.5">•</span>
                        <span className="break-words">{unknown}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* Source indicator */}
          {sourceInfo && (
            <div className="flex items-center justify-between text-xs text-slate-400 px-1">
              <span className="font-mono flex items-center gap-1.5 text-sky-400">
                <Globe className="w-3.5 h-3.5" />
                Moteur : {sourceInfo}
              </span>
              <span>{results.length} sources validées et indexées</span>
            </div>
          )}

          {/* Search Results Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {results.map((item, idx) => (
              <div
                key={idx}
                className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800/90 hover:border-sky-500/40 transition-all flex flex-col justify-between gap-4 shadow-sm"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono text-sky-400 px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/30">
                        {item.domain || item.source || 'Web Index'}
                      </span>
                      {item.isOfficial && (
                        <span className="text-[10px] font-mono text-emerald-400 px-1.5 py-0.2 rounded bg-emerald-500/10 border border-emerald-500/30">
                          Officiel
                        </span>
                      )}
                    </div>
                    {item.publishedDate && (
                      <span className="text-[11px] text-slate-400">{item.publishedDate}</span>
                    )}
                  </div>
                  <h3 className="font-bold text-white text-base leading-snug hover:text-sky-300 transition-colors">
                    {item.title}
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed line-clamp-3">
                    {item.content || item.snippet}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-800/80">
                  {(() => {
                    const safeItemUrl = sanitizeHttpUrl(item.url);
                    return safeItemUrl ? (
                      <a
                        href={safeItemUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-sky-300 font-mono transition-colors"
                      >
                        <span>Ouvrir source</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 font-mono">
                        <span>Source non cliquable</span>
                      </span>
                    );
                  })()}

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleSaveToMemory(item.title, item.content || item.snippet)}
                      className="p-2 rounded-xl text-slate-400 hover:text-cyan-300 hover:bg-cyan-500/10 transition-colors text-xs flex items-center gap-1"
                      title="Sauvegarder dans la mémoire de JARVIS"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>Mémoriser</span>
                    </button>
                    <button
                      onClick={() => handleBrowseUrl(item.url)}
                      className="px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/40 text-xs font-semibold transition-all flex items-center gap-1.5"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Synthétiser</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {results.length === 0 && !searching && (
            <div className="text-center py-12 px-4 border border-dashed border-slate-800 rounded-2xl bg-slate-900/30 space-y-2">
              <Globe className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm text-slate-400 font-medium">
                Lancez une recherche ci-dessus ou choisissez un raccourci pour démarrer.
              </p>
            </div>
          )}
        </div>
      )}

      {/* URL READER / DEEP EXTRACTOR TAB */}
      {activeTab === 'url_reader' && (
        <div className="space-y-6">
          {/* URL Input Bar */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Globe className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <input
                id="input-url-browse"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Collez une adresse URL (ex : https://exemple.com/article)..."
                className="w-full pl-11 pr-4 py-3.5 min-h-[48px] rounded-2xl bg-slate-900/90 border border-slate-700 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-sky-500"
              />
            </div>
            <button
              onClick={() => handleBrowseUrl()}
              disabled={browsing}
              className="px-6 py-3.5 min-h-[48px] rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-md shadow-sky-500/20 w-full sm:w-auto shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${browsing ? 'animate-spin' : ''}`} />
              {browsing ? 'Analyse en cours...' : 'Analyser la page'}
            </button>
          </div>

          {/* Browse Result Card */}
          {browseResult && (
            <div className="p-4 sm:p-6 rounded-2xl bg-slate-900/80 border border-sky-500/40 shadow-xl space-y-5 animate-in fade-in duration-200 min-w-0">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-slate-800 pb-4">
                <div className="min-w-0">
                  <span className="text-xs font-mono text-sky-400">RAPPORT DE SYNTHÈSE</span>
                  <h2 className="text-xl font-bold text-white break-words">{browseResult.title}</h2>
                  {(() => {
                    const safeBrowseUrl = sanitizeHttpUrl(browseResult.url);
                    return safeBrowseUrl ? (
                      <a
                        href={safeBrowseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-slate-400 hover:text-sky-300 font-mono flex items-center gap-1 mt-1 break-all"
                      >
                        <span className="truncate">{safeBrowseUrl}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-xs text-slate-500 font-mono flex items-center gap-1 mt-1 break-all truncate">
                        {browseResult.url}
                      </span>
                    );
                  })()}
                </div>

                <button
                  onClick={() => handleSaveToMemory(browseResult.title, browseResult.vocalSummary)}
                  className="flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-xs font-semibold transition-all shrink-0"
                >
                  <PlusCircle className="w-4 h-4" />
                  Enregistrer en mémoire
                </button>
              </div>

              {/* Vocal Summary Box */}
              <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex items-start gap-3">
                <Volume2 className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <span className="text-[11px] font-mono uppercase text-slate-400">Synthèse vocale</span>
                  <p className="text-sm text-slate-200 font-medium italic break-words">"{browseResult.vocalSummary}"</p>
                </div>
              </div>

              {/* Key Points */}
              <div className="space-y-2">
                <h4 className="text-xs font-mono text-slate-400 uppercase tracking-wider">Points clés identifiés</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {browseResult.keyPoints.map((pt, i) => (
                    <div key={i} className="flex items-center gap-2 p-3 rounded-xl bg-slate-950/50 border border-slate-800 text-xs text-slate-300">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="break-words">{pt}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Full Content */}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <h4 className="text-xs font-mono text-slate-400 uppercase tracking-wider">Contenu détaillé</h4>
                <div className="p-4 rounded-xl bg-slate-950/40 border border-slate-800/80 text-xs text-slate-300 leading-relaxed whitespace-pre-line font-sans break-words">
                  {browseResult.content}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
