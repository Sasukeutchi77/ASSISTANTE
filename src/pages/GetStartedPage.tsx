import { Sparkles, Bot, Wrench, Shield, ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router';
import appIcon from '../assets/images/openjarvis_app_icon_1787449013809.jpg';

export function GetStartedPage() {
  const navigate = useNavigate();

  const steps = [
    {
      title: '1. Voix & Texte',
      desc: 'Discutez naturellement par écrit, en dictée vocale ou par commande mains libres sur Android.',
      icon: Sparkles,
      color: 'text-cyan-400',
    },
    {
      title: '2. Actions Téléphone',
      desc: 'L’assistant comprend votre demande : recherche web, rappels, appels, messages ou lecture de photos.',
      icon: Wrench,
      color: 'text-amber-400',
    },
    {
      title: '3. Demandes Complètes',
      desc: 'Pour les questions complexes, plusieurs vérifications s’enchaînent automatiquement pour vous donner une réponse claire.',
      icon: Bot,
      color: 'text-purple-400',
    },
    {
      title: '4. Mémoire Locale',
      desc: 'Vos documents et préférences restent enregistrés sur votre appareil sous votre contrôle.',
      icon: Shield,
      color: 'text-emerald-400',
    },
  ];

  return (
    <div className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-slate-950 text-slate-100">
      <div className="max-w-4xl mx-auto w-full min-w-0 space-y-6 sm:space-y-8">
        <div className="text-center space-y-3 py-4 sm:py-6">
          <div className="relative inline-block mx-auto mb-2">
            <img
              src={appIcon}
              alt="Icône ASSISTANTE"
              referrerPolicy="no-referrer"
              className="w-20 h-20 rounded-2xl border-2 border-cyan-400/50 shadow-lg shadow-cyan-500/25 object-cover"
            />
            <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-slate-950 flex items-center justify-center">
              <Sparkles className="w-2.5 h-2.5 text-white" />
            </div>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-100 tracking-tight">
            Bienvenue dans ASSISTANTE
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            Votre assistant personnel Android pour la voix, les messages, l’agenda, l’analyse d’écran et les routines du quotidien.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {steps.map((s, idx) => {
            const Icon = s.icon;
            return (
              <div
                key={idx}
                className="p-4 sm:p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-2.5"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 shrink-0">
                    <Icon className={`w-5 h-5 ${s.color}`} />
                  </div>
                  <h3 className="font-semibold text-sm text-slate-100">{s.title}</h3>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed pl-1">
                  {s.desc}
                </p>
              </div>
            );
          })}
        </div>

        <div className="text-center pt-2 pb-2">
          <button
            onClick={() => navigate('/')}
            className="px-6 min-h-[46px] rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 transition-all cursor-pointer"
          >
            <span>Démarrer une conversation</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
