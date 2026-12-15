import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'project-and-worker-licenses',
      generateBundle() {
        const notice = [
          readFileSync('LICENSE', 'utf8'),
          ...['zod', 'immer'].map(
            (pkg) => pkg + '\n\n' + readFileSync('node_modules/' + pkg + '/LICENSE', 'utf8'),
          ),
        ].join('\n\n');
        this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: notice });
      },
    },
  ],
  build: { license: { fileName: 'browser-licenses.txt' } },
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '.dev.vars*',
        '**/.wrangler/**',
        '**/.local/**',
        '**/.secrets/**',
        '**/secrets/**',
        'main links.txt',
        '*.passphrase',
        'passphrases.txt',
        'credentials.json',
      ],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', ws: true },
      '/licenses.txt': 'http://127.0.0.1:8787',
      '/browser-licenses.txt': 'http://127.0.0.1:8787',
    },
  },
});
