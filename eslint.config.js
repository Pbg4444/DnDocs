import js from '@eslint/js';
import globals from 'globals';

const unused = { ignoreRestSiblings: true, argsIgnorePattern: '^_' };

// The pages use classic scripts: what one file defines at the top is a global in the others.
const names = (list) => Object.fromEntries(list.split(' ').map((n) => [n, 'readonly']));
const everyPage = names('$ DnAuth canHover el json justCreated');
const docPage = {
  ...everyPage,
  ...names('DnDEditor addImages api applyAccess askPassword cfg closeMenu colorCode createMarkdown createSync'),
  ...names('createToc dirty doc editor forget headingId id lockBtn nameEl out refreshAccess render renderTimer'),
  ...names('save secBtn setBanner show toast unlockEdit'),
};
const scripts = (files, shared) => ({
  files: files.split(' ').map((file) => `public/assets/${file}.js`),
  languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...shared } },
  rules: {
    'no-redeclare': ['error', { builtinGlobals: false }],
    'no-unused-vars': ['error', { ...unused, vars: 'local' }],
  },
});

export default [
  { ignores: ['public/assets/*.bundle.js', 'data/'] },
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', unused],
      eqeqeq: 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
    },
  },
  { files: ['server.js', 'lib/**', 'test/**', 'eslint.config.js'], languageOptions: { globals: globals.node } },
  { files: ['src/**'], languageOptions: { globals: globals.browser } },
  scripts('theme common auth home trash', everyPage),
  scripts('markdown sync toc doc menu security history images', docPage),
  { files: ['public/assets/doc.js'], rules: { 'no-global-assign': 'off' } }, // the only one to change the page's state
];
