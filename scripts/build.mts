/**
 * Build the Sideby Note browser bundle in the classic-script envelopes that DSH loads, while
 * keeping React and `@deepseek-ai/*` external:
 *
 * | Source | Output |
 * | --- | --- |
 * | `src/client/index.ts` | `client/client.js`, which every page loads |
 * | `src/client/panel-chunk.ts` | `client/client.panel.js`, which a page loads with the panel |
 *
 * Every page parses the whole of every plugin's Client script, so it is minified.
 * DSH serves the maps beside them only when DevTools asks for one.
 */
import type { Plugin } from 'esbuild'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildClient } from './client-panel.mjs'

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

const outputFiles = await buildClient(build, {
  id: pkg.name,
  entry: resolve(ROOT, 'src/client/index.ts'),
  panel: resolve(ROOT, 'src/client/panel-chunk.ts'),
  outfile: resolve(ROOT, 'client/client.js'),
}, {
  target: 'es2022',
  legalComments: 'none',
  external: CLIENT_EXTERNAL,
  plugins: [inlineCss],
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
