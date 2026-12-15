export interface ModelCapabilities {
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  supportsStreaming: boolean;
  contextWindow: number;
}

export function getModelCapabilities(modelId: string): ModelCapabilities {
  const lower = (modelId || '').toLowerCase();
  const isGrok4 = lower.includes('grok-4');
  const isGrok3 = lower.includes('grok-3');
  return {
    supportsTools: true,
    supportsVision: isGrok4 || lower.includes('vision') || lower.includes('gemini') || lower.includes('qwen'),
    supportsReasoning: isGrok4 || isGrok3 || lower.includes('r1') || lower.includes('deepseek') || lower.includes('qwen'),
    supportsStreaming: true,
    contextWindow: isGrok4 ? 262144 : isGrok3 || lower.includes('llama') ? 131072 : 32768,
  };
}

export function isEmbedOnlyModel(modelId: string): boolean {
  const lower = (modelId || '').toLowerCase();
  return lower.includes('embed') || lower.includes('bge') || lower.includes('nomic-embed');
}
