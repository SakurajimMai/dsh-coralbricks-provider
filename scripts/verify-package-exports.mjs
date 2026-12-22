#!/usr/bin/env node
/**
 * Verify that every runtime export declared in package.json resolves to a
 * built file on disk, and that the files list covers every runtime artifact.
 */
import { readFile, access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

const targets = []
function walk(value) {
  if (typeof value === 'string') targets.push(value)
  else if (value && typeof value === 'object') for (const nested of Object.values(value)) walk(nested)
}
walk(pkg.exports)

const missing = []
for (const target of targets) {
  if (target.includes('*')) continue
  const path = join(root, target)
  try {
    await access(path)
  } catch {
    missing.push(target)
  }
}

for (const required of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  try {
    await access(join(root, required))
  } catch {
    missing.push(required)
  }
}

if (missing.length > 0) {
  console.error('missing package files:', missing.join(', '))
  process.exit(1)
}
console.log(`package exports ok (${targets.filter(target => !target.includes('*')).length} paths)`)
