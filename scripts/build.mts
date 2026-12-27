/**
 * Build the Sideby Note browser bundle from `src/client/index.ts`.
 *
 * Emits `client/client.js` wrapped in DSH's `window.__ModuleLoader__.load(...)`
 * classic-script envelope while keeping React and `@deepseek-ai/*` external.
 *
 * Every page parses the whole of every plugin's Client script, so it is minified.
 * DSH serves the map beside it only when DevTools asks for one.
 */
import type { Plugin } from 'esbuild'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { build } = require('esbuild') as typeof import('esbuild')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CHECK = process.argv.includes('--check')
const pkg = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8')) as { name: string }

const CLIENT_EXTERNAL = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/*',
]

const inlineCss: Plugin = {
  name: 'dsh-css-inline',
  setup(context) {
    context.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
      path: relative(ROOT, resolve(args.resolveDir, args.path.slice(0, -'?inline'.length))),
      namespace: 'dsh-css-inline',
    }))
    context.onLoad({ filter: /.*/, namespace: 'dsh-css-inline' }, async (args) => ({
      contents: await readFile(resolve(ROOT, args.path), 'utf8'),
      loader: 'text',
    }))
  },
}

const { outputFiles } = await build({
  entryPoints: [resolve(ROOT, 'src/client/index.ts')],
  outfile: resolve(ROOT, 'client/client.js'),
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  legalComments: 'none',
  logLevel: 'warning',
  external: CLIENT_EXTERNAL,
  plugins: [inlineCss],
  // esbuild writes the module-loader envelope itself, so the source map counts its lines.
  banner: {
    js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {
var module = { exports: {} }; var exports = module.exports;`,
  },
  footer: { js: 'return module.exports; } });' },
  minify: true,
  charset: 'utf8',
  sourcemap: 'linked',
})

let stale = false
for (const { path, text } of outputFiles) {
  const file = relative(ROOT, path)
  if (CHECK) {
    const current = existsSync(path) ? await readFile(path, 'utf8') : ''
    if (current !== text) {
      console.error(`${file} is stale; run \`node scripts/build.mjs\`.`)
      stale = true
    } else {
      console.log(`${file} is up to date.`)
    }
  } else {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    console.log(`wrote ${file} (${(Buffer.byteLength(text) / 1024).toFixed(1)} KiB)`)
  }
}
if (stale) process.exitCode = 1
