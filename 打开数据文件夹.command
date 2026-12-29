#!/bin/bash
# 打开数据文件夹（数据都在这里，复制走就是完整备份）
cd "$(dirname "$0")" || exit 1
mkdir -p data
open data
