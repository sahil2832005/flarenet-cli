import type { Node } from '@babel/types';

export interface PackageJson {
    name?: string;
    main?: string;
    type?: string;
    scripts?: Record<string, string>;
    engines?: Record<string, string>;
    volta?: Record<string, string>;
    prisma?: { schema?: string };
    packageManager?: string;
    workspaces?: unknown;
    imports?: Record<string, unknown>;
    _moduleAliases?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
}

export interface ImportedName {
    local: string;
    /** Name in the module. "default" or "*" for the whole module. */
    imported: string;
}

export interface ModuleImport {
    module: string;
    names: ImportedName[];
}

export interface SourceFile {
    path: string;
    content: string;
    /** Every syntax node of the file, parents first. */
    nodes: Node[];
    parents: Map<Node, Node>;
    imports: ModuleImport[];
}

export type ProcessRole = 'web' | 'worker' | 'release' | 'other';

export interface AppProcess {
    name: string;
    command: string;
    source: 'package.json' | 'Procfile' | 'PM2' | 'Dockerfile';
    role: ProcessRole;
    files: string[];
}

export interface ResolvedImport {
    /** File in the project, or null when there is none. */
    file: string | null;
    /** False for installed packages. */
    isLocal: boolean;
}

export interface UnreadableFile {
    file: string;
    line?: number;
    reason: string;
}

export interface Project {
    path: string;
    pkg: PackageJson;
    /** Every project file, relative to the project, with forward slashes. */
    files: string[];
    configs: Map<string, string>;
    /** Parsed code that runs in production. */
    sources: SourceFile[];
    processes: AppProcess[];
    /** Files that only side processes load, such as a data import script. */
    sideFiles: Set<string>;
    /** Files that the worker loads and the web server does not. */
    workerFiles: Set<string>;
    /** Production files that the parser cannot read, such as code with a syntax error. */
    unreadable: UnreadableFile[];
    resolve: (from: string, module: string) => ResolvedImport;
}
