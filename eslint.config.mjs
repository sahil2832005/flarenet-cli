import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['dist/', 'node_modules/'] },
    js.configs.recommended,
    {
        files: ['**/*.mjs'],
        languageOptions: { globals: { console: 'readonly', process: 'readonly' } },
    },
    ...tseslint.configs.recommended,
    {
        rules: {
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
            ],
            eqeqeq: ['error', 'always'],
            'no-restricted-syntax': [
                'error',
                {
                    selector: 'Literal[value=/[^\\x00-\\x7F]/]',
                    message: 'Use plain ASCII text, without icons or emoji.',
                },
                {
                    selector: 'TemplateElement[value.raw=/[^\\x00-\\x7F]/]',
                    message: 'Use plain ASCII text, without icons or emoji.',
                },
            ],
        },
    },
);
