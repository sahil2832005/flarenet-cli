import path from 'node:path';
import { isObject, isText } from './fn-util-json.js';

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

/** Reads tsconfig.json with the configs that it extends. The closest value wins. */
export function readCompilerOptions(
    configs: Map<string, string>,
    file = 'tsconfig.json',
    depth = 0,
): CompilerOptions {
    const config = parseJsonWithComments(configs.get(file) ?? '');
    const parents = [config.extends].flat().filter(isText);
    const local = parents.filter((name) => name.startsWith('.'));
    const inherited = depth < MAX_EXTENDS ? local : [];
    const options: CompilerOptions[] = inherited.map((name) => {
        const parent = path.posix.join(path.posix.dirname(file), name);
        const parentFile = parent.endsWith('.json') ? parent : `${parent}.json`;
        return readCompilerOptions(configs, parentFile, depth + 1);
    });

    const { baseUrl, paths, module, moduleResolution, target } = readOwnOptions(config);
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

// Leaves out values of the wrong type, so that a broken file does not stop the scan.
function readOwnOptions({ compilerOptions }: Record<string, unknown>): CompilerOptions {
    if (!isObject(compilerOptions)) return {};
    const { paths: aliases, ...options } = compilerOptions;
    const texts = Object.entries(options).filter(([, value]) => isText(value));
    const paths = Object.entries(isObject(aliases) ? aliases : {})
        .filter(([, targets]) => Array.isArray(targets))
        .map(([name, targets]) => [name, (targets as unknown[]).filter(isText)]);
    return {
        ...Object.fromEntries(texts),
        ...(paths.length > 0 && { paths: Object.fromEntries(paths) }),
    };
}

// tsconfig.json can contain comments and trailing commas. Strings are left as they are. Text
// or a comment without an end also matches, so that the search does not start again and again.
function parseJsonWithComments(text: string): Record<string, unknown> {
    const json = text
        .replace(
            /("(?:\\.|[^"\\\n])*"?)|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
            (_match, string) => string ?? '',
        )
        .replace(/("(?:\\.|[^"\\\n])*"?)|,(?=\s*[}\]])/g, (_match, string) => string ?? '');
    try {
        const config: unknown = JSON.parse(json);
        return isObject(config) ? config : {};
    } catch {
        return {};
    }
}
