import * as esbuild from 'esbuild';
// 优先使用 Vue 的 ESM 浏览器构建，避免打包 CJS 版本中不需要的可选模板引擎。
// 将运行依赖打进 dist/extension.js；vscode 由编辑器宿主提供，所以标记为 external。
const options = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  mainFields: ['module', 'main'],
  alias: {
    '@vue/compiler-sfc': '@vue/compiler-sfc/dist/compiler-sfc.esm-browser.js',
  },
  format: 'cjs',
  target: 'node18',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: true,
};
if (process.argv.includes('--watch')) {
  // 开发模式持续监听源码；普通构建执行一次即可退出。
  const context = await esbuild.context(options);
  await context.watch();
} else await esbuild.build(options);
