import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [{
    name: 'offline-cache',
    apply: 'build',
    closeBundle() {
      const dist = resolve('dist')
      const files = readdirSync(dist, { recursive: true, withFileTypes: true })
        .filter(file => file.isFile() && file.name !== 'sw.js')
        .map(file => resolve(file.parentPath, file.name).slice(dist.length + 1))
        .sort()
      const worker = readFileSync('scripts/service-worker.js', 'utf8')
      const hash = createHash('sha256').update(worker)
      for (const file of files) hash.update(file).update(readFileSync(resolve(dist, file)))
      const cacheName = `progressao-carga-${hash.digest('hex').slice(0, 16)}`
      writeFileSync(resolve(dist, 'sw.js'), `const CACHE = ${JSON.stringify(cacheName)}\nconst FILES = ${JSON.stringify(files)}\n${worker}`)
    },
  }],
})
