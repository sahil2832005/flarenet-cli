import path from 'node:path';

const MAX_EXTENDS = 5;

/** The TypeScript options that the scan uses. */
export interface CompilerOptions {
    baseUrl?: string;
    paths?: Record<string, string[]>;
    module?: string;
    moduleResolution?: string;
    target?: string;
    /** True when a config extends a package, whose options the scan cannot read. */
    extendsPackage?: boolean;
}

interface TypeScriptConfig {
    extends?: string | string[];
    compilerOptions?: CompilerOptions;
}

/** Reads tsconfig.json with the configs that it extends. The closest value wins. */
export function readCompilerOptions(
    configs: Map<string, string>,
    file = 'tsconfig.json',
    depth = 0,
): CompilerOptions {
    const config = parseJsonWithComments(configs.get(file) ?? '');
    const parents = [config.extends ?? []].flat();
    const local = parents.filter((name) => name.startsWith('.'));
    const inherited = depth < MAX_EXTENDS ? local : [];
    const options: CompilerOptions[] = inherited.map((name) => {
        const parent = path.posix.join(path.posix.dirname(file), name);
        const parentFile = parent.endsWith('.json') ? parent : `${parent}.json`;
        return readCompilerOptions(configs, parentFile, depth + 1);
    });

    const { baseUrl, paths, module, moduleResolution, target } = config.compilerOptions ?? {};
    return Object.assign(
        {},
        ...options,
        local.length < parents.length && { extendsPackage: true },
        baseUrl && { baseUrl: path.posix.join(path.posix.dirname(file), baseUrl) },
        paths && { paths },
        module && { module },
        moduleResolution && { moduleResolution },
        target && { target },
    ) as CompilerOptions;
}

// tsconfig.json can contain comments and trailing commas. Strings are left as they are.
function parseJsonWithComments(text: string): TypeScriptConfig {
    const json = text
        .replace(
            /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
            (_match, string) => string ?? '',
        )
        .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_match, string) => string ?? '');
    try {
        return JSON.parse(json) as TypeScriptConfig;
    } catch {
        return {};
    }
}
