import js from '@eslint/js';
import globals from 'globals';

// The pages use classic scripts, so what one file defines is a global in the ones loaded after it.
const names = (list) => Object.fromEntries(list.split(' ').map((n) => [n, 'readonly']));
const common = names('$ el json justCreated');
const page = { ...common, ...names('DnAuth') };
const doc = names('api askPassword cfg closeMenu dirty doc editor id nameEl save setBanner show toast unlockEdit');
const browser = (file, extra = {}) => ({
  files: [`public/assets/${file}.js`],
  languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...extra } },
});

export default [
  { ignores: ['public/assets/*.bundle.js', 'data/'] },
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^_' }],
      eqeqeq: 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
    },
  },
  { files: ['server.js', 'lib/**', 'test/**', 'eslint.config.js'], languageOptions: { globals: globals.node } },
  { files: ['src/**'], languageOptions: { globals: globals.browser } },
  browser('common'),
  { files: ['public/assets/common.js'], rules: { 'no-unused-vars': ['error', { vars: 'local' }] } },
  browser('theme'),
  browser('auth', common),
  browser('home', page),
  browser('trash', page),
  browser('markdown', common),
  browser('sync'),
  {
    files: ['public/assets/markdown.js', 'public/assets/sync.js'],
    rules: { 'no-unused-vars': ['error', { vars: 'local' }] },
  },
  browser('doc', { ...page, ...names('DnDEditor addImages colorCode createMarkdown createSync headingId') }),
  browser('history', { ...page, ...doc, DnDEditor: 'readonly' }),
  browser('images', { ...page, ...doc, DnDEditor: 'readonly' }),
];
