import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import Icons from 'unplugin-icons/vite'
import IconsResolver from 'unplugin-icons/resolver'
import Components from 'unplugin-vue-components/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // 图标自动导入：模板里直接写 <i-codicon-close /> / <i-lucide-zap />（@iconify-json 本地集合，免网络）
    // dirs 置空：仅接管图标解析，自身组件保持显式导入，避免 ContextMenu 等同名歧义
    Components({
      dirs: [],
      resolvers: [IconsResolver({ prefix: 'i', enabledCollections: ['codicon', 'lucide'] })],
      dts: 'src/components.d.ts',
    }),
    Icons(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // monaco-editor 自带纯 ESM；排除预打包，避免主入口与 editor.main
  // 拆成两个模块实例（editor 功能贡献注册表分裂，Ctrl+Click 转到定义失效）
  optimizeDeps: {
    exclude: ['monaco-editor'],
  },
  build: {
    chunkSizeWarningLimit: 6000,
  },
  server: {
    port: 3121
  }
})
