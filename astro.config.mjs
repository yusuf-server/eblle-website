// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

import react from '@astrojs/react';

// https://astro.build/config
export default defineConfig({
  output: 'server',

  adapter: cloudflare({
    mode: 'directory',
    imageService: 'compile',
    platformProxy: {
    enabled: true,
    configPath: 'wrangler.toml',
    persist: true, // 纯本地模拟 KV/存储，不连接远程账号
  },
  remoteBindings: false, // 强制使用本地模拟 KV/AI，不连 Cloudflare 远程节点
  }),

  vite: {
    server: {
      allowedHosts: ['.trycloudflare.com'],
    },
    ssr: {
      external: [
        'node:util', 'node:stream', 'node:path', 'node:http', 'node:https', 
        'node:url', 'node:fs', 'node:crypto', 'node:net', 'node:tls', 
        'node:assert', 'node:tty', 'node:events', 'node:http2', 'node:zlib'
      ]
    }
  },

  integrations: [react()]
});