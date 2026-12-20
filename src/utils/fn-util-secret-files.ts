import { glob } from 'glob';
import path from 'node:path';
import { readInProject } from './fn-util-safe-file.js';
import { containsSecret } from './fn-util-secrets.js';

const STAGES = 'local|dev|development|test|testing|staging|stage|prod|production';

// By name: .env files, key files, and the login files of common tools.
const SECRET_FILE = new RegExp(
    '(^|/)(\\.env(?!\\.(example|sample|template)$)[^/]*|' +
        `env(\\.(${STAGES}))?|[^/]+\\.env(\\.(${STAGES}))?|` +
        '\\.(npmrc|yarnrc\\.yml|pgpass|pypirc|htpasswd|git-credentials|dev\\.vars|my\\.cnf|' +
        'dockercfg|s3cfg|boto|vault-token|terraformrc|secrets)|[._]netrc|' +
        'id_(rsa|dsa|ecdsa|ed25519)|credentials|kubeconfig|local\\.settings\\.json|' +
        '\\.docker/config\\.json|\\.kube/config|\\.aws/config|' +
        '[^/]*(service[-_]?account|adminsdk|credentials|client_secret)[^/]*\\.json|' +
        '[^/]*credentials\\.(ya?ml|toml|ini|csv|txt)(\\.enc)?|[^/]+[-_.]key\\.json|' +
        '([^/]+[-_.])?secrets?\\.(json|ya?ml|toml|ini|txt)|' +
        '[^/]+\\.(pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|ovpn|tfvars(\\.json)?|tfstate))$',
    'i',
);
const TEMPLATE = /(^|[._-])(example|sample|template)[._-][^/]*$/i;
// A copy such as id_rsa.bak holds the same secret.
const COPY_ENDING = /(\.(bak|backup|old|orig|save|copy|swp)|~)$/i;

const SETTINGS_FILE =
    /(^|\/)([^/]+\.(json|ya?ml|toml|ini|cfg|conf|cnf|config|properties|xml|csv|txt)|\.?[^./]+)$/i;
// Claude Code needs these for its fixes, or they hold only names and hashes.
const NEEDED_FILE =
    /(^|\/)(package\.json|[jt]sconfig[^/]*\.json|nest-cli\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|flarenet\.json)$/;
const TEMPLATE_FILE = /(^|[._-])(example|sample|template|dist)([._-][^/]*)?$/i;

// Denied also when the project has no such file yet. The git settings can hold a token.
const ALWAYS_DENIED = ['.env', '.npmrc', '*.pem', '*.key', '*.p12', '*.pfx', '.git/**'];
// Windows starts no program with a command line above 32,767 characters.
const MAX_RULE_CHARS = 24_000;
// The word Read, the brackets, the quotes and a space around each pattern.
const CHARS_AROUND = 9;

/** Returns true for a file that holds secrets by its name, such as .env but not .env.example. */
export function isSecretFile(file: string): boolean {
    const name = file.replace(COPY_ENDING, '');
    if (!SECRET_FILE.test(name)) return false;
    const base = path.posix.basename(name);
    return base.startsWith('.env') || !TEMPLATE.test(base);
}

/** Returns true for a settings file with a password, key or token in it. */
export function isSettingsWithSecret(file: string, content: string): boolean {
    return isCheckedFile(file) && containsSecret(content);
}

function isCheckedFile(file: string): boolean {
    return (
        SETTINGS_FILE.test(file) &&
        !NEEDED_FILE.test(file) &&
        !TEMPLATE_FILE.test(path.posix.basename(file))
    );
}

/** Lists a pattern for every file that Claude Code must not read. */
export async function listSecretPatterns(projectPath: string): Promise<string[]> {
    const ignore = ['**/node_modules/**', '**/.git/**'];
    const options = { cwd: projectPath, dot: true, nodir: true, posix: true, ignore };
    const patterns = new Set(ALWAYS_DENIED.map((name) => `**/${name}`));
    for (const file of await glob('**/*', options)) {
        const pattern = await patternOf(projectPath, file);
        if (pattern) patterns.add(pattern);
    }
    const list = [...patterns];
    if (list.join('').length + list.length * CHARS_AROUND > MAX_RULE_CHARS) {
        throw new Error(`The project has too many files with secrets (${list.length}).`);
    }
    return list;
}

async function patternOf(projectPath: string, file: string): Promise<string | null> {
    const base = path.posix.basename(file);
    if (isSecretFile(base)) return `**/${escape(base)}`;
    if (isSecretFile(file)) return `/${escape(file)}`;
    if (!isCheckedFile(file)) return null;
    const content = await readInProject(projectPath, file);
    // A file that is too large to check stays hidden.
    return content === null || containsSecret(content) ? `/${escape(file)}` : null;
}

// Other characters can have a meaning in a rule, such as the brackets in ".env (copy)".
function escape(file: string): string {
    return file.replace(/[^\w./-]/g, '?');
}
