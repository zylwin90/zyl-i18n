# zyl-i18n

Vue / React 国际化助手，支持 JSON、TS、JS 语言文件。

- **原位译文**：直接显示译文，光标移入恢复 key，不修改源码。
- **多语言查看**：点击标签查看各语言译文，点击 ↗ 跳转。
- **开发辅助**：key 补全、F12 跳转、源语言缺失提示。
- **多项目隔离**：各子项目独立配置，同名 key 互不干扰。

在扩展面板搜索 **zyl-i18n**，确认发布者为 **zylwin** 后安装。

## 配置

在每个项目根目录创建 `zyl-i18n.json`：

```json
{
  "localePaths": ["src/lang"],
  "sourceLocale": "zh-CN",
  "displayLocale": "zh-CN"
}
```

路径相对于配置文件所在目录。直接打开父目录也能使用，插件自动选择距离当前文件最近的配置。`zh_CN.ts` 与 `zh-CN` 可自动匹配，配置和译文修改后自动生效。

| 选项                 | 默认值            | 用途                               |
| -------------------- | ----------------- | ---------------------------------- |
| `localePaths`        | `["src/locales"]` | 语言资源目录                       |
| `sourceLocale`       | `"zh-CN"`         | 缺失检查及译文回退语言             |
| `displayLocale`      | `"zh-CN"`         | 预览和跳转优先使用的语言           |
| `framework`          | `"auto"`          | 自动识别，也可指定 `vue` / `react` |
| `defaultNamespace`   | `"translation"`   | React 默认 namespace               |
| `inlineTranslations` | `true`            | 原位译文开关                       |
| `diagnostics`        | `true`            | 缺失提示开关                       |

## Vue

支持 `t('key')`、`$t('key')`、`this.$t('key')` 和 `i18n.global.t('key')`。

语言文件使用嵌套对象，例如：

```ts
export default { common: { save: '保存' } };
```

对应调用为 `t('common.save')`。同一语言的多个文件会合并，文件名不作为 key 前缀。

## React

支持 JSX / TSX、`useTranslation()`、t 别名、namespace、keyPrefix，以及 `i18n.t()` / `i18next.t()`。

例如配置 `localePaths: ["public/locales"]`，文件 `public/locales/zh_CN/common.json`：

```json
{ "save": "保存" }
```

```tsx
const { t } = useTranslation('common');
return <button>{t('save')}</button>;
```

React 模式下，`en/common.json` 的 namespace 为 `common`；`en.json` 使用默认 namespace。识别不正确时，请设置 `framework: "react"`。

## 使用提示

- 在 key 引号内按 `Ctrl+Space` 补全；光标移出 key 后显示译文。
- 暂不支持动态 key、跨文件导入合并资源、Vue 局部语言块或 React `<Trans>`；预览不计算插值和复数规则。
- 无显示时检查资源路径和语言名，执行 **zyl-i18n: Reload Translations**；错误见 **输出 → zyl-i18n**。
- 旧版 **Zyl Vue i18n** 用户请安装新版并停用旧版，避免重复显示；现有 `zyl-i18n.json` 可继续使用。
