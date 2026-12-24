import { defineConfig } from 'vite';
import path from 'path';
import fs from 'fs';

// Páginas do sistema. As que ainda não existem no disco ficam de fora do build
// sozinhas (assim uma página nova entra no build assim que o arquivo é criado,
// sem quebrar o build antes disso). Para criar uma página nova: acrescente aqui
// e a rota amigável no vercel.json.
const PAGINAS = [
    'index.html',
    'pages/login.html',
    'pages/home.html',
    // comercial / jurídico / conta (agente COMERCIAL)
    'pages/vendas.html',
    'pages/cadastro.html',
    'pages/termos.html',
    'pages/privacidade.html',
    'pages/dpa.html',
    'pages/conta.html',
    'pages/superadmin.html',
    // setores (agente SETORES): painel público da fila do pátio / portaria
    'pages/fila.html',
    // rodada 4: celular no chão de fábrica (CAMPO) e situação do sistema (OPERACAO)
    'pages/campo.html',
    'pages/status.html'
];

const input = {};
PAGINAS.forEach((p) => {
    const abs = path.resolve(__dirname, 'frontend', p);
    if (!fs.existsSync(abs)) return;
    // Nomear as chaves com 'pages/' força o Vite a recriar a subpasta dentro de /dist
    input[p.replace(/\.html$/, '')] = abs;
});

export default defineConfig({
  root: 'frontend', // Onde estão seus HTML/JS
  base: '/',        // Garante caminhos absolutos corretos na nuvem
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
        input,
        output: {
            manualChunks(id) {
                if (id.includes('node_modules')) {
                    return 'vendor';
                }
            }
        }
    }
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:2006',
        changeOrigin: true,
        secure: false
      },
      '/socket.io': {
        target: 'http://localhost:2006',
        ws: true,
        changeOrigin: true
      }
    }
  }
});
