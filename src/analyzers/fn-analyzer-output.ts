import { runsBuildOutput } from '../detectors/fn-detector-commands.js';
import type { PackageJson } from '../types/fn-type-project.js';
import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';
import { readCompilerOptions, type CompilerOptions } from '../utils/fn-util-tsconfig.js';

const COMPILED_SOURCE = /\.(ts|tsx|mts)$/;
const RELATIVE = /^\.\.?(\/|$)/;
const HAS_EXTENSION = /\.(m?js|cjs|json|node)$/;
const GENERATED = /(^|\/)generated\//;
// tsc-alias adds the extensions with -f, --resolve-full-paths or "resolveFullPaths": true.
const ADDS_EXTENSIONS = /tsc-alias\b[^&|;]*\s(-f|--resolve-full-paths)\b/;
const ADDS_EXTENSIONS_OPTION = /"resolveFullPaths"\s*:\s*true/;
// These targets make tsc write CommonJS when "module" is not set.
const COMMONJS_TARGETS = ['es3', 'es5'];

const FIX = [
    'Keep ES modules and make them valid for Node:',
    'add "type": "module" to package.json,',
    'set "module" and "moduleResolution" to "NodeNext" in tsconfig.json,',
    'and add .js to each relative import: ./app becomes ./app.js, ./lib becomes ./lib/index.js.',
    'This also covers a generated client, such as ../generated/prisma/client.js.',
    'For a Prisma client, also set importFileExtension = "js" in its generator block in',
    'schema.prisma, because the build writes the client again.',
    'If .js files of the app use require or module.exports, set "module" to "CommonJS"',
    'instead, and leave "type" out.',
].join(' ');

/** Rule 8: the code that tsc writes runs with node. Node needs the file name in ES modules. */
export function checkOutput({ project, commands }: ProjectFacts): CheckResult {
    const build = project.pkg.scripts?.build ?? '';
    const compilesWithTsc = /\btsc\b(?!.*--noEmit)/.test(build);
    if (!compilesWithTsc || !runsBuildOutput(commands.start ?? '')) return NOT_APPLICABLE;
    const tsconfig = project.configs.get('tsconfig.json') ?? '';
    if (ADDS_EXTENSIONS.test(build) || ADDS_EXTENSIONS_OPTION.test(tsconfig)) {
        return checkResult([], 'Build output runs in Node (tsc-alias adds the extensions)');
    }

    const options = readCompilerOptions(project.configs);
    const format = outputFormat(options, project.pkg);
    if (format === null) return NOT_APPLICABLE;
    if (format === 'commonjs') return checkResult([], 'Build output runs in Node (CommonJS)');

    const missing = project.sources
        .filter((source) => COMPILED_SOURCE.test(source.path))
        .flatMap((source) =>
            source.imports
                .filter(({ module }) => RELATIVE.test(module) && !HAS_EXTENSION.test(module))
                .map(({ module }) => ({ file: source.path, module })),
        );
    // The code of the app first, because a generated client is written again at build.
    const [first] = [...missing].sort(
        (a, b) => Number(GENERATED.test(a.file)) - Number(GENERATED.test(b.file)),
    );
    if (!first) return checkResult([], 'Build output runs in Node (ES modules)');

    const count = missing.length === 1 ? '1 import' : `${missing.length} imports`;
    return checkResult(
        [
            {
                id: 'esm-import-without-extension',
                rule: 8,
                severity: 'critical',
                title: 'The built code cannot run in Node',
                file: first.file,
                files: [...new Set(missing.map(({ file }) => file))],
                current: `tsc writes ES modules, but ${count} have no file extension, such as "${first.module}"`,
                required: 'Relative imports that node can load after the build',
                fix: FIX,
            },
        ],
        '',
    );
}

// Null when the scan cannot tell, such as when tsconfig.json extends a package.
function outputFormat(options: CompilerOptions, pkg: PackageJson): 'esm' | 'commonjs' | null {
    const module = options.module?.toLowerCase();
    if (!module) {
        if (options.extendsPackage) return null;
        const target = options.target?.toLowerCase();
        return !target || COMMONJS_TARGETS.includes(target) ? 'commonjs' : 'esm';
    }
    // node16 and nodenext follow the "type" field of package.json.
    if (module.startsWith('node')) return pkg.type === 'module' ? 'esm' : 'commonjs';
    if (module === 'commonjs') return 'commonjs';
    return module.startsWith('es') || module === 'preserve' ? 'esm' : null;
}
