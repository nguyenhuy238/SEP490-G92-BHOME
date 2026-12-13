import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      // Git worktrees are independent checkouts and must not be linted as
      // part of the primary workspace (their TSConfig roots are ambiguous).
      '.worktrees/**',
      '.tools/**',
      '.artifacts/**',
      '.tmp/**',
      '.codex/skills/impeccable/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Playwright scripts run in Node and evaluate callbacks inside Chromium.
    files: [
      'scripts/Test-PublicContentWorkflow.mjs',
      'scripts/Test-ContractTemplatesBrowser.mjs',
      'scripts/Test-ContractTemplateRepairBrowser.mjs',
      'scripts/Test-ContractTemplate*.mjs',
      'scripts/Test-Task5RuntimeGuidance.mjs',
      'scripts/Test-InitialPaymentBrowser.mjs',
      'scripts/Test-LeasePaymentBrowser.mjs',
      'scripts/Test-TenantResidenceBrowser.mjs',
    ],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: [
      'scripts/**/*.cjs',
      'tests/**/*.cjs',
      'postman/mocks/**/*.cjs',
      'src/mobile/metro.config.js',
    ],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // This generator serializes these functions into Postman scripts, where `pm` is provided.
    files: ['scripts/postman/Generate-HuyImplementedCollection.cjs'],
    languageOptions: { globals: { pm: 'readonly' } },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: ['packages/client-core/src/auth.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // Expo Metro uses React Native Fast Refresh, not the Vite-only export restriction.
    files: ['src/mobile/**/*.{ts,tsx}'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
);
