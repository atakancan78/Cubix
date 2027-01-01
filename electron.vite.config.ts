import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: { build: { rollupOptions: { input: { index: 'src/main/index.ts', tts: 'src/main/tts-worker.ts' }, external: ['sherpa-onnx-node'] } } },
  preload: { build: { rollupOptions: { input: 'src/preload/index.ts', output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: { root: 'src/renderer', plugins: [react()], resolve: { alias: { three: fileURLToPath(new URL('./src/renderer/vendor/three/three.module.js', import.meta.url)) } }, build: { rollupOptions: { input: 'src/renderer/index.html' } } }
})
