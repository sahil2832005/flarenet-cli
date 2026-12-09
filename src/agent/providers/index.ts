import type { AIProvider } from './types.js';

export type ProviderName = 'claude' | 'gemini' | 'openai';

const ENV_KEYS: Record<ProviderName, string> = {
  claude: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
};

export function detectAvailableProviders(): ProviderName[] {
  return (Object.entries(ENV_KEYS) as [ProviderName, string][])
    .filter(([, envKey]) => !!process.env[envKey])
    .map(([name]) => name);
}

export async function createProvider(name: ProviderName): Promise<AIProvider> {
  const apiKey = process.env[ENV_KEYS[name]];
  if (!apiKey) {
    throw new Error(
      `${ENV_KEYS[name]} is not set.\n` +
      `Run: export ${ENV_KEYS[name]}=your_api_key`
    );
  }

  switch (name) {
    case 'claude': {
      const { ClaudeProvider } = await import('./claude.js');
      return new ClaudeProvider(apiKey);
    }
    case 'gemini': {
      const { GeminiProvider } = await import('./gemini.js');
      return new GeminiProvider(apiKey);
    }
    case 'openai': {
      const { OpenAIProvider } = await import('./openai.js');
      return new OpenAIProvider(apiKey);
    }
  }
}
