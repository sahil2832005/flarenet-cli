import type { Project, SourceFile } from '../types/fn-type-project.js';
import { importsModule, nameOf } from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';

const FIREBASE_DATABASES = [
    'firebase-admin/firestore',
    'firebase-admin/database',
    'firebase/firestore',
    'firebase/database',
    '@google-cloud/firestore',
];
const FIREBASE_CALL = /\.firestore$|(^|\.)(admin|firebase\w*|app)\.database$/i;

// Calls with the same name that do not read a table, such as Array.from() and moment().from().
const OTHER_FROM = /(^|\.)([A-Z]\w*|storage|moment|dayjs)$/;

/**
 * Lists the cloud products that the app uses as its database. Login, storage and push messages
 * of the same product do not count, because the app uses them like any other API.
 */
export function findCloudDatabases({ sources }: Project): string[] {
    const found: string[] = [];
    const imports = (module: string) => sources.some((source) => importsModule(source, module));
    if (imports('@supabase/supabase-js') && sources.some(readsSupabaseTable)) {
        found.push('Supabase');
    }
    const usesFirebase = ['firebase-admin', 'firebase', '@google-cloud/firestore'].some(imports);
    if (usesFirebase && sources.some(usesFirebaseDatabase)) found.push('Firebase');
    return found;
}

// One file can set up Firebase and others can use it, so this looks at every file.
function usesFirebaseDatabase(source: SourceFile): boolean {
    return (
        FIREBASE_DATABASES.some((module) => importsModule(source, module)) ||
        source.nodes.some(
            (node) => node.type === 'CallExpression' && FIREBASE_CALL.test(nameOf(node.callee)),
        )
    );
}

// Covers supabase.from('users') and this.client.rpc('total'), in any file of the app.
function readsSupabaseTable({ nodes }: SourceFile): boolean {
    return nodes.some((node) => {
        if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return false;
        const method = nameOf(node.callee.property);
        if (method !== 'from' && method !== 'rpc') return false;
        return !OTHER_FROM.test(nameOf(node.callee.object)) && !isOtherCall(node.callee.object);
    });
}

// Covers query builders such as db.select().from(users), and dayjs(date).from(other).
function isOtherCall(object: Node): boolean {
    if (object.type !== 'CallExpression') return false;
    return /(^|\.)(select\w*|distinct|delete|moment|dayjs)$/.test(nameOf(object.callee));
}
