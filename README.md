# 本地小说阅读器（VS Code 侧边栏）

在 VS Code 侧边栏阅读本地 TXT 小说的轻量插件。

## 特性

- 侧边栏独立面板，三视图切换（书架 / 阅读 / 设置）
- 一键导入本地 TXT（支持 UTF-8 / GBK / Big5 / Shift-JIS 等编码自动探测）
- 正则智能识别章节，支持自定义匹配规则
- 阅读进度（当前书、章节、滚动位置）自动持久化，重启 VS Code 后自动恢复
- 三套主题：深色 / 护眼浅色 / 怀旧复古
- 字号 14–28 px 自由调节，可输入任意系统字体名

## 隐私

本插件**全程纯本地运行**：

- 不发起任何网络请求
- 不上传任何用户数据
- TXT 文件仅在打开时读取，不复制到插件目录
- 所有配置（书架元数据、进度、主题、字体）存于 VS Code 的本机 `globalState`

## 使用

1. 打开 VS Code，在侧边栏点击「小说阅读」图标
2. 在「书架」点击「+ 导入 TXT」选择本地小说文件
3. 点击书架中的书目即可阅读；上下章按钮或章节下拉切换章节
4. 「设置」中可切换主题与字号、字体

## 自定义章节识别

VS Code → 设置（Ctrl+,）→ 搜索 `novelReader`：

- **novelReader.chapterRegex**：自定义章节匹配正则（按行 `m` 标志匹配）。留空使用内置默认规则。
- **novelReader.maxFileSizeMB**：可导入文件大小上限（默认 50MB）。

内置默认规则覆盖：

- `第X章/卷/回/节/集/篇/部`（X 支持汉字数字与阿拉伯数字）
- `Chapter X`
- `序章`、`楔子`、`引子`、`序言`、`前言`、`尾声`、`后记`、`番外篇`

## 开发

```
npm install
npm run watch   # 启动 esbuild 增量编译
# VS Code 按 F5 启动扩展开发宿主
```

打包发布：

```
npm run package
```

## 技术栈

- TypeScript + VS Code Extension API
- Webview（侧边栏内嵌单面板）
- Node.js `fs/promises` 读取本地 TXT
- `iconv-lite` + `chardet` 处理多编码
- 原生 CSS3（CSS 变量主题切换）
- esbuild 打包
