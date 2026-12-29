# 我的记事本

一个完全本地运行、带密码加密的个人记事本。数据保存在本机，不需要联网，也没有任何第三方依赖。

支持 **Windows** 和 **macOS**（内置 Node 运行时的免安装分发包，以及源码直接运行）。

> 项目的定位、目标人群、优点、安全与隐私声明以及许可信息，见 [开源声明.md](开源声明.md)。

<p align="center">
  <img src="build/icon-1024.png" width="160" alt="应用图标">
</p>

## 功能

- **大学记录**：项目经历、实习 / 工作、竞赛获奖、技能 / 证书、校园活动、其他记录（6 个子分类可折叠）；每条可填标题、单位 / 角色、起止时间、标签、简历一句话、详细记录、照片、附件。
- **生活记录**：当备忘录用；分类完全由用户自建，同样可折叠；字段为标题、日期、分类、标签、正文、照片、附件。
- **密钥与网址**：新建时先命名；列表里名称之外的值全部遮罩，一键复制 / 打开；编辑区里的值默认隐藏，点“显示”查看，30 秒后自动收回。
- **照片**：粘贴截图、拖入图片或选择文件；编辑器内缩略图预览。
- **附件**：任意类型文件，拖入或选择文件上传；加密保存，可下载、删除。
- **搜索与标签**：全库搜索（标题、正文、标签等），按标签筛选。
- **导出**：全部经历 → Markdown；简历素材 → Markdown；全部数据 → JSON 备份。
- **密码与安全**：
  - 首次打开设置一级密码 + 二级找回问题；密码经 scrypt 派生，数据用 AES-256-GCM 加密保存。
  - 每次打开需要输入密码；忘记密码可用二级问题重设。
  - 闲置 10 分钟自动锁定；手动「立即锁定」；修改密码。
  - 电脑休眠 / 挂起后后台服务自动退出并清除内存中的密钥。
- **最近删除**：记录和密钥删除后进入回收站，保留 30 天，可恢复或彻底删除。
- **其他**：深浅色主题、可直接安装为独立应用（PWA 图标）、零第三方依赖。

## 快速开始（从源码运行）

前提：安装 **Node.js 18+**（推荐 20 / 22 / 26 LTS）。

```bash
node server.mjs
```

然后浏览器打开：

```
http://127.0.0.1:7788
```

- **Windows**：先运行 `python build/fetch_runtime.py`（或保证 Node 在 PATH 中），再双击 `启动记事本.vbs`。
- **macOS**：先运行 `python3 build/fetch_runtime.py`（或保证 Node 在 PATH 中），在终端执行 `chmod +x *.command`，再双击 `启动记事本.command`。
- 也可以直接双击对应的 `.bat` / `.command` 备份或打开数据文件夹。
- 服务只监听 `127.0.0.1`，同一局域网的其他设备无法访问。

## 数据与隐私

- 所有数据都在项目文件夹的 `data/` 目录下，该目录已写入 `.gitignore`，**不会进入 Git 仓库**。
- `data/` 中包括：
  - `auth.json`：密码相关的盐值和被密码包裹的密钥（不含明文密码）
  - `entries.enc` / `secrets.enc` / `life.enc`：加密后的数据
  - `photos/`：照片原件（**未加密**）
  - `files/`：附件（加密保存）
  - `backups/`：自动快照
- **重要风险**：密码与二级答案都忘记后，数据无法恢复，没有任何后门。请妥善保管。
- 不要把含数据的 `data/` 目录提交到 Git、网盘公共空间或发给不可信的人。
- 首次设置密码时，旧的明文 `entries.json` / `secrets.json` 会被自动加密并删除（删除前会先解密比对校验）。

## 目录结构

```
.
├─ server.mjs                 本地服务（仅用 Node 内置模块）
├─ public/                    界面（HTML / CSS / JS / manifest / 图标）
├─ app-icon.ico               应用图标（Windows 多尺寸）
├─ 启动记事本.vbs             Windows 启动脚本
├─ 启动记事本.command         macOS 启动脚本
├─ 备份数据.bat / .command    备份 data 目录到桌面 zip
├─ 打开数据文件夹.bat / .command
├─ build/
│  ├─ fetch_runtime.py        下载 Windows + macOS 的 Node 运行时到 tools/
│  ├─ pack.py                 生成两个平台的分发 zip
│  ├─ gen_icon.py             重新生成图标（需要 Pillow，可选）
│  ├─ icon-1024.png
│  ├─ icon-preview.png
│  └─ win/
│     ├─ launcher.cs          Windows 启动器源码
│     └─ 打开记事本.exe       预编译启动器（带图标，首次运行自动建桌面快捷方式）
├─ README.md
├─ LICENSE
├─ .gitignore
└─ .gitattributes
```

运行时目录 `tools/` 与打包输出 `dist/` 不会进入版本库。

## 构建 Windows / macOS 分发包

```bash
# 1. 准备 Windows / macOS 的 Node 运行时到 tools/（下载约 150MB，解压后约 380MB）
python build/fetch_runtime.py        # macOS 若没有 python 命令，改用 python3

# 2. 生成两个平台的分发包
python build/pack.py                 # macOS 同上
```

输出：

```
dist/我的记事本-Windows.zip
dist/我的记事本-macOS.zip
```

- Windows 包使用带图标的 `打开记事本.exe`；macOS 包内置 Apple Silicon（arm64）与 Intel（x64）两套 Node 运行时，启动脚本自动选择。
- macOS 启动脚本首次运行可能需要：右键 → 打开（绕过未签名提示）；若提示无执行权限，在终端执行 `chmod +x *.command`。
- 如需重新编译 Windows 启动器（.NET Framework 自带的 csc 即可，无需安装 Visual Studio）：

```bat
%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /optimize+ ^
  /win32icon:app-icon.ico /r:System.Windows.Forms.dll /r:Microsoft.CSharp.dll ^
  /out:build\win\打开记事本.exe build\win\launcher.cs
```

## 技术说明

- 后端只使用 Node.js 内置模块：`node:http`、`node:crypto`、`node:fs`、`node:path` 等。
- 前端为原生 JavaScript，无框架、无构建步骤。
- 加密：scrypt 密钥派生 + AES-256-GCM；数据密钥由密码包裹，并由二级问题答案再包裹一层，用于找回时重设密码。
- 会话令牌保存在浏览器 sessionStorage 中，关闭标签页后需要重新登录；服务端会话有有效期。
- 所有脚本均不依赖外部 CDN。

## License

MIT，详见 [LICENSE](LICENSE)。
