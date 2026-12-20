import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 构建版本号：每次构建都会变化。
 * 用途有两个：
 * 1. 作为 Service Worker 注册地址的查询参数（/sw.js?v=xxx），让浏览器认为脚本确实变了，从而触发更新检查；
 * 2. SW 内部用它生成带版本的缓存名，activate 时清理旧缓存，新版本发布后不再返回上一次的入口 HTML。
 */
const BUILD_ID = Date.now().toString(36);

export default defineConfig({
  plugins: [react()],
  define: {
    // 字符串常量必须用 JSON.stringify 包裹，否则会被当成变量名注入
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  build: {
    rollupOptions: {
      output: {
        // 框架与图标库各自成块：业务代码改动时这两块 hash 不变，可长期命中缓存
        manualChunks: {
          react: ['react', 'react-dom'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});
