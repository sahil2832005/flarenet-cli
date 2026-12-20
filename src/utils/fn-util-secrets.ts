// Formats that only real credentials have.
const SECRET_FORMATS = [
    { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'GitHub token', re: /\b(gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_\w{60,})\b/ },
    { name: 'GitLab token', re: /\bglpat-[\w-]{20,}/ },
    { name: 'npm token', re: /\bnpm_[a-zA-Z0-9]{36}\b/ },
    { name: 'Slack token', re: /\bxox[abeoprs]-[a-zA-Z0-9-]{20,}/ },
    { name: 'Slack webhook', re: /\bhooks\.slack\.com\/services\/T\w{6,}\/B\w{6,}\/\w{20,}/ },
    { name: 'SendGrid key', re: /\bSG\.[\w-]{20,}\.[\w-]{40,}/ },
    { name: 'Stripe key', re: /\b([sr]k_(live|test)|whsec)_[a-zA-Z0-9]{24,}\b/ },
    { name: 'Anthropic API key', re: /\bsk-ant-[a-zA-Z0-9-]{20,}\b/ },
    { name: 'OpenAI API key', re: /\bsk-(proj-)?[a-zA-Z0-9]{32,}\b/ },
    { name: 'private key', re: /-----BEGIN ([A-Z]{2,9} )?PRIVATE KEY( BLOCK)?-----/ },
];

const SECRET_NAME =
    /(secret|password|passwd|private_?key|encryption_?key|api_?key|access_?key|auth_?token)$/i;
// Wider than for code, because a hidden settings file costs little.
const SETTINGS_NAME =
    /(secret|passw(or)?ds?|passphrase|credentials?|[a-z]{3}[-_.]?key|token)$|(^|[^a-z])(pass|pwd)$/i;
const CAMEL_PASS = /[a-z](Pass|Pwd)$/;
// A slash is part of a long random value, but also of a path.
const BASE64 = /^(?=.*[A-Z])[a-zA-Z0-9+/]{32,}={0,2}$/;
// Validation rules such as "min:8".
const VALIDATION_RULE = /^[a-z]+:\d/;
const PLACEHOLDER = /^(your|xxx|placeholder|example|change|todo|replace|insert|test|<|\{|\$)/i;
const URL_WITH_PASSWORD = /^[\w+]+:\/\/[^/\s:@]+:([^/\s@]+)@([^/\s:?]+)/;
// A host without a dot is a local or Docker Compose name.
const LOCAL_HOST = /^([\w-]+|127\.0\.0\.1|0\.0\.0\.0)$/;

// A name and its value in JSON, YAML, INI and XML. YAML can have the value on the next line.
const NAMED_VALUES = [
    /(?<![\w.-])([\w.-]{3,100})["']?[ \t]{0,9}[:=>][ \t]{0,9}(?:[>|][+-]?[ \t]{0,9}\r?\n[ \t]{1,40}|\[\s{0,40})?["']?([^"'\s,;#}<\]]{6,400})/g,
    /\b(?:key|name)["']?[ \t]{0,9}[:=][ \t]{0,9}["']?([\w.-]{3,100})["']?,?\s{1,40}["']?value["']?[ \t]{0,9}[:=][ \t]{0,9}["']?([^"'\s,#}<]{6,400})/gi,
];
const KUBERNETES_SECRET = /^kind:[ \t]{0,9}["']?(Sealed)?Secret\b/m;
const URLS = /\b\w{2,20}(?:\+\w{1,20})?:\/\/[^/\s:@"']{1,200}:[^/\s@"']{1,200}@[^/\s:?"']{1,200}/g;

/** Returns the kind of secret that a text has the format of, such as "AWS access key". */
export function findSecretFormat(text: string): string | null {
    return SECRET_FORMATS.find(({ re }) => re.test(text))?.name ?? null;
}

/** Returns true for a URL with the password of a real server. */
export function hasUrlPassword(url: string): boolean {
    const [, password, host] = URL_WITH_PASSWORD.exec(url) ?? [];
    return Boolean(password) && !LOCAL_HOST.test(host) && !PLACEHOLDER.test(password);
}

/** Returns true for the name of a secret value, such as JWT_SECRET. */
export function isSecretName(name: string): boolean {
    return SECRET_NAME.test(name);
}

/** Words, paths and header names are not secrets. A digit is the best sign of a real one. */
export function looksRandom(value: string): boolean {
    return (
        value.length >= 6 &&
        /\d/.test(value) &&
        !/\s/.test(value) &&
        (!value.includes('/') || BASE64.test(value)) &&
        !VALIDATION_RULE.test(value) &&
        !PLACEHOLDER.test(value)
    );
}

/** Returns true when a settings file contains a real secret. */
export function containsSecret(text: string): boolean {
    // Windows PowerShell saves as UTF-16, which adds a null character to every letter.
    const content = text.replaceAll('\0', '');
    if (findSecretFormat(content)) return true;
    if ([...content.matchAll(URLS)].some(([url]) => hasUrlPassword(url))) return true;
    if (KUBERNETES_SECRET.test(content)) return true;
    return NAMED_VALUES.some((re) =>
        [...content.matchAll(re)].some(([, name, value]) => isSettingsSecret(name, value)),
    );
}

function isSettingsSecret(name: string, value: string): boolean {
    if (!SETTINGS_NAME.test(name) && !CAMEL_PASS.test(name)) return false;
    const isLongText = /^\w[\w-]{15,}$/.test(value) && !PLACEHOLDER.test(value);
    return isLongText || looksRandom(value);
}
