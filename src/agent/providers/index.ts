import type { AIProvider, ProviderName } from '../../types/fn-type-provider.js';

const ENV_KEYS: Record<ProviderName, string> = {
    claude: 'ANTHROPIC_API_KEY',
    gemini: 'GEMINI_API_KEY',
    openai: 'OPENAI_API_KEY',
};

/** Lists the providers that have an API key in the environment. */
export function detectAvailableProviders(): ProviderName[] {
    const names = Object.keys(ENV_KEYS) as ProviderName[];
    return names.filter((name) => process.env[ENV_KEYS[name]]);
}

/** Creates a provider. Loads its SDK only when it is used. */
export async function createProvider(name: ProviderName): Promise<AIProvider> {
    const envKey = ENV_KEYS[name];
    const apiKey = process.env[envKey];
    if (!apiKey) {
        throw new Error(`${envKey} is not set.\nRun: export ${envKey}=your_api_key`);
    }

    switch (name) {
        case 'claude': {
            const { ClaudeProvider } = await import('./fn-provider-claude.js');
            return new ClaudeProvider(apiKey);
        }
        case 'gemini': {
            const { GeminiProvider } = await import('./fn-provider-gemini.js');
            return new GeminiProvider(apiKey);
        }
        case 'openai': {
            const { OpenAIProvider } = await import('./fn-provider-openai.js');
            return new OpenAIProvider(apiKey);
        }
    }
}
