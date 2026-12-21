import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const view = process.env.VIEW ?? 'suppliers';

// One self-contained HTML file per view: MCP hosts load views as a single resource.
// Components are the console's shadcn/ui set (Radix + Tailwind v4, ADR-0030).
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: { input: `${view}.html` },
  },
});
