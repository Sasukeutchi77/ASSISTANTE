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
    <div className="flex-1 h-full w-full min-h-0 flex flex-col overflow-hidden bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-slate-950/90 px-3.5 sm:px-4 py-2.5 text-xs text-slate-300 shrink-0">
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <Monitor size={14} className="text-cyan-400 shrink-0" />
          <span className="truncate">
            Observer et analyser l’écran Android en direct
          </span>
        </span>
        <button
          type="button"
          onClick={() => navigate('/screen-vision')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 min-h-[38px] font-medium text-cyan-200 hover:bg-cyan-500/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Analyse d’écran
          <ArrowRight size={13} />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <VisionStudio onInsertIntoChat={onInsertIntoChat} />
      </div>
    </div>
  );
};
