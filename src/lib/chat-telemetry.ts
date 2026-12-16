export function engineFromCompletionChunk(chunk: any): string | undefined {
  if (!chunk) return undefined;
  if (chunk.engine) return chunk.engine;
  if (chunk.model_engine) return chunk.model_engine;
  if (chunk.telemetry?.engine) return chunk.telemetry.engine;
  return undefined;
}

export function resolveChatEngine({
  routedEngine,
  serverEngine,
  selectedOwner,
}: {
  routedEngine?: string;
  serverEngine?: string;
  selectedModel?: string;
  selectedOwner?: string;
}): string {
  const raw = routedEngine || serverEngine || '';
  const lower = raw.toLowerCase();
  if (lower.includes('local') || lower.includes('on-device') || selectedOwner === 'local') {
    return 'Moteur local';
  }
  if (lower.includes('hybrid') || lower.includes('hybride')) {
    return 'Moteur hybride';
  }
  return 'Moteur assistant';
}
