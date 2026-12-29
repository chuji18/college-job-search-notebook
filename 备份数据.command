#!/bin/bash
# 我的记事本 · 备份数据（生成 zip 到桌面）
cd "$(dirname "$0")" || exit 1
STAMP="$(date '+%Y%m%d-%H%M')"
DEST="$HOME/Desktop/记事本备份-$STAMP.zip"
if ditto -c -k --keepParent "data" "$DEST" 2>/dev/null; then
  open -R "$DEST"
else
  osascript -e 'display alert "备份失败" message "请确认 data 目录存在。" as warning'
fi
