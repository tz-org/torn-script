// nov-oc 用户脚本构建器离线测试（node --test，零依赖）。
//
// 测试面：
//   - 进程内：导入 buildUserscript / runCli，在临时项目上验证构建输出与 --check 行为
//   - 子进程：通过测试专用环境变量 NOV_OC_ROOT 注入临时项目，验证端到端退出码
//   - 真实仓库：确认已提交的 nov-oc.user.js 与 src/ 构建结果同步

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  SCRIPT_NAME,
  SOURCE_ORDER,
  buildUserscript,
  runCli,
} from '../tools/build-userscript.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');
const SCRIPT_PATH = path.join(ROOT, 'tools', 'build-userscript.mjs');

const tempDirs = [];

after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function captureStream() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
    text() {
      return chunks.join('');
    },
  };
}

function createProject({ version = '9.9.9', fragments = {}, omit = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nov-oc-build-userscript-'));
  tempDirs.push(root);
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'nov-oc-test', version }, null, 2),
    'utf8',
  );
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  SOURCE_ORDER.forEach((name, index) => {
    if (omit.includes(name)) return;
    const text = fragments[name] ?? `  const sourceMarker${index} = ${index};`;
    fs.writeFileSync(path.join(root, 'src', name), text, 'utf8');
  });
  return {
    root,
    targetPath: path.join(root, SCRIPT_NAME),
    srcPath: path.join(root, 'src'),
  };
}

function assertNoTempFiles(root) {
  const leftovers = fs.readdirSync(root).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers, [], `不应残留临时文件：${leftovers.join(', ')}`);
}

async function runInProcess(rootDir, argv) {
  const stdout = captureStream();
  const stderr = captureStream();
  const code = await runCli(argv, { rootDir, stdout, stderr });
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

function spawnCli(args, env) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...env },
  });
}

test('构建：按固定顺序拼接源码片段，保留元数据头与固定文件名', async () => {
  const project = createProject({
    fragments: Object.fromEntries(
      SOURCE_ORDER.map((name, index) => [name, `  const marker_${index} = "${name}";`]),
    ),
  });
  const artifact = await buildUserscript({ rootDir: project.root });

  assert.ok(artifact.startsWith('// ==UserScript==\n'), '应以 Userscript 元数据头开始');
  assert.ok(artifact.includes('// @name         托恩帮派犯罪简化显示 - Nov专供\n'));
  assert.ok(artifact.includes('// @namespace    http://tampermonkey.net/\n'));
  assert.ok(artifact.includes('// @version      9.9.9\n'), '@version 应来自 package.json');
  assert.ok(artifact.includes('// @match        https://www.torn.com/factions.php?step=your*\n'));
  assert.ok(artifact.includes('// @grant        GM_setValue\n'));
  assert.ok(artifact.includes('// @grant        GM_getValue\n'));
  assert.ok(artifact.includes('// @grant        GM_xmlhttpRequest\n'));
  assert.ok(artifact.includes('// @connect      cdn.jsdelivr.net\n'));
  assert.ok(
    artifact.includes(
      '// @updateURL    https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js\n',
    ),
  );
  assert.ok(
    artifact.includes(
      '// @downloadURL  https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js\n',
    ),
  );
  assert.ok(artifact.includes('// ==/UserScript==\n\n(function () {\n  "use strict";\n\n'));
  assert.ok(artifact.endsWith('})();\n'), '应以单文件 IIFE 结束并带末尾换行');
  assert.ok(!artifact.includes('\r'), '输出应统一为 LF');

  let cursor = -1;
  for (let index = 0; index < SOURCE_ORDER.length; index += 1) {
    const marker = `  const marker_${index} = "${SOURCE_ORDER[index]}";`;
    const position = artifact.indexOf(marker);
    assert.ok(position > cursor, `片段应按 SOURCE_ORDER 顺序出现：${SOURCE_ORDER[index]}`);
    cursor = position;
  }
  assert.equal(SCRIPT_NAME, 'nov-oc.user.js');
});

test('构建：相同源码两次构建逐字节一致（确定性、LF、末尾换行）', async () => {
  const project = createProject();
  const first = await buildUserscript({ rootDir: project.root });
  const second = await buildUserscript({ rootDir: project.root });
  assert.equal(first, second);
  assert.ok(first.endsWith('\n'));
  assert.ok(!first.includes('\r'));
  // 源码片段内的 CRLF/BOM 不影响输出
  const crlfProject = createProject({
    fragments: {
      [SOURCE_ORDER[0]]: '\uFEFF  const a = 1;\r\n  const b = 2;\r\n',
    },
  });
  const script = await buildUserscript({ rootDir: crlfProject.root });
  assert.ok(script.includes('  const a = 1;\n  const b = 2;\n'));
  assert.ok(!script.includes('\r'));
  assert.ok(!script.includes('\uFEFF'));

  // 孤立 CR 也归一为 LF
  const crProject = createProject({
    fragments: { [SOURCE_ORDER[0]]: '  const c = 3;\r  const d = 4;\r' },
  });
  const crScript = await buildUserscript({ rootDir: crProject.root });
  assert.ok(crScript.includes('  const c = 3;\n  const d = 4;\n'));
  assert.ok(!crScript.includes('\r'));
});

test('CLI：默认模式写入 nov-oc.user.js，再次运行幂等且无临时文件残留', async () => {
  const project = createProject();
  const first = await runInProcess(project.root, []);
  assert.equal(first.code, 0);
  assert.equal(first.stderr, '');
  assert.ok(first.stdout.includes('已构建'));
  const written = fs.readFileSync(project.targetPath, 'utf8');
  assert.equal(written, await buildUserscript({ rootDir: project.root }));
  assertNoTempFiles(project.root);

  const second = await runInProcess(project.root, []);
  assert.equal(second.code, 0);
  assert.equal(fs.readFileSync(project.targetPath, 'utf8'), written);
  assertNoTempFiles(project.root);
});

test('CLI：--check 同步时退出 0 且不写文件', async () => {
  const project = createProject();
  const artifact = await buildUserscript({ rootDir: project.root });
  fs.writeFileSync(project.targetPath, artifact, 'utf8');
  const before = fs.readFileSync(project.targetPath);
  const { code, stdout, stderr } = await runInProcess(project.root, ['--check']);
  assert.equal(code, 0);
  assert.equal(stderr, '');
  assert.ok(stdout.includes('检查通过'));
  assert.deepEqual(fs.readFileSync(project.targetPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：--check 容忍 CRLF 与 BOM 差异，不误报漂移', async () => {
  const project = createProject();
  const artifact = await buildUserscript({ rootDir: project.root });
  const withBomCrlf = `\uFEFF${artifact.replace(/\n/g, '\r\n')}`;
  fs.writeFileSync(project.targetPath, withBomCrlf, 'utf8');
  const before = fs.readFileSync(project.targetPath);
  const { code, stdout, stderr } = await runInProcess(project.root, ['--check']);
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
  assert.ok(stdout.includes('检查通过'));
  assert.deepEqual(fs.readFileSync(project.targetPath), before);
});

test('CLI：--check 产物漂移退出非 0 且不修改已有文件', async () => {
  const project = createProject();
  fs.writeFileSync(project.targetPath, '// drifted\n', 'utf8');
  const before = fs.readFileSync(project.targetPath);
  const { code, stderr } = await runInProcess(project.root, ['--check']);
  assert.equal(code, 1);
  assert.ok(stderr.includes('检查失败'));
  assert.ok(stderr.includes('漂移'));
  assert.deepEqual(fs.readFileSync(project.targetPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：--check 缺少已提交产物退出非 0 且不创建文件', async () => {
  const project = createProject();
  const { code, stderr } = await runInProcess(project.root, ['--check']);
  assert.equal(code, 1);
  assert.ok(stderr.includes('缺少已提交的制品'));
  assert.ok(!fs.existsSync(project.targetPath));
  assertNoTempFiles(project.root);
});

test('CLI：源码缺失时构建失败退出非 0，不创建产物', async () => {
  const project = createProject({ omit: ['01-rules.js'] });
  const { code, stderr } = await runInProcess(project.root, []);
  assert.equal(code, 1);
  assert.ok(stderr.includes('构建失败'));
  assert.ok(stderr.includes('读取源码失败'));
  assert.ok(stderr.includes('01-rules.js'));
  assert.ok(!fs.existsSync(project.targetPath));
  assertNoTempFiles(project.root);
});

test('CLI：src 存在未纳入 SOURCE_ORDER 的文件时构建失败，不静默漏掉', async () => {
  const project = createProject();
  fs.writeFileSync(path.join(project.srcPath, '99-extra.js'), '  const extra = 1;\n', 'utf8');
  const { code, stderr } = await runInProcess(project.root, []);
  assert.equal(code, 1);
  assert.ok(stderr.includes('未纳入 SOURCE_ORDER'));
  assert.ok(stderr.includes('99-extra.js'));
  assert.ok(!fs.existsSync(project.targetPath));
});

test('CLI：未知参数退出 2；--help 退出 0', async () => {
  const project = createProject();
  const bogus = await runInProcess(project.root, ['--bogus']);
  assert.equal(bogus.code, 2);
  assert.ok(bogus.stderr.includes('未知参数：--bogus'));
  assert.ok(!fs.existsSync(project.targetPath));

  const help = await runInProcess(project.root, ['--help']);
  assert.equal(help.code, 0);
  assert.ok(help.stdout.includes('--check'));
});

test('CLI 子进程：默认构建、--check 通过、漂移失败（NOV_OC_ROOT 离线）', () => {
  const project = createProject();
  const env = { NOV_OC_ROOT: project.root };

  const missingCheck = spawnCli(['--check'], env);
  assert.equal(missingCheck.status, 1);
  assert.ok(missingCheck.stderr.includes('缺少已提交的制品'));

  const built = spawnCli([], env);
  assert.equal(built.status, 0, built.stderr);
  assert.ok(built.stdout.includes('已构建'));
  assert.ok(fs.existsSync(project.targetPath));
  assertNoTempFiles(project.root);

  const before = fs.readFileSync(project.targetPath);
  const checkPass = spawnCli(['--check'], env);
  assert.equal(checkPass.status, 0, checkPass.stderr);
  assert.ok(checkPass.stdout.includes('检查通过'));
  assert.deepEqual(fs.readFileSync(project.targetPath), before);

  fs.writeFileSync(project.targetPath, `${before.toString('utf8')}\n`, 'utf8');
  const tampered = fs.readFileSync(project.targetPath);
  const checkDrift = spawnCli(['--check'], env);
  assert.equal(checkDrift.status, 1);
  assert.ok(checkDrift.stderr.includes('漂移'));
  assert.deepEqual(fs.readFileSync(project.targetPath), tampered);
});

test('真实仓库：已提交的 nov-oc.user.js 与 src/ 构建结果同步（--check 退出 0）', async () => {
  const { code, stdout, stderr } = await runInProcess(ROOT, ['--check']);
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
  assert.ok(stdout.includes('检查通过'));
});
