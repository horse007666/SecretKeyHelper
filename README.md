# 密码/密钥存储器，windows/macOS均支持

![image.png](resources/image.png)

跨平台（Windows / macOS）本地加密密码信息存储器，采用 Electron + 原生 HTML/CSS/JS 实现，带 IDE 风格界面。

- 首次启动引导创建主密码，之后每次打开应用都要求输入主密码解锁
- 所有数据仅保存在本机，使用 **scrypt + AES-256-GCM** 加密后写入 `vault.json`
- 支持密码库管理、分类与收藏、搜索、密码生成器、自动锁定、修改主密码等基础功能
- 可用 `electron-builder` 打包为 macOS 的 `.dmg` / `.zip` 与 Windows 的 NSIS 安装程序

## 目录

- [功能特性](#功能特性)
- [界面说明](#界面说明)
- [快捷键](#快捷键)
- [技术栈与项目结构](#技术栈与项目结构)
- [环境要求](#环境要求)
- [安装依赖](#安装依赖)
- [运行](#运行)
- [测试](#测试)
- [打包](#打包)
- [安装与首次使用](#安装与首次使用)
- [数据存储与安全设计](#数据存储与安全设计)
- [常见问题](#常见问题)

## 功能特性

### 启动与解锁

| 功能 | 说明 |
| --- | --- |
| 首次初始化 | 首次启动显示“创建主密码”界面，主密码至少 8 位，带强度提示和二次确认 |
| 启动解锁 | 之后每次打开应用显示“输入主密码”界面，输错会抖动提示且不泄露任何数据 |
| 修改主密码 | 验证当前主密码后，使用新主密码重新加密整个密码库，旧主密码立即失效 |
| 自动锁定 | 5 分钟无操作自动锁定（状态栏实时倒计时）；系统锁屏或休眠时自动锁定 |
| 手动锁定 | 标题栏“锁定”按钮、活动栏底部锁图标或快捷键 `Ctrl/⌘ + L` |
| 锁定清理 | 锁定后清空界面中的条目数据，并清零主进程内存中的密钥 |

### 密码库管理

| 功能 | 说明 |
| --- | --- |
| 条目增删改 | 新建条目，编辑标题、分类、用户名、密码、网址、备注，删除前弹出确认框 |
| 自动保存 | 修改后约 300ms 自动加密保存，窗口失焦时也会立即保存，编辑器显示“保存中… / 已保存” |
| 多标签页 | 多个条目可同时打开为标签页，点击切换，`×` 关闭标签页（不会删除条目） |
| 分类 | 登录 / 银行卡 / 笔记 / 其他，侧边栏按分类分组展示，可折叠展开 |
| 收藏 | 点击星标收藏，活动栏“收藏”视图只显示收藏条目 |
| 搜索 | 按标题、用户名、网址、备注、分类实时过滤 |
| 一键复制 | 用户名、密码均可一键复制；复制 30 秒后若剪贴板未被替换则自动清空 |
| 显示/隐藏 | 密码输入框可切换明文显示 |
| 一键生成 | 编辑条目时点击密码行“生成”按钮，直接填入随机强密码 |

### 密码生成器

- 长度 6–64 位可调
- 可选字符类型：大写字母、小写字母、数字、符号（至少保留一种）
- 使用 `crypto.getRandomValues` 加密安全随机数并做无偏采样、字符打乱
- 实时强度评估（弱 / 中 / 强 / 很强），支持一键复制

### 界面

- IDE 风格布局：自定义标题栏 + 活动栏 + 侧边栏 + 多标签页编辑区 + 状态栏
- 状态栏显示解锁状态、加密算法、条目数量、自动锁定倒计时、版本号
- 欢迎页显示条目总数、收藏数、分类数、快捷入口与快捷键说明
- 深色主题，macOS 使用内嵌红绿灯标题栏，Windows 使用原生窗口按钮覆盖

## 界面说明

```text
┌──────────────────────────────────────────────────────────────┐
│ 标题栏：Logo / 应用名        已解锁 vault.json   修改主密码 锁定 │
├────┬───────────────┬─────────────────────────────────────────┤
│ 活 │ 侧边栏         │ 标签栏： [GitHub ×] [银行卡 ×]            │
│ 动 │ 密码库  + 新建  ├─────────────────────────────────────────┤
│ 栏 │ 搜索框         │ 编辑器：标题 / 收藏 / 保存状态 / 删除       │
│    │ ▾ 登录    1   │ 分类 / 用户名 / 密码 / 网址 / 备注         │
│    │   GitHub      │                                         │
│    │ ▾ 银行卡  1   │                                         │
│    │   招商银行…    │                                         │
├────┴───────────────┴─────────────────────────────────────────┤
│ 状态栏：已解锁 AES-256-GCM · scrypt   共 N 条 自动锁定 04:56 v1.0.0 │
└──────────────────────────────────────────────────────────────┘
```

活动栏三个视图：

1. **密码库**（钥匙图标）：全部条目 + 搜索 + 新建
2. **收藏**（星标图标）：仅收藏条目
3. **密码生成器**（滑块图标）：侧边栏为生成选项，主区域显示生成结果

## 快捷键

| 快捷键（macOS 为 ⌘，Windows 为 Ctrl） | 作用 |
| --- | --- |
| `Ctrl/⌘ + N` | 新建条目 |
| `Ctrl/⌘ + F` | 聚焦搜索框 |
| `Ctrl/⌘ + S` | 立即保存 |
| `Ctrl/⌘ + L` | 锁定密码库 |
| `Ctrl/⌘ + 1` / `2` / `3` | 切换 密码库 / 收藏 / 密码生成器 |
| `Esc` | 关闭弹窗 |

## 技术栈与项目结构

- 运行时：Electron 45
- 渲染层：原生 HTML / CSS / JavaScript（无前端框架）
- 加密：Node.js 内置 `crypto`（scrypt + AES-256-GCM，无原生扩展依赖）
- 打包：electron-builder 26（macOS dmg / zip，Windows NSIS）
- 测试：Node.js 内置 `assert`（单元测试）+ Chrome DevTools Protocol（界面自动化测试）

```text
SecretKeyHelper/
├── build/
│   └── icon.png                  # 应用图标（1024×1024，自动转换为 icns / ico）
├── src/
│   ├── main/
│   │   ├── main.js               # 主进程：窗口、IPC、菜单、剪贴板、自动锁定事件
│   │   ├── preload.js            # 安全桥接：仅暴露白名单 API
│   │   └── vault.js              # 加密与存储：scrypt 派生密钥、AES-256-GCM 加解密
│   └── renderer/
│       ├── index.html            # 页面结构与 SVG 图标
│       ├── styles.css            # IDE 风格深色主题
│       └── app.js                # 界面逻辑：解锁、条目、搜索、生成器、自动锁定
├── tests/
│   ├── vault.test.cjs            # 加密与存储单元测试
│   └── ui.test.mjs               # 界面全流程自动化测试（CDP 驱动真实窗口）
├── .github/
│   └── workflows/
│       └── build.yml             # GitHub Actions：Windows + macOS 自动打包
├── package.json                  # 脚本与 electron-builder 配置
└── .gitignore
```

## 环境要求

- Node.js 18 及以上（开发时使用 Node 26）
- npm（随 Node 安装）
- 运行/测试界面需要图形桌面会话
- 打包要求：
  - macOS 安装包：在 macOS 上构建
  - Windows 安装包：在 Windows 上构建，或使用 GitHub Actions（macOS 上缺少 Windows 的 NSIS 运行环境，无法直接生成 exe）

## 安装依赖

```bash
npm install
```

> 若本机访问 GitHub 下载 Electron 二进制超时，可先设置镜像再安装（Windows PowerShell 写法见[常见问题](#常见问题)）：

```bash
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_CUSTOM_DIR="{{ version }}"
npm install
```

如果依赖已安装但 Electron 二进制没下载成功，可单独执行：

```bash
ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" \
ELECTRON_CUSTOM_DIR="{{ version }}" \
node node_modules/electron/install.js
```

## 运行

```bash
# 开发模式启动应用（首次启动进入“创建主密码”界面）
npm start
```

- 密码库保存在用户数据目录：
  - macOS：`~/Library/Application Support/SecretKeyHelper/vault.json`
  - Windows：`%APPDATA%\SecretKeyHelper\vault.json`
- 可用 `--user-data-dir` 指定其他数据目录（测试即用此方式隔离数据）：

```bash
npm start -- --user-data-dir=/tmp/skh-demo
```

## 测试

测试脚本位于 `tests/` 目录，已配置为 npm 脚本：

| 命令 | 内容 |
| --- | --- |
| `npm test` | 加密与存储单元测试（`tests/vault.test.cjs`） |
| `npm run test:ui` | 界面全流程自动化测试（`tests/ui.test.mjs`） |
| `npm run test:all` | 依次运行以上两项 |

### 1. 单元测试：`npm test`

直接调用 `src/main/vault.js` 的 `VaultStore`，在系统临时目录创建独立密码库文件，覆盖：

- 创建前文件不存在；创建后文件存在、条目为空
- 磁盘文件不包含主密码明文和明文结构
- 主密码少于 8 位被拒绝（`PASSWORD_TOO_SHORT`）
- 保存条目后，文件中不出现条目密码明文
- 错误主密码解锁失败（`WRONG_PASSWORD`）
- 正确主密码解锁后数据与写入时一致
- 修改主密码后旧密码失效、新密码可解锁且数据完整
- 锁定后无法继续保存（`LOCKED`）

预期输出：

```text
vault.test.cjs: 全部通过
```

### 2. 界面自动化测试：`npm run test:ui`

测试会：

1. 用 `--user-data-dir=<临时目录>` 和随机调试端口启动真实 Electron 窗口，**不会读写你真实的密码库**
2. 通过 Chrome DevTools Protocol（CDP）注入脚本、模拟输入与点击，驱动完整业务流程
3. 监听渲染层异常与 `console.error`，任何 JS 报错都会导致失败
4. 自动截取 12 张关键界面截图，输出到系统临时目录 `skh-shots`（可用环境变量 `SKH_SHOTS=./shots` 指定目录）
5. 结束后关闭应用并删除临时数据目录

覆盖的 36 项检查：

| 模块 | 检查点 |
| --- | --- |
| 首次启动 | 显示“创建主密码”；使用隔离数据目录 |
| 主密码校验 | 少于 8 位提示；两次输入不一致提示 |
| 初始化 | 创建后进入主界面并显示欢迎页 |
| 条目编辑 | 新建条目、填写各字段、自动保存显示“已保存”、标签页与侧边栏同步 |
| 分类与收藏 | 收藏切换、切换分类后分组与图标更新、多标签页数量 |
| 标签页 | 两个标签页之间切换，编辑器内容对应正确 |
| 搜索 | 关键词过滤、无结果提示、清空后恢复列表 |
| 收藏视图 | 仅显示收藏条目，侧边栏标题切换 |
| 密码生成器 | 默认 16 位、调整长度生效、包含符号、复制提示、仅剩一种字符类型仍可生成 |
| 修改主密码 | 弹窗打开、旧密码错误提示、修改成功并关闭弹窗 |
| 锁定 | 回到“输入主密码”界面；清空界面中的条目与标签页数据 |
| 解锁 | 旧主密码失效提示；新主密码解锁成功；数据完整（2 条） |
| 删除 | 删除确认弹窗；确认后条目数减少 |
| 存储安全 | `vault.json` 为密文且不含条目明文；POSIX 下文件权限为 600 |
| 运行时健康 | 全程无渲染层 JS 错误 |

预期输出：

```text
PASS 首次启动显示创建主密码
...
PASS 无渲染层 JS 错误

ui.test.mjs: 36 通过，0 失败
界面截图目录: /var/folders/.../skh-shots
```

> 说明：`npm run test:ui` 需要本机已安装 Electron 二进制并能打开图形窗口；Linux 无桌面环境时可用 `xvfb-run npm run test:ui`。

## 打包

打包配置在 `package.json` 的 `build` 字段中，产物输出到 `dist/`。

### macOS

```bash
# 为当前 Mac 架构打包（Apple Silicon 产出 arm64，Intel 产出 x64）
npm run dist:mac

# 指定架构
npx electron-builder --mac --arm64 --publish never
npx electron-builder --mac --x64 --publish never
```

产物：

- `dist/SecretKeyHelper-1.0.0-arm64.dmg`（Apple Silicon 安装镜像）
- `dist/SecretKeyHelper-1.0.0-arm64-mac.zip`（压缩包）
- `dist/mac-arm64/SecretKeyHelper.app`（未压缩的应用）

说明：`package.json` 中 `mac.identity` 为 `"-"`、`hardenedRuntime` 为 `false`，即构建时对应用做 ad-hoc 签名（签名完整有效，但未经过 Apple 开发者签名与公证）。通过浏览器下载到其他 Mac 后首次打开会提示“无法验证开发者”，右键应用图标选择“打开”即可；若仍提示“已损坏”，见[常见问题](#常见问题)。

### Windows

在 Windows 电脑上执行：

```powershell
npm install
npm run dist:win
```

产物：

- `dist/SecretKeyHelper Setup 1.0.0.exe`（NSIS 安装程序，x64）
- `dist/win-unpacked/`（未压缩的免安装目录，可直接运行其中的 `SecretKeyHelper.exe`）

NSIS 安装程序支持选择安装目录、创建桌面快捷方式和开始菜单快捷方式。

### GitHub Actions 自动打包

仓库内置工作流 [`.github/workflows/build.yml`](.github/workflows/build.yml)：

- 触发方式：在 GitHub 仓库的 Actions 页面手动运行 `Build Installers`（workflow_dispatch），或推送 `v*` 标签
- 矩阵：`macos-latest` 运行 `npm run dist:mac`，`windows-latest` 运行 `npm run dist:win`
- 产物分别上传为 Artifacts：`SecretKeyHelper-macOS`（dmg、zip）和 `SecretKeyHelper-Windows`（exe）
- 发布 Release：推送 `v*` 标签时，`release` 任务会把 dmg、zip、exe 自动上传到对应标签的 GitHub Release，任何人可直接下载（链接格式：`https://github.com/<用户名>/<仓库名>/releases/download/v1.0.0/SecretKeyHelper-1.0.0-arm64.dmg`）

发布新版本示例：

```bash
git tag v1.0.0
git push origin v1.0.0
```

如果 `release` 任务报 403 权限错误，到仓库 Settings → Actions → General → Workflow permissions 选择 “Read and write permissions” 后重新运行。

### 打包时下载超时（国内网络）

打包过程需要下载 Electron 与 electron-builder 的二进制工具，若访问 GitHub 超时，可设置镜像环境变量：

```bash
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_CUSTOM_DIR="{{ version }}"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist:mac
```

PowerShell：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_CUSTOM_DIR="{{ version }}"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist:win
```

## 安装与首次使用

### macOS

1. 双击 `SecretKeyHelper-1.0.0-arm64.dmg` 打开安装镜像
2. 将 `SecretKeyHelper` 拖入“应用程序”文件夹
3. 推出安装镜像，从“启动台”或“应用程序”打开
4. 若从其他 Mac 拷贝过来首次打开提示无法验证开发者：右键应用图标 → 打开 → 再次点击“打开”，或在“系统设置 → 隐私与安全性”中允许打开

### Windows

1. 双击 `SecretKeyHelper Setup 1.0.0.exe`
2. 在安装向导中选择安装目录，完成安装
3. 从桌面快捷方式或开始菜单启动 `SecretKeyHelper`

### 首次使用流程

1. 首次启动进入“创建主密码”界面，输入至少 8 位主密码并确认（请务必牢记，遗失无法找回）
2. 进入主界面后点击“新建”或按 `Ctrl/⌘ + N` 添加第一条记录
3. 下次打开应用时需输入主密码解锁；离开时可点击“锁定”或等待 5 分钟自动锁定

## 数据存储与安全设计

### 数据文件

`vault.json` 仅包含加密后的密文与 KDF 参数，结构如下：

```json
{
  "version": 1,
  "kdf": {
    "algo": "scrypt",
    "N": 32768,
    "r": 8,
    "p": 1,
    "salt": "<16 字节随机盐，base64>"
  },
  "cipher": {
    "algo": "aes-256-gcm",
    "iv": "<12 字节随机 IV，base64>",
    "tag": "<16 字节认证标签，base64>",
    "data": "<密文，base64>"
  }
}
```

### 加密流程

1. 主密码 + 随机 16 字节盐 → `scrypt(N=32768, r=8, p=1, keylen=32, maxmem=64MB)` → 256 位密钥
2. 明文 JSON 使用 `AES-256-GCM` 加密，每次保存生成新的 12 字节随机 IV
3. 写入采用“临时文件 + rename”的原子方式，POSIX 系统下文件权限为 `600`
4. 解锁时通过 GCM 认证标签校验主密码，校验失败不返回任何信息

### 进程与界面安全

- 主密码和派生密钥只存在于主进程内存中，锁定或退出时清零，不落盘、不发送到渲染层
- 渲染层开启 `contextIsolation` 与 `sandbox`，关闭 `nodeIntegration`，仅通过 preload 暴露白名单 IPC 接口
- 页面设置严格 CSP，禁止内联脚本与外部资源
- 禁止窗口内导航与新开窗口，外部链接交由系统浏览器打开
- 复制到剪贴板的敏感内容 30 秒后自动清除（若期间剪贴板未被替换）
- 单实例锁：避免同时打开多个实例读写同一密码库

### 注意事项

- 主密码不会被保存或上传，**遗忘主密码将无法恢复密码库数据**，只能删除 `vault.json` 重新开始
- 本应用为本地单机存储，不提供云同步、多设备同步和浏览器自动填充

## 常见问题

**Q：`npm install` 或 `npm start` 时提示下载 Electron 失败 / 超时？**

A：本机访问 GitHub Releases 受限导致。设置镜像后重新安装或手动下载：

```bash
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_CUSTOM_DIR="{{ version }}"
node node_modules/electron/install.js
```

Windows PowerShell：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_CUSTOM_DIR="{{ version }}"
node node_modules/electron/install.js
```

**Q：`npm run dist:mac` 报 `ETIMEDOUT`？**

A：打包时需要额外下载 7zip、dmgbuild 等工具，设置 `ELECTRON_BUILDER_BINARIES_MIRROR`（见[打包](#打包)一节）后重试。

**Q：在 macOS 上执行 `npm run dist:win` 失败？**

A：Windows 的 NSIS 打包工具需要在 Windows 环境运行（macOS 需额外安装 wine / Rosetta 支持）。请在 Windows 电脑上执行 `npm run dist:win`，或使用仓库内置的 GitHub Actions 工作流构建。

**Q：macOS 安装包打开时提示“无法验证开发者”或“已损坏”？**

A：安装包只做了 ad-hoc 签名，未做 Apple 开发者签名与公证。

- 提示“无法验证开发者”：右键应用 → 打开 → 再次点击“打开”，或在“系统设置 → 隐私与安全性”中允许打开。
- 提示“已损坏，无法打开”（v1.0.0 及更早版本未做 ad-hoc 签名时会出现）：并非文件真的损坏，而是下载隔离属性 + 签名不完整导致。在终端执行以下命令清除隔离属性后即可正常打开：

```bash
xattr -dr com.apple.quarantine /Applications/SecretKeyHelper.app
```

v1.0.1 起构建时已自动 ad-hoc 签名，正常情况只会提示“无法验证开发者”。

**Q：忘记主密码怎么办？**

A：无法找回。加密密钥由主密码派生且不保存，只能删除 `vault.json` 重新创建密码库（数据同时清空）。

**Q：`npm run test:ui` 会动到我真实的密码数据吗？**

A：不会。测试使用临时目录作为 `--user-data-dir`，结束后自动删除临时数据；测试会校验 `vault.json` 路径确实位于该临时目录中。
