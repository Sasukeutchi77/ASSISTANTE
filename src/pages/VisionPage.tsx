import React from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, Monitor } from 'lucide-react';
import { VisionStudio } from '../components/Vision/VisionStudio';

interface VisionPageProps {
  onInsertIntoChat?: (image: string, analysis: string) => void;
}

export const VisionPage: React.FC<VisionPageProps> = ({ onInsertIntoChat }) => {
  const navigate = useNavigate();

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-slate-900">
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 py-2 text-xs text-slate-300 shrink-0">
        <span className="flex items-center gap-2 truncate">
          <Monitor size={14} className="text-cyan-400 shrink-0" />
          <span className="truncate">
            Besoin d’observer et d’analyser votre écran Android ou navigateur en temps réel ?
          </span>
        </span>
        <button
          type="button"
          onClick={() => navigate('/screen-vision')}
          className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-medium text-cyan-200 hover:bg-cyan-500/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Ouvrir Screen Vision
          <ArrowRight size={13} />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <VisionStudio onInsertIntoChat={onInsertIntoChat} />
      </div>
    </div>
  );
};
