import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const source = JSON.parse(readFileSync(join(root, 'plugins/dsh/package.json'), 'utf8'))
const { name, version } = source
assert.equal(name, 'dsh-mistcedar')
assert.match(version, /^\d+\.\d+\.\d+$/)
const file = `${name}-${version}.tgz`
const archive = join(dist, file)
const tag = `dsh-v${version}`
const repo = 'DamonYanglong/mistcedar'
const url = `https://github.com/${repo}`

// Check the archive itself. Do not extract its contents into the working tree.
const expected = [
  'index.js', 'client.js', 'package.json', 'cordis.patch.yml', 'locale/en.json',
  'locale/zh.json', 'icon.svg', 'README.md', 'LICENSE', 'NOTICE.txt'
]
const list = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split(/\r?\n/)
assert.deepEqual(list.sort(), expected.map(path => 'package/' + path).sort())
const files = new Map()
for (const path of expected) {
  const packed = execFileSync('tar', ['-xOzf', archive, 'package/' + path], { maxBuffer: 8 * 1024 * 1024 })
  assert.ok(packed.length && packed.equals(readFileSync(join(dist, name, path))), path)
  files.set(path, packed.toString('utf8'))
}
const manifest = JSON.parse(files.get('package.json'))
assert.ok(!files.get('NOTICE.txt').includes('gray-matter@'), 'Only use the YAML data parser')
for (const script of ['index.js', 'client.js']) {
  assert.doesNotMatch(files.get(script), /\beval\s*\(|\bnew\s+Function\s*\(/, 'Unexpected dynamic code in ' + script)
}
assert.deepEqual(manifest, source)
assert.ok(!manifest.private && manifest.publishConfig.access === 'public')
assert.ok(!manifest.dependencies?.mistcedar, 'The DSH plugin bundles the shared core')
assert.equal(manifest.main, './index.js')
assert.equal(manifest.exports['./client'], './client.js')
assert.equal(manifest.exports['./icon'], './icon.svg')
assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
const entry = yaml.load(files.get('cordis.patch.yml'))[0].insert[0]
assert.equal(entry.name, name)
assert.equal(entry.id, 'ai-memory-engine', 'Keep the Cordis ID for existing configuration patches')
assert.ok(files.get('client.js').startsWith('window.__ModuleLoader__.load({ id: ' + JSON.stringify(name) + ','),
  'The client loader ID must match the DSH package name')
assert.equal(manifest.homepage, url + '/tree/main/plugins/dsh')
assert.equal(manifest.engines.dsh, manifest.peerDependencies['@deepseek-ai/dsh-llm'])
for (const lang of ['en', 'zh']) {
  const { meta } = JSON.parse(files.get(`locale/${lang}.json`))
  assert.ok(meta.title.includes('MistCedar') && meta.description.trim())
}
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replaceAll('\r\n', '\n')
const [, latest] = changelog.split(/^## /m)
assert.ok(latest?.startsWith(version + '\n') && latest.includes(file) && latest.includes(manifest.engines.dsh),
  'Check version, filename and DSH compatibility in CHANGELOG.md')

const hash = createHash('sha256').update(readFileSync(archive)).digest('hex')
const emit = (path, content) => writeFileSync(join(dist, path), content)
emit(file + '.sha256', `${hash}  ${file}\n`)
const guide = readFileSync(join(root, 'scripts', 'dsh-start.html'), 'utf8')
  .replace('{{ICON}}', files.get('icon.svg')).replaceAll('{{VERSION}}', version)
  .replaceAll('{{HOST}}', manifest.engines.dsh).replaceAll('{{FILE}}', file)
  .replaceAll('{{HASH}}', hash).replace('{{BYTES}}', String(readFileSync(archive).length))
assert.ok(!guide.includes('{{'), 'Missing offline installer metadata')
emit('Start-MistCedar.html', guide)
emit(tag + '.md', latest.slice(version.length).trim() + `\n\nSHA-256\n\n    ${hash}\n`)
emit(repo.replace('/', '__') + '--plugins-dsh.yml', yaml.dump({
  url: manifest.homepage,
  name: repo + '#dsh',
  category: 'memory',
  icon: `https://raw.githubusercontent.com/${repo}/main/plugins/dsh/icon.png`,
  description: {
    en: 'MistCedar recalls preferences across chats. Browse local Markdown, share a library with MCP, or sync through a private Git repository.',
    zh: '雾杉在对话中记住偏好，跨会话召回。在设置中查看原文、选择本地记忆库或从私有 Git 仓库恢复，可与 MCP 共用。'
  },
  tarball: `${url}/releases/download/${tag}/${file}`
}, { lineWidth: -1 }))
console.log(`Verified ${file} (${list.length} files)\nSHA-256 ${hash}\nLocal release notes and catalog entry are in dist/`)
