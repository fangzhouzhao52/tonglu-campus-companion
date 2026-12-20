#!/bin/sh
# 构建脚本（平台 FunctionWeb 契约）。
# 零依赖：不执行 npm install，只把后端代码和 package.json 放进 dist/。
# 注意：只清理 dist/server，保留前端 vite 产物（如果同一次构建里先生成了 dist/ 页面）。
set -eu

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
DIST_DIR="$ROOT_DIR/dist"
SRC_SERVER="$ROOT_DIR/server"
DIST_SERVER="$DIST_DIR/server"

echo "[build] root: $ROOT_DIR"
echo "[build] 清理旧的 $DIST_SERVER"
rm -rf "$DIST_SERVER"
mkdir -p "$DIST_DIR"

echo "[build] 拷贝 server/"
cp -R "$SRC_SERVER" "$DIST_SERVER"

echo "[build] 拷贝 package.json"
cp "$ROOT_DIR/package.json" "$DIST_DIR/package.json"

echo "[build] 拷贝启动脚本到产物根"
cp "$ROOT_DIR/run.sh" "$DIST_DIR/run.sh"
chmod +x "$DIST_DIR/run.sh"

if [ ! -f "$DIST_SERVER/index.js" ]; then
  echo "[build] 错误：缺少 dist/server/index.js" >&2
  exit 1
fi

# 不要在产物里带测试与本地数据目录
rm -rf "$DIST_SERVER/test" "$DIST_SERVER/data"

echo "[build] 完成：dist/server/index.js"
