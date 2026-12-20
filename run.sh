#!/bin/sh
# 启动脚本（平台 FunctionWeb 契约）：工作目录是 dist 根，所以直接用相对路径。
set -eu

cd "$(dirname "$0")"
exec node server/index.js
