#!/bin/bash
# 我的记事本 · macOS 启动脚本
# 双击运行：后台起本地服务 → 等服务就绪 → 用默认浏览器打开
cd "$(dirname "$0")" || exit 1
DIR="$PWD"
DATA="$DIR/data"
mkdir -p "$DATA"
LOG="$DATA/启动日志.txt"

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG"
}

alert() {
  osascript -e "display alert \"我的记事本\" message \"$1\" as warning" >/dev/null 2>&1
  echo "$1"
}

log "----- 双击启动 -----"

if [ ! -f "$DIR/server.mjs" ]; then
  alert "没找到 server.mjs，请确认整个文件夹是完整的。"
  exit 1
fi

# 按 CPU 架构选择自带的 Node
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then
  NODE="$DIR/tools/node-arm64"
else
  NODE="$DIR/tools/node-x64"
fi
if [ ! -x "$NODE" ]; then
  chmod +x "$NODE" 2>/dev/null
fi
if [ ! -x "$NODE" ]; then
  # 退而求其次：系统里装过 Node 也能用
  NODE="$(command -v node)"
fi
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  alert "找不到可用的 Node 运行时，请确认 tools 目录完整。"
  exit 1
fi
log "使用 node：$NODE"

PORTFILE="$DATA/.port"

# 服务已经在跑：直接打开页面
if [ -f "$PORTFILE" ]; then
  P="$(tr -d '\r\n' < "$PORTFILE" 2>/dev/null)"
  if [ -n "$P" ] && curl -fsS --max-time 2 "http://127.0.0.1:$P/api/ping" >/dev/null 2>&1; then
    log "服务已在运行，端口 $P"
    open "http://127.0.0.1:$P/"
    exit 0
  fi
fi

nohup "$NODE" "$DIR/server.mjs" >> "$DATA/控制台输出.log" 2>&1 &
log "已启动服务进程，等待就绪..."

for _ in $(seq 1 75); do
  sleep 0.2
  if [ -f "$PORTFILE" ]; then
    P="$(tr -d '\r\n' < "$PORTFILE" 2>/dev/null)"
    if [ -n "$P" ] && curl -fsS --max-time 2 "http://127.0.0.1:$P/api/ping" >/dev/null 2>&1; then
      log "服务就绪，端口 $P，打开浏览器"
      open "http://127.0.0.1:$P/"
      exit 0
    fi
  fi
done

log "启动失败：15 秒内服务没有就绪"
alert "服务没有启动成功。请查看 data/运行日志.txt 和 data/启动日志.txt。"
exit 1
