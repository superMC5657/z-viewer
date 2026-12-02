#!/usr/bin/env node
/**
 * 生成 Tauri updater 版本清单（latest.json / latest-cn.json）。
 *
 * 用法示例:
 *   node scripts/build-latest-json.mjs --name <app> --repo <owner/repo> --tag <vX.Y.Z> \
 *     --assets '[{"target":"windows-x86_64","file":"<setup>.exe","dir":"windows-x86_64"}]' \
 *     [--downloads '[{"platform":"macos","arch":"arm64","kind":"dmg","dir":"dmg","file":"<app>_aarch64.dmg"}]'] \
 *     --dir artifacts [--proxy-prefix ""] [--extended] --output artifacts/latest.json
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

const BOOLEAN_FLAGS = new Set(['extended'])

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const name = a.slice(2)
      if (BOOLEAN_FLAGS.has(name)) {
        args[name] = 'true'
        continue
      }
      if (i + 1 >= argv.length) {
        console.error(`错误: 参数 ${a} 缺少取值`)
        process.exit(1)
      }
      args[name] = argv[++i]
    }
  }
  return args
}

function readFileMeta(filePath) {
  try {
    const fileStat = statSync(filePath)
    if (!fileStat.isFile()) {
      throw new Error('Not a file')
    }
    const buffer = readFileSync(filePath)
    return {
      size: fileStat.size,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    }
  } catch {
    console.error(`错误: 找不到产物文件 ${filePath}`)
    process.exit(1)
  }
}

const {
  name,
  repo,
  tag,
  assets: assetsJson,
  downloads: downloadsJson,
  dir = '.',
  output = 'latest.json',
  'proxy-prefix': proxyPrefix,
  extended,
} = parseArgs(process.argv.slice(2))

const isExtended = extended === 'true'

if (!name || !repo || !tag || !assetsJson) {
  console.error(
    '用法: node scripts/build-latest-json.mjs --name <appName> --repo <owner/repo> --tag <vX.Y.Z> --assets <json> [--downloads <json>] [--dir artifacts] [--output latest.json] [--proxy-prefix <url>] [--extended]',
  )
  process.exit(1)
}
if (repo.includes('<') || repo.includes('>')) {
  console.error(
    `错误: --repo 仍是占位符 "${repo}",请替换为真实产物仓库(如 myname/my-app-release)后再发布`,
  )
  process.exit(1)
}

// url 加速前缀:默认 gh-proxy.com,--proxy-prefix 可覆盖(传空字符串 = 不加前缀)
const urlPrefix = proxyPrefix ?? 'https://gh-proxy.com/'
const buildAssetUrl = (file) =>
  `${urlPrefix}https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(file)}`

const assets = JSON.parse(assetsJson)
if (!Array.isArray(assets) || assets.length === 0) {
  console.error('错误: --assets 必须是非空数组')
  process.exit(1)
}

const platforms = {}
for (const { target, file, dir: subDir } of assets) {
  if (!target || !file) {
    console.error(`跳过无效资产条目: ${JSON.stringify({ target, file })}`)
    continue
  }
  const assetDir = subDir || target
  const sigPath = resolve(dir, assetDir, file + '.sig')
  let signature
  try {
    signature = readFileSync(sigPath, 'utf8').trim()
  } catch {
    console.error(`错误: 找不到签名文件 ${sigPath}（需先对产物执行 tauri signer sign）`)
    process.exit(1)
  }

  const url = buildAssetUrl(file)

  if (isExtended) {
    const { size, sha256 } = readFileMeta(resolve(dir, assetDir, file))
    platforms[target] = {
      signature,
      url,
      name: file,
      size,
      sha256,
    }
  } else {
    platforms[target] = {
      signature,
      url,
    }
  }
}

if (Object.keys(platforms).length === 0) {
  console.error('错误: 没有任何可用平台产物')
  process.exit(1)
}

let downloads
if (isExtended && downloadsJson) {
  const rawDownloads = JSON.parse(downloadsJson)
  if (!Array.isArray(rawDownloads)) {
    console.error('错误: --downloads 必须是数组')
    process.exit(1)
  }
  downloads = []
  for (const entry of rawDownloads) {
    const { platform, arch, kind, file, dir: subDir } = entry || {}
    if (!platform || !arch || !kind || !file) {
      console.error(`错误: 无效下载条目 ${JSON.stringify(entry)}`)
      process.exit(1)
    }
    const assetDir = subDir || ''
    const { size, sha256 } = readFileMeta(resolve(dir, assetDir, file))
    downloads.push({
      platform,
      arch,
      kind,
      name: file,
      size,
      sha256,
      url: buildAssetUrl(file),
    })
  }
}

const latest = {
  version: tag.replace(/^v/, ''),
  notes: `${name} ${tag}`,
  pub_date: new Date().toISOString(),
  platforms,
  ...(downloads && downloads.length > 0 ? { downloads } : {}),
}

writeFileSync(resolve(output), JSON.stringify(latest, null, 2))
console.log(
  `已生成 ${output}:${Object.keys(platforms)
    .map((k) => `\n  ${k} -> ${platforms[k].url}`)
    .join('')}`,
)
