#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
准备构建所需的 Node.js 运行时（Windows + macOS）。

用法（在项目根目录执行）：
    python build/fetch_runtime.py
    python build/fetch_runtime.py --force

下载到 tools/：
    tools/node.exe      Windows x64
    tools/node-arm64    macOS Apple Silicon
    tools/node-x64      macOS Intel

运行时文件较大（约 380MB），不会放进 Git 仓库；
打包前运行一次即可，两个平台的可分发 zip 都由 build/pack.py 生成。
"""
import argparse
import os
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

NODE_VERSION = 'v26.15.0'
MIRRORS = [
    'https://nodejs.org/dist',
    'https://npmmirror.com/mirrors/node',
]

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, 'tools')

# (目标文件名, 归档平台名, 归档类型, 归档内路径后缀)
TARGETS = [
    ('node.exe', 'win-x64', 'zip', 'node.exe'),
    ('node-arm64', 'darwin-arm64', 'tar.gz', 'bin/node'),
    ('node-x64', 'darwin-x64', 'tar.gz', 'bin/node'),
]


def download(url, dest, timeout=60):
    req = urllib.request.Request(
        url, headers={'User-Agent': 'mynotepad-fetch-runtime/1.0'}
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(dest, 'wb') as out:
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)


def fetch_one(dest_name, platform, kind, suffix, force=False):
    dest = os.path.join(TOOLS, dest_name)
    if os.path.exists(dest) and not force:
        print(f'已存在，跳过：tools/{dest_name} ({os.path.getsize(dest) / 1024 / 1024:.1f} MB)')
        return

    archive = f'node-{NODE_VERSION}-{platform}.{kind}'
    print(f'下载 {archive} ...')
    tmp_fd, tmp_path = tempfile.mkstemp(suffix='.' + kind)
    os.close(tmp_fd)
    try:
        ok = False
        last_err = None
        for mirror in MIRRORS:
            url = f'{mirror}/{NODE_VERSION}/{archive}'
            try:
                download(url, tmp_path)
                ok = True
                print(f'  来源：{mirror}')
                break
            except Exception as e:  # noqa: BLE001
                last_err = e
                print(f'  失败（{mirror}）：{e}')
        if not ok:
            raise RuntimeError(f'下载失败：{last_err}')

        member_name = f'node-{NODE_VERSION}-{platform}/{suffix}'
        if kind == 'zip':
            with zipfile.ZipFile(tmp_path) as zf:
                with zf.open(member_name) as src, open(dest, 'wb') as out:
                    out.write(src.read())
        else:
            with tarfile.open(tmp_path, 'r:gz') as tf:
                member = tf.getmember(member_name)
                src = tf.extractfile(member)
                if src is None:
                    raise RuntimeError(f'归档里没有 {member_name}')
                with src, open(dest, 'wb') as out:
                    out.write(src.read())

        if os.name != 'nt':
            os.chmod(dest, 0o755)
        print(f'  完成：tools/{dest_name} ({os.path.getsize(dest) / 1024 / 1024:.1f} MB)')
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def main():
    parser = argparse.ArgumentParser(description='下载构建所需的 Node.js 运行时')
    parser.add_argument('--force', action='store_true', help='即使文件已存在也重新下载')
    args = parser.parse_args()

    os.makedirs(TOOLS, exist_ok=True)
    try:
        for name, platform, kind, suffix in TARGETS:
            fetch_one(name, platform, kind, suffix, force=args.force)
    except Exception as e:  # noqa: BLE001
        print('下载运行时失败：', e)
        print('可以手动从 https://nodejs.org/dist/ 下载对应版本，')
        print('把 win-x64 的 node.exe 和两个 darwin 的 bin/node 放到 tools/ 下，')
        print('分别命名为 node.exe、node-arm64、node-x64。')
        return 1
    print('运行时准备完成。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
