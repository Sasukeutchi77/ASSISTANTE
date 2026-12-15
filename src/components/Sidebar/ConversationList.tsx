import { MessageSquare, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useAppStore } from '../../lib/store';

interface Props {
  searchQuery?: string;
}

export function ConversationList({ searchQuery = '' }: Props) {
  const navigate = useNavigate();
  const conversations = useAppStore((s) => s.conversations);
  const activeId = useAppStore((s) => s.activeId);
  const selectConversation = useAppStore((s) => s.selectConversation);
  const deleteConversation = useAppStore((s) => s.deleteConversation);

  const filtered = conversations.filter((c) =>
    (c.title || 'Nouvelle conversation').toLowerCase().includes(searchQuery.toLowerCase()),
  );

  if (filtered.length === 0) {
    return (
      <div
        className="px-3 py-6 text-center text-xs"
        style={{ color: 'var(--color-text-tertiary)' }}
      >
        {searchQuery ? 'Aucune conversation trouvée' : 'Aucun historique'}
      </div>
    );
  }

  return (
    <div className="space-y-0.5 px-1 py-1">
      {filtered.map((conv) => {
        const isActive = conv.id === activeId;
        return (
          <div
            key={conv.id}
            onClick={() => {
              selectConversation(conv.id);
              navigate('/');
            }}
            className="group flex items-center justify-between px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors hover:bg-[var(--color-bg-secondary)]"
            style={{
              backgroundColor: isActive ? 'var(--color-accent-subtle)' : undefined,
              color: isActive ? 'var(--color-text)' : 'var(--color-text-secondary)',
              fontWeight: isActive ? 500 : 400,
            }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <MessageSquare
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: isActive ? 'var(--color-accent)' : 'var(--color-text-tertiary)' }}
              />
              <span className="truncate">{conv.title || 'Discussion OpenJarvis'}</span>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                deleteConversation(conv.id);
              }}
              className="opacity-0 group-hover:opacity-100 p-1 rounded transition-opacity cursor-pointer hover:text-rose-500"
              style={{ color: 'var(--color-text-tertiary)' }}
              title="Supprimer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
