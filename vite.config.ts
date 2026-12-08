import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Emits a 100% self-contained, file://-compatible standalone index.html
 * (inlined CSS + classic IIFE JS bundle, no type="module" CORS issues)
 * directly to the project root so double-clicking index.html works immediately.
 */
function standaloneFileHtmlPlugin(): Plugin {
  return {
    name: 'standalone-file-html',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      let jsCode = '';
      let cssCode = '';

      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type === 'chunk' && chunk.isEntry) {
          jsCode += chunk.code;
        } else if (chunk.type === 'asset' && fileName.endsWith('.css')) {
          cssCode += typeof chunk.source === 'string' ? chunk.source : '';
        }
      }

      // Escape closing </script> sequences safely inside inline script tags
      const safeJs = jsCode.replace(/<\/script>/gi, '<\\/script>');

      const standaloneHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Theo Jansen's Strandbeest — 3D Kinematic Simulator</title>
    <style>${cssCode}</style>
  </head>
  <body>
    <div id="root"></div>
    <script>${safeJs}</script>
  </body>
</html>
`;

      // Write to project root index.html for direct double-click execution
      fs.writeFileSync(path.resolve(__dirname, 'index.html'), standaloneHtml, 'utf-8');

      // Also emit as dist/index.html
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source: standaloneHtml,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), standaloneFileHtmlPlugin()],
  base: './',
  server: {
    port: 5173,
    open: '/dev.html',
  },
  build: {
    outDir: 'dist',
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    rollupOptions: {
      input: path.resolve(__dirname, 'dev.html'),
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/app.js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
