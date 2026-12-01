const CASING: Record<string, string> = {
  deepseek: 'DeepSeek',
  gpt: 'GPT',
  glm: 'GLM',
  qwen: 'Qwen',
  gemini: 'Gemini',
  claude: 'Claude',
  llama: 'Llama',
  kimi: 'Kimi',
  mistral: 'Mistral',
  grok: 'Grok',
  openai: 'OpenAI',
  nvidia: 'NVIDIA',
}

/** `deepseek-v4.1-flash-1017` → `DeepSeek V4.1 Flash`: readable, with build dates dropped. */
export function prettyModel(id?: string | null): string {
  if (!id) return 'Model'
  const base = id.split('/').pop() ?? id
  const parts = base.split(/[-_\s:]+/).filter(Boolean)
  while (parts.length > 1 && /^\d{4,}$/.test(parts[parts.length - 1])) parts.pop()
  return parts.map(p => CASING[p.toLowerCase()] ?? p.charAt(0).toUpperCase() + p.slice(1)).join(' ')
}
