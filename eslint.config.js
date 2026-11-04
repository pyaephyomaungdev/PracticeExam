// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'plans/**',
      'reports/**',
      'public/**',
      '.wrangler/**',
      '.zcode/**',
      '.agents/**'
    ]
  },
  // Base JS + TypeScript rules (non-type-checked: fast, catches the real bugs without
  // needing per-file project wiring across src / worker / functions).
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh
    },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.serviceworker
      }
    },
    rules: {
      // Hooks correctness matters after the memoization/clock work — this is the one
      // React plugin we keep.
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'off',
      // Formatting is Prettier's job; eslint-plugin-prettier is deliberately NOT used.
      // TS handles most stylistic safety net rules:
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      // The codebase legitimately uses `any` in AI/JSON boundary parsing; unit tests seed
      // partial fixtures as `any`. Caught errors are common advisory catches.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-constant-condition': ['error', { checkLoops: false }]
    }
  },
  {
    // Worker code runs in the Cloudflare Workers runtime, not a browser/DOM.
    files: ['worker/**/*.ts', 'functions/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.worker
      }
    }
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    languageOptions: {
      globals: {
        ...globals.node
      }
    }
  }
);
