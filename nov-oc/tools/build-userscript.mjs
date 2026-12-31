#!/usr/bin/env node
// nov-oc 用户脚本构建器（零运行时依赖）。
//
// 输入：
//   src/ 下按层拆分的源码片段，按 SOURCE_ORDER 固定顺序拼接
//   package.json 的 version（写入元数据头 @version）
// 输出：
//   nov-oc.user.js（元数据头 + 单文件 IIFE；LF、末尾换行，确定性输出）
//
// 用法：
//   node tools/build-userscript.mjs           重新生成 nov-oc.user.js
//   node tools/build-userscript.mjs --check   只校验产物与源码是否同步（忽略换行符/BOM 差异）
//
// 测试专用环境变量（生产不需要、也不要求设置）：
//   NOV_OC_ROOT   覆盖项目根目录（默认为本脚本上一级目录），用于离线测试。

import fsp from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const SCRIPT_NAME = 'nov-oc.user.js';
export const SOURCE_DIR = 'src';

// 分层源码的固定拼接顺序：后面的层可以调用前面（以及后面，函数声明提升）层的函数，
// 但顶层 const/let 的运行时调用统一发生在最后的入口层。
export const SOURCE_ORDER = [
  '00-config.js', // 用户配置、颜色、排除原因、选择器
  '01-rules.js', // 业务规则与判定函数
  '02-facts.js', // DOM 事实读取原语
  '03-data.js', // 远程数据、表注册与存储
  '04-status.js', // 顶部数据同步状态条
  '05-overlay.js', // 简化覆盖层创建与渲染
  '06-appliers.js', // 角标、Join 按钮、排班红字等 applier
  '07-sort.js', // 卡片排序
  '08-observer.js', // 倒计时与卡片列表观察者
  '09-main.js', // 启动入口
];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(SCRIPT_DIR, '..');

const USAGE = [
  '用法：node tools/build-userscript.mjs [--check]',
  '  --check   只校验已提交的 nov-oc.user.js 与 src/ 构建结果是否一致（忽略换行符/BOM 差异），不写任何文件',
  '',
].join('\n');

function fail(message) {
  throw new Error(message);
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeEol(text) {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * 渲染 Userscript 元数据头。除 @version 来自 package.json 外全部固定，
 * 保持与 1.6.12 一致的固定文件名、GM 权限、匹配地址与 URL。
 */
export function renderHeader(version) {
  return [
    '// ==UserScript==',
    '// @name         托恩帮派犯罪简化显示 - Nov专供',
    '// @namespace    http://tampermonkey.net/',
    `// @version      ${version}`,
    '// @description  优化 Torn 派系犯罪卡片的显示效果，替换为简洁单行信息，并新增排序与Join按钮屏蔽功能',
    '// @author       htys Ziyee(Deepseek|Minimax)',
    '// @match        https://www.torn.com/factions.php?step=your*',
    '// @grant        GM_setValue',
    '// @grant        GM_getValue',
    '// @grant        GM_xmlhttpRequest',
    '// @connect      cdn.jsdelivr.net',
    '// @updateURL    https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js',
    '// @downloadURL  https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js',
    '// ==/UserScript==',
  ].join('\n');
}

async function readVersion(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  let text;
  try {
    text = await fsp.readFile(pkgPath, 'utf8');
  } catch (error) {
    fail(`读取 package.json 失败（${pkgPath}）：${error.message}`);
  }
  let pkg;
  try {
    pkg = JSON.parse(stripBom(text));
  } catch (error) {
    fail(`package.json 不是合法 JSON（${pkgPath}）：${error.message}`);
  }
  if (!pkg || typeof pkg.version !== 'string' || pkg.version.trim() === '') {
    fail(`package.json 缺少有效的 version（${pkgPath}）`);
  }
  return pkg.version.trim();
}

async function readSourceFragment(rootDir, name) {
  const filePath = path.join(rootDir, SOURCE_DIR, name);
  let text;
  try {
    text = await fsp.readFile(filePath, 'utf8');
  } catch (error) {
    fail(`读取源码失败（${filePath}）：${error.message}`);
  }
  const normalized = normalizeEol(stripBom(text)).replace(/\s+$/, '');
  if (normalized.trim() === '') {
    fail(`源码文件为空（${filePath}）`);
  }
  return normalized;
}

/**
 * 按固定顺序拼接源码并套上元数据头与单文件 IIFE。
 *
 * @param {object} [options]
 * @param {string} [options.rootDir] 项目根目录（默认脚本上一级目录）
 * @returns {Promise<string>} 完整用户脚本文本（LF、末尾换行）
 */
export async function buildUserscript({ rootDir = DEFAULT_ROOT_DIR } = {}) {
  const version = await readVersion(rootDir);
  const sourceDir = path.join(rootDir, SOURCE_DIR);
  let entries;
  try {
    entries = await fsp.readdir(sourceDir);
  } catch (error) {
    fail(`读取源码目录失败（${sourceDir}）：${error.message}`);
  }
  const unexpected = entries
    .filter((name) => name.endsWith('.js') && !SOURCE_ORDER.includes(name))
    .sort();
  if (unexpected.length > 0) {
    fail(`src 存在未纳入 SOURCE_ORDER 的源码文件：${unexpected.join('、')}`);
  }
  const fragments = [];
  for (const name of SOURCE_ORDER) {
    fragments.push(await readSourceFragment(rootDir, name));
  }
  const body = fragments.join('\n\n');
  return `${renderHeader(version)}\n\n(function () {\n  "use strict";\n\n${body}\n})();\n`;
}

async function readFileIfExists(filePath) {
  try {
    return await fsp.readFile(filePath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    fail(`读取已有脚本失败（${filePath}）：${error.message}`);
  }
}

/**
 * 原子写入：先写同目录临时文件，再 rename 覆盖目标；失败时清理临时文件且目标保持原字节。
 */
async function writeScriptAtomic(targetPath, artifact) {
  const dir = path.dirname(targetPath);
  const tmpName = `.${path.basename(targetPath)}.tmp-${process.pid}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const tmpPath = path.join(dir, tmpName);
  try {
    await fsp.writeFile(tmpPath, artifact, { encoding: 'utf8', flag: 'wx' });
    await fsp.rename(tmpPath, targetPath);
  } catch (error) {
    try {
      await fsp.unlink(tmpPath);
    } catch {
      // 临时文件可能尚未创建或已被清理，忽略清理失败。
    }
    fail(`写入脚本失败（${targetPath}）：${error.message}`);
  }
}

/**
 * 命令行主逻辑（可注入依赖，便于离线测试）。
 *
 * @param {string[]} argv 命令行参数（不含 node 与脚本路径）
 * @param {object} [deps]
 * @param {string} [deps.rootDir] 项目根目录（默认脚本上一级目录）
 * @param {object} [deps.stdout]  输出流
 * @param {object} [deps.stderr]  错误流
 * @returns {Promise<number>} 进程退出码
 */
export async function runCli(argv, deps = {}) {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const rootDir = deps.rootDir ?? DEFAULT_ROOT_DIR;

  let check = false;
  for (const arg of argv) {
    if (arg === '--check') {
      check = true;
    } else if (arg === '--help' || arg === '-h') {
      stdout.write(USAGE);
      return 0;
    } else {
      stderr.write(`未知参数：${arg}\n${USAGE}`);
      return 2;
    }
  }

  try {
    const targetPath = path.join(rootDir, SCRIPT_NAME);
    const artifact = await buildUserscript({ rootDir });

    if (check) {
      const previousBytes = await readFileIfExists(targetPath);
      if (previousBytes === null) {
        stderr.write(`检查失败：缺少已提交的制品 ${targetPath}\n`);
        return 1;
      }
      // 工作区在 core.autocrlf=true 下会被检出为 CRLF，换行差异不算漂移；BOM 同理忽略。
      const committedNormalized = normalizeEol(stripBom(previousBytes.toString('utf8')));
      if (Buffer.compare(Buffer.from(committedNormalized, 'utf8'), Buffer.from(artifact, 'utf8')) !== 0) {
        stderr.write(`检查失败：生成的脚本与已提交的 ${targetPath} 不一致（漂移）\n`);
        return 1;
      }
      stdout.write(`检查通过：${targetPath} 与源码构建结果一致（忽略换行符/BOM 差异）\n`);
      return 0;
    }

    await writeScriptAtomic(targetPath, artifact);
    stdout.write(`已构建 ${targetPath}（${SOURCE_ORDER.length} 个源码片段）\n`);
    return 0;
  } catch (error) {
    stderr.write(`构建失败：${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

async function main() {
  const deps = {};
  // 测试专用钩子：仅在显式设置时生效，生产运行无需设置任何环境变量。
  if (process.env.NOV_OC_ROOT) {
    deps.rootDir = path.resolve(process.env.NOV_OC_ROOT);
  }
  return runCli(process.argv.slice(2), deps);
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  // 顶层 await：Node >= 18 ESM 支持。
  process.exitCode = await main();
}
