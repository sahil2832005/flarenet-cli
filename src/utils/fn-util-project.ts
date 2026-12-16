import type { Project, SourceFile } from '../types/fn-type-project.js';
import { importsModule } from './fn-util-ast.js';

/** Libraries that load files from a folder. */
export const AUTOLOADERS = [
    '@fastify/autoload',
    'fastify-autoload',
    'require-all',
    'require-directory',
    'require-dir',
    'awilix',
    'express-file-routing',
    'routing-controllers',
];

/** Returns true when a package is in dependencies or devDependencies. */
export function hasDependency(project: Project, name: string): boolean {
    const { dependencies, devDependencies } = project.pkg;
    return Boolean(dependencies?.[name] ?? devDependencies?.[name]);
}

/** Returns the first production file that imports a module. */
export function findImporter(project: Project, module: string): SourceFile | undefined {
    return project.sources.find((source) => importsModule(source, module));
}

/** Returns true when a folder, at any depth, contains files that match a pattern. */
export function hasFile(project: Project, pattern: RegExp): boolean {
    return project.files.some((file) => pattern.test(file));
}
