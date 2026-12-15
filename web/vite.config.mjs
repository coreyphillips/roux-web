import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

// Static hosts like Pages cannot set per-app HTTP headers. Apply this policy
// before loading resources. The Node server supplies its own stricter policy.
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'",
  "font-src 'self'", "img-src 'self'", "object-src 'none'", "form-action 'none'",
  "base-uri 'none'", "connect-src 'self' https: wss: http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*"
].join('; ');

export default defineConfig(({ mode }) => ({
  plugins: [wasm(), {
    name: 'static-policy',
    transformIndexHtml(html) {
      if (mode !== 'pages' && mode !== 'browser') return html;
      return html.replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <meta name="referrer" content="no-referrer" />`);
    }
  }],
  build: {
    target: 'esnext',
    license: { fileName: 'licenses.md' },
    // The Node client never imports the wallet SDK. Avoid emitting unused WASM.
    rolldownOptions: { external: mode === 'pages' || mode === 'browser' ? [] : ['roux/browser'] }
  },
  optimizeDeps: { exclude: ['@daviroo/iroh-web'] }
}));
