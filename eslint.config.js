import reactHooks from 'eslint-plugin-react-hooks';
import typescript from 'typescript-eslint';

export default [
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { parser: typescript.parser },
    plugins: {
      '@typescript-eslint': typescript.plugin,
      'react-hooks': reactHooks
    },
    rules: {
      'no-debugger': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      '@typescript-eslint/no-duplicate-enum-values': 'error',
      'react-hooks/rules-of-hooks': 'error'
    }
  }
];
