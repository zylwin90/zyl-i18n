import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
// 集成测试必须在真实编辑器中调用 vscode API，先把测试入口打包成宿主可加载的文件。
await build({
  entryPoints: ['test/host.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'out/host.cjs',
  external: ['vscode'],
});
const executable = process.env.VSCODE_EXECUTABLE;
if (!executable) throw new Error('Set VSCODE_EXECUTABLE to your local Code.exe path.');
const resultFile = path.resolve('out/host-result.json');
// 删除上次结果，避免本次宿主启动失败时误读到旧的通过状态。
if (existsSync(resultFile)) rmSync(resultFile);
const env = { ...process.env, ZYL_TEST_RESULT: resultFile };
// Code.exe 必须按 Electron 应用启动，不能沿用终端中可能存在的 Node 运行模式。
delete env.ELECTRON_RUN_AS_NODE;
// 使用独立用户数据和扩展目录，不干扰日常编辑器配置；默认打开 example 工作区。
// ZYL_TEST_WORKSPACE 可切换到真实 test 项目，验证下划线语言名和自动原位显示。
const child = spawn(
  executable,
  [
    '--extensionDevelopmentPath=' + process.cwd(),
    '--extensionTestsPath=' + path.resolve('out/host.cjs'),
    '--user-data-dir=' + path.resolve('out/test-profile'),
    '--extensions-dir=' + path.resolve('out/test-extensions'),
    '--disable-extensions',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-workspace-trust',
    path.resolve(
      process.env.ZYL_TEST_PARENT
        ? '..'
        : process.env.ZYL_TEST_PROJECTS || process.env.ZYL_TEST_REACT
          ? 'test/fixtures/projects'
          : process.env.ZYL_TEST_WORKSPACE || 'example'
    ),
  ],
  { env, windowsHide: true, stdio: 'ignore' }
);
// 宿主无响应时结束本次子进程；最终以测试写入的 JSON 结果判断成功与否。
const timer = setTimeout(() => {
  child.kill();
  console.error('Extension Host timed out');
  process.exit(1);
}, 60000);
child.on('error', error => {
  clearTimeout(timer);
  console.error(error);
  process.exitCode = 1;
});
child.on('exit', code => {
  clearTimeout(timer);
  const result = existsSync(resultFile)
    ? JSON.parse(readFileSync(resultFile, 'utf8'))
    : { passed: false, error: `Host exited ${code} without a result` };
  console.log(result);
  process.exitCode = result.passed ? 0 : 1;
});
