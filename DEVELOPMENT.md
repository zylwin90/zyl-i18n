# 开发说明

本文面向插件维护者。面向使用者的功能和配置说明见 README.md。

## 本地开发

使用 Node.js 22 和 npm，在本目录执行：

```sh
npm install
npm run build
npm test
```

用 VS Code 打开本目录，按 F5 选择 Run zyl-i18n。开发宿主会打开 example，打开其中的 src/App.vue 检查原位译文、补全、跳转和 home.missing 缺失提示。

示例是插件测试工作区，不是完整 Vue 应用，不需要启动开发服务器。模板高亮可使用 Vue 官方扩展。

npm run watch 持续构建。修改插件后，在开发宿主执行 Reload Window。

## 源码阅读顺序

1. src/locales.ts：JSON / TS / JS 静态解析、语言名规范化和属性定义位置。
2. src/references.ts：Vue 分块、模板表达式和翻译调用识别。
3. src/config.ts：项目配置默认值、字段和路径校验。
4. src/projects.ts：发现 zyl-i18n.json、按最近目录确定项目归属。
5. src/react.ts：React hook 绑定、组件内别名、namespace 和 keyPrefix。
6. src/keys.ts：Vue 普通 key 与 React namespace:key 的查找和补全转换。
7. src/extension.ts：按项目缓存普通/namespace 资源索引、原位装饰、事件监听及各项 Provider。

Vue 按调用名称识别翻译函数，暂不追踪别名。React 会在语法块中跟踪 useTranslation 的 t/别名，支持静态 namespace/keyPrefix，不执行运行时表达式。资源变更防抖后重建所属项目索引，其他未变化项目复用缓存；当前未实现项目内部逐文件增量更新。

## 代码格式

统一使用项目本地锁定的 Prettier 和 `.prettierrc`：2 空格、单引号、分号、120 列、ES5 尾逗号和 LF 换行。HTML/Vue 按 CSS 的空白语义排版，Markdown 保留段落换行。

- `npm run format`：格式化源码、测试、配置和文档。
- `npm run format:check`：只检查格式，可用于提交前或 CI。
- 编辑器安装推荐的 Prettier 扩展后，打开本项目会使用同一份规则保存时格式化。

依赖、构建产物、宿主测试数据目录、图片和锁文件通过 `.prettierignore` 排除。

## 验证

npm run check 检查类型，npm test 运行核心测试。

真实 Extension Host 测试使用本机 VS Code。PowerShell 示例：

```powershell
$env:VSCODE_EXECUTABLE = '你的 Code.exe 完整路径'
npm run build
node test-host.mjs
```

设置 `$env:ZYL_TEST_PROJECTS='1'` 后再次执行 `node test-host.mjs`，运行父目录、多子项目和嵌套项目隔离测试；测试会验证配置自动生效、无效配置隔离、配置删除/新增及未保存资源变更。该模式默认打开 `test/fixtures/projects`，运行完恢复测试配置及资源。

设置 `$env:ZYL_TEST_REACT='1'` 运行 React/Vue 混合项目的宿主测试，覆盖 JSX、TSX、普通 JS、namespace、keyPrefix 和项目隔离。切换模式前移除上一次的 `ZYL_TEST_*` 环境变量，避免优先执行其他模式。

项目已从旧的 vue-i18n 目录复制到 zyl-i18n，旧目录保留。插件 ID 为 zylwin.zyl-i18n，不能用作旧 ID zylwin.zyl-vue-i18n 的同一扩展更新；新 ID 对应新的市场条目。配置项保留 zylI18n._，命令采用 zyl-i18n._，避免与旧扩展命令冲突。

独立测试配置位于 out/test-profile，不使用日常编辑器配置。可通过 ZYL_TEST_WORKSPACE 指定当前仓库的真实 test 项目；该分支按现有测试项目结构设计，不是通用项目测试器。

## 打包与发布

修改 package.json 版本、更新 CHANGELOG.md 后执行 npm run package。

esbuild 打包运行依赖，vscode 由宿主提供；.vscodeignore 控制安装包内容。生成的 VSIX 可本地安装，也可在发布者管理页面上传。图标通过 package.json 的 icon 字段指定。
