# -*- coding: utf-8 -*-
"""
打包脚本：生成 Windows / macOS 两个「解压即用」的 zip。

用法（在项目根目录执行）：
    python build/fetch_runtime.py   # 首次构建前，下载 Node 运行时到 tools/
    python build/pack.py

输出：
    dist/我的记事本-Windows.zip
    dist/我的记事本-macOS.zip

注意：
    · 打包只包含程序文件和空的 data 目录，不会包含本机的记录、密钥、照片。
    · macOS 包内含 arm64 与 x64 两种 Node 运行时，启动脚本会自动选择。
    · 需要的运行时文件：tools/node.exe、tools/node-arm64、tools/node-x64。
"""
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DIST = os.path.join(ROOT, 'dist')
NAME = '我的记事本'

COMMON_FILES = ['server.mjs', 'app-icon.ico']
EXEC_SUFFIX = ('.command', '.sh')


def iter_public():
    base = os.path.join(ROOT, 'public')
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames.sort()
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            arc = os.path.join('public', os.path.relpath(full, base)).replace('\\', '/')
            yield full, arc


def add_file(zf, src, arc, mode):
    if not os.path.isfile(src):
        raise FileNotFoundError(src)
    info = zipfile.ZipInfo.from_file(src, arc)
    info.create_system = 3  # 标记为 Unix，macOS 解压时才会采用权限位
    info.date_time = (2026, 1, 1, 0, 0, 0)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = mode << 16
    with open(src, 'rb') as f:
        data = f.read()
    # shell 脚本必须用 LF，Windows 上的 Git 可能把它改成 CRLF
    if arc.endswith(EXEC_SUFFIX):
        data = data.replace(b'\r\n', b'\n')
    zf.writestr(info, data)


def add_dir(zf, arc):
    info = zipfile.ZipInfo(arc + '/')
    info.create_system = 3
    info.date_time = (2026, 1, 1, 0, 0, 0)
    info.external_attr = (0o40755 << 16) | 0x10
    zf.writestr(info, b'')


def add_empty_data(zf):
    """数据目录留空（只放占位文件），每个使用者的记录从零开始"""
    add_dir(zf, f'{NAME}/data')
    add_dir(zf, f'{NAME}/data/photos')
    add_dir(zf, f'{NAME}/data/files')
    for d in ('photos', 'files'):
        info = zipfile.ZipInfo(f'{NAME}/data/{d}/.keep')
        info.create_system = 3
        info.date_time = (2026, 1, 1, 0, 0, 0)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        zf.writestr(info, b'')


def build_windows():
    out = os.path.join(DIST, f'{NAME}-Windows.zip')
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        add_dir(zf, NAME)
        for fn in COMMON_FILES:
            add_file(zf, os.path.join(ROOT, fn), f'{NAME}/{fn}', 0o100644)
        # Windows 客户端启动器（图标已内嵌，首次运行会自动创建桌面快捷方式）
        add_file(zf, os.path.join(HERE, 'win', '打开记事本.exe'), f'{NAME}/打开记事本.exe', 0o100755)
        for full, arc in iter_public():
            add_file(zf, full, f'{NAME}/{arc}', 0o100644)
        add_file(zf, os.path.join(ROOT, 'tools', 'node.exe'), f'{NAME}/tools/node.exe', 0o100755)
        add_empty_data(zf)
    return out


def build_mac():
    out = os.path.join(DIST, f'{NAME}-macOS.zip')
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        add_dir(zf, NAME)
        for fn in COMMON_FILES:
            add_file(zf, os.path.join(ROOT, fn), f'{NAME}/{fn}', 0o100644)
        # macOS 启动器在源码根目录，打包时改名为更直白的名字
        add_file(zf, os.path.join(ROOT, '启动记事本.command'), f'{NAME}/双击打开记事本.command', 0o100755)
        for full, arc in iter_public():
            add_file(zf, full, f'{NAME}/{arc}', 0o100644)
        for arch in ('arm64', 'x64'):
            src = os.path.join(ROOT, 'tools', f'node-{arch}')
            add_file(zf, src, f'{NAME}/tools/node-{arch}', 0o100755)
        add_empty_data(zf)
    return out


def main():
    os.makedirs(DIST, exist_ok=True)
    missing = []
    for p in ['server.mjs', 'app-icon.ico', '启动记事本.command',
              'build/win/打开记事本.exe',
              'tools/node.exe', 'tools/node-arm64', 'tools/node-x64']:
        if not os.path.exists(os.path.join(ROOT, p)):
            missing.append(p)
    if missing:
        print('缺少这些文件，先补齐再打包：')
        for m in missing:
            print('  -', m)
        print('\n提示：先运行 python build/fetch_runtime.py 下载 Node 运行时。')
        return 1

    w = build_windows()
    print('已生成', os.path.basename(w), '%.1f MB' % (os.path.getsize(w) / 1024 / 1024))
    m = build_mac()
    print('已生成', os.path.basename(m), '%.1f MB' % (os.path.getsize(m) / 1024 / 1024))
    print('\n两个包都不包含 data 目录，可以放心分发。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
