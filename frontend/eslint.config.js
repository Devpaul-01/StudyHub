import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules', 'playwright-report'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2023, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Feature code must go through the shared API client, never raw fetch/axios.
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Use the shared client from @/core/api instead of fetch.' }],
      'no-restricted-properties': ['error', { object: 'window', property: 'fetch', message: 'Use the shared client from @/core/api instead of fetch.' }],
    },
  },
  {
    // The API layer is the one place allowed to talk to the network directly.
    files: ['src/core/api/**', 'src/test/**', '**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off' },
  },
)
