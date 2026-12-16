import { isBuiltin } from 'node:module';
import path from 'node:path';
import type { PackageJson, ResolvedImport } from '../types/fn-type-project.js';

const SOURCE_EXTENSION = /\.[mc]?[jt]s$/;
const EXTENSIONS = ['', '.ts', '.js', '.mts', '.mjs', '.cts', '.cjs'];
const MAX_EXTENDS = 5;

interface Alias {
    /** Text before the "*", such as "@/". */
    prefix: string;
    suffix: string;
    targets: string[];
}

interface CompilerOptions {
    baseUrl?: string;
    paths?: Record<string, string[]>;
}

/** Creates a function that finds the file behind an import. */
export function createResolver(
    files: string[],
    configs: Map<string, string>,
    pkg: PackageJson,
): (from: string, module: string) => ResolvedImport {
    const known = new Set(files);
    const { baseUrl, aliases } = readAliases(configs, pkg);

    const findFile = (base: string): string | null => {
        const normalized = path.posix.normalize(base);
        const stem = normalized.replace(SOURCE_EXTENSION, '');
        const candidates = [normalized, stem, `${normalized}/index`].flatMap((name) =>
            EXTENSIONS.map((extension) => `${name}${extension}`),
        );
        return candidates.find((candidate) => known.has(candidate)) ?? null;
    };

    return (from, module) => {
        if (module.startsWith('.')) {
            const file = findFile(path.posix.join(path.posix.dirname(from), module));
            return { file, isLocal: true };
        }

        for (const { prefix, suffix, targets } of aliases) {
            if (!module.startsWith(prefix) || !module.endsWith(suffix)) continue;
            const rest = module.slice(prefix.length, module.length - suffix.length);
            const file = targets.map((target) => findFile(target.replace('*', rest))).find(Boolean);
            if (file) return { file, isLocal: true };
        }

        const file = baseUrl === null ? null : findFile(path.posix.join(baseUrl, module));
        return { file, isLocal: file !== null || !isPackage(module, pkg) };
    };
}

// Aliases come from tsconfig.json, from "imports" in package.json and from module-alias.
function readAliases(
    configs: Map<string, string>,
    pkg: PackageJson,
): { baseUrl: string | null; aliases: Alias[] } {
    const { baseUrl, paths = {} } = readCompilerOptions(configs, 'tsconfig.json');
    const base = baseUrl ?? '.';
    const aliases = Object.entries(paths).map(([pattern, targets]) =>
        toAlias(
            pattern,
            targets.map((target) => path.posix.join(base, target)),
        ),
    );

    for (const [pattern, target] of Object.entries(pkg.imports ?? {})) {
        aliases.push(toAlias(pattern, findTargets(target).flatMap(sourceCandidates)));
    }
    for (const [name, target] of Object.entries(pkg._moduleAliases ?? {})) {
        const targets = sourceCandidates(target);
        aliases.push(toAlias(name, targets), {
            prefix: `${name}/`,
            suffix: '',
            targets: targets.map((item) => `${item}/*`),
        });
    }
    return { baseUrl: baseUrl ?? null, aliases };
}

function toAlias(pattern: string, targets: string[]): Alias {
    const [prefix, suffix = ''] = pattern.split('*');
    return { prefix, suffix, targets };
}

function readCompilerOptions(
    configs: Map<string, string>,
    file: string,
    depth = 0,
): CompilerOptions {
    const config = parseJsonWithComments(configs.get(file) ?? '');
    const parents = [config.extends ?? []].flat().filter((name) => name.startsWith('.'));
    const inherited = depth < MAX_EXTENDS ? parents : [];
    const options: CompilerOptions[] = inherited.map((name) => {
        const parent = path.posix.join(path.posix.dirname(file), name);
        const parentFile = parent.endsWith('.json') ? parent : `${parent}.json`;
        return readCompilerOptions(configs, parentFile, depth + 1);
    });

    const { baseUrl, paths } = config.compilerOptions ?? {};
    return Object.assign(
        {},
        ...options,
        baseUrl && { baseUrl: path.posix.join(path.posix.dirname(file), baseUrl) },
        paths && { paths },
    );
}

function isPackage(module: string, pkg: PackageJson): boolean {
    if (isBuiltin(module)) return true;
    const [scope, name] = module.split('/');
    const packageName = scope.startsWith('@') ? `${scope}/${name}` : scope;
    const { dependencies, devDependencies, peerDependencies, optionalDependencies } = pkg;
    return [dependencies, devDependencies, peerDependencies, optionalDependencies].some(
        (packages) => packages?.[packageName],
    );
}

interface TypeScriptConfig {
    extends?: string | string[];
    compilerOptions?: CompilerOptions;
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

// Covers "#db": "./src/db.js" and "#db": { "default": "./dist/db.js" }.
function findTargets(target: unknown): string[] {
    if (typeof target === 'string') return [target];
    return target && typeof target === 'object' ? Object.values(target).flatMap(findTargets) : [];
}

// A target in the build output has its source in src/ or in the root.
function sourceCandidates(target: string): string[] {
    const file = path.posix.normalize(target);
    const [, rest] = /^(?:dist|build|out|lib)\/?(.*)$/.exec(file) ?? [];
    return rest === undefined ? [file] : [path.posix.join('src', rest), rest || '.', file];
}
