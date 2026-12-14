import { lstat, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'

const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}
const assets: Record<string, [mime: string, base64: string]> = {}
const root = '.output/public'
const manifest = await readFile('.openai/hosting.json', 'utf8')
const config = JSON.parse(manifest) as { project_id?: string, static?: unknown }
if (!config.project_id || config.static) throw new Error('Set the Sites project ID without static hosting settings')
if ((await lstat('dist').catch(() => null))?.isSymbolicLink()) await unlink('dist')

for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue
  const source = path.join(file.parentPath, file.name)
  const relative = path.relative(root, source)
  if (['server/', '.openai/'].some(prefix => relative.startsWith(prefix))) continue
  const mime = mimeTypes[path.extname(source)]
  if (!mime) throw new Error('Unsupported asset: ' + source)
  assets['/' + relative] = [mime, (await readFile(source)).toString('base64')]
}
if (!assets['/index.html']) throw new Error('Nuxt generation did not complete')

const result = await build({
  entryPoints: ['worker/sites-entry.ts'],
  target: 'es2022',
  platform: 'browser',
  format: 'esm',
  bundle: true,
  write: false,
  define: { __FIRELINK_SITE_ASSETS__: JSON.stringify(assets) },
})
await mkdir('dist/server', { recursive: true })
await mkdir('dist/.openai', { recursive: true })
const worker = result.outputFiles[0]
if (!worker) throw new Error('Sites Worker build produced no output')
await writeFile('dist/server/index.js', worker.contents)
await writeFile('dist/.openai/hosting.json', JSON.stringify(config))
