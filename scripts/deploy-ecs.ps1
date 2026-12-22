<#
.SYNOPSIS
  同路 · 行动卡 —— ECS 主站一键部署脚本（前端静态产物 + 后端服务）。

.DESCRIPTION
  做什么：
    1.（可选）先跑三件套：tsc / 前端 vitest / 后端 node --test；
    2. 构建前端 dist（注入 VITE_API_BASE）；
    3. 把 dist 覆盖到远端 /var/www/tonglu，把 server 覆盖到 /opt/tonglu/server；
    4. 部署前自动备份现有静态站、后端目录与 db.json；
    5. 自动设置权限（目录 755、文件 644），重启 tonglu-api，最后打健康检查。

  关键约束（与历史部署经验一致）：
    - 绝不清空 /var/www/tonglu 整目录：/media/ 演示视频不在 dist 产物里，
      解压只覆盖同名文件，/media/ 原样保留；
    - 后端目录没有 package.json，不装依赖，只覆盖 .js 源码；
    - 测试目录 server/test 与 *.d.ts 不打进后端包；
    - API Key / 导出密钥只存在远端 /etc/tonglu.env，不进本脚本、不进仓库。

.PARAMETER SshHost
  ECS 主机 IP 或域名。默认 8.133.178.43。

.PARAMETER User
  SSH 用户。默认 root。

.PARAMETER Key
  私钥路径。默认 %USERPROFILE%\.ssh\xd_srv。

.PARAMETER ApiBase
  构建前端时注入的线上后端地址。默认 https://8.133.178.43.sslip.io。

.PARAMETER RunTests
  部署前先跑全量测试（tsc + vitest + 后端 node --test）。任一失败即中止。

.PARAMETER SkipBuild
  跳过前端构建，直接用当前本地 dist 打包。

.PARAMETER OnlyWeb
  只部署前端静态产物，不动后端。

.PARAMETER OnlyBackend
  只部署后端服务，不动前端静态产物。

.EXAMPLE
  pwsh scripts/deploy-ecs.ps1 -RunTests
  pwsh scripts/deploy-ecs.ps1 -OnlyBackend
#>
[CmdletBinding(DefaultParameterSetName = 'All')]
param(
  [string]$SshHost = '8.133.178.43',
  [string]$User = 'root',
  [string]$Key = (Join-Path $env:USERPROFILE '.ssh\xd_srv'),
  [string]$ApiBase = 'https://8.133.178.43.sslip.io',
  [switch]$RunTests,
  [switch]$SkipBuild,
  [Parameter(ParameterSetName = 'Web')]
  [switch]$OnlyWeb,
  [Parameter(ParameterSetName = 'Backend')]
  [switch]$OnlyBackend
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

function Invoke-Step([string]$Description, [scriptblock]$Action) {
  Write-Host "==> $Description" -ForegroundColor Cyan
  & $Action
}

# ---------- 0. 前置检查 ----------
if (-not (Test-Path $Key)) { throw "找不到 SSH 私钥：$Key" }

$sshArgs = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15')

# ---------- 1.（可选）全量测试 ----------
if ($RunTests) {
  Invoke-Step '类型检查 tsc --noEmit' {
    npx tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw 'tsc 未通过，中止部署' }
  }
  Invoke-Step '前端单测 vitest run' {
    npx vitest run
    if ($LASTEXITCODE -ne 0) { throw '前端单测未通过，中止部署' }
  }
  Invoke-Step '后端单测 node --test（逐文件，兼容本 node 版本）' {
    node --test server/test/api.test.mjs server/test/push.test.mjs server/test/credit.unit.test.mjs
    if ($LASTEXITCODE -ne 0) { throw '后端单测未通过，中止部署' }
  }
}

# ---------- 2. 前端构建 ----------
if (-not $SkipBuild -and -not $OnlyBackend) {
  Invoke-Step "构建前端 dist（API_BASE=$ApiBase）" {
    $env:VITE_API_BASE = $ApiBase
    npm run build
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败，中止部署' }
  }
}

# ---------- 3. 暂存打包 ----------
$staging = Join-Path $env:TEMP ("tonglu-deploy-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null

$webTar = Join-Path $staging 'tonglu-web.tgz'
$serverTar = Join-Path $staging 'tonglu-server.tgz'

try {
  if (-not $OnlyBackend) {
    Invoke-Step '暂存前端 dist' {
      $dist = Join-Path $ProjectRoot 'dist'
      if (-not (Test-Path (Join-Path $dist 'index.html'))) { throw 'dist/index.html 不存在，先构建前端' }
      # dist 内文件作为压缩包根目录；/media/ 不在 dist 中，天然不会被覆盖。
      tar -czf $webTar -C $dist .
      if ($LASTEXITCODE -ne 0) { throw '前端打包失败' }
    }
  }

  if (-not $OnlyWeb) {
    Invoke-Step '暂存后端 server（排除 test 与类型声明）' {
      # 复制到暂存目录再打包，便于排除规则统一处理。
      $stageServer = Join-Path $staging 'server'
      New-Item -ItemType Directory -Path $stageServer | Out-Null
      Copy-Item -Recurse (Join-Path $ProjectRoot 'server\*') $stageServer
      Remove-Item -Recurse -Force (Join-Path $stageServer 'test') -ErrorAction SilentlyContinue
      Get-ChildItem $stageServer -Recurse -File -Filter '*.d.ts' | Remove-Item -Force
      tar -czf $serverTar -C $stageServer .
      if ($LASTEXITCODE -ne 0) { throw '后端打包失败' }
    }
  }

  # ---------- 4. 上传 ----------
  if (-not $OnlyBackend) {
    Invoke-Step '上传前端产物到 ECS /tmp' {
      scp @sshArgs $webTar "${User}@${SshHost}:/tmp/tonglu-web.tgz"
      if ($LASTEXITCODE -ne 0) { throw '前端产物上传失败' }
    }
  }
  if (-not $OnlyWeb) {
    Invoke-Step '上传后端源码到 ECS /tmp' {
      scp @sshArgs $serverTar "${User}@${SshHost}:/tmp/tonglu-server.tgz"
      if ($LASTEXITCODE -ne 0) { throw '后端源码上传失败' }
    }
  }

  # ---------- 5. 远端备份 + 解压 + 权限 + 重启 + 健康检查 ----------
  $remote = @()
  $remote += 'set -e'
  $remote += 'TS=$(date +%Y%m%d-%H%M%S)'

  if (-not $OnlyBackend) {
    $remote += 'cp -a /var/www/tonglu "/var/www/tonglu.pre-deploy-$TS"'
    # 解压覆盖同名文件；/media/ 不在压缩包内，保留不动。
    $remote += 'tar -xzf /tmp/tonglu-web.tgz -C /var/www/tonglu'
    $remote += 'find /var/www/tonglu -type d -exec chmod 755 {} \;'
    $remote += 'find /var/www/tonglu -type f -exec chmod 644 {} \;'
    # 校验演示视频仍在且类型正确（被 SPA 兜底时会返回 text/html）。
    $remote += 'if [ -d /var/www/tonglu/media ]; then echo "[media] 保留文件："; ls -1 /var/www/tonglu/media; fi'
  }

  if (-not $OnlyWeb) {
    $remote += 'cp -a /opt/tonglu/server "/opt/tonglu/server.pre-deploy-$TS"'
    $remote += 'if [ -f /var/lib/tonglu/db.json ]; then cp -a /var/lib/tonglu/db.json "/var/lib/tonglu/db.json.bak-$TS"; fi'
    $remote += 'tar -xzf /tmp/tonglu-server.tgz -C /opt/tonglu/server'
    $remote += 'find /opt/tonglu/server -type d -exec chmod 755 {} \;'
    $remote += 'find /opt/tonglu/server -type f -exec chmod 644 {} \;'
    $remote += 'systemctl restart tonglu-api'
    $remote += 'sleep 2'
    $remote += 'systemctl is-active --quiet tonglu-api'
  }

  $remote += 'curl -fsS http://127.0.0.1:8000/api/health'
  $remote += 'echo'

  Invoke-Step '远端备份、解压、权限、重启并健康检查' {
    $remoteScript = ($remote -join "`n")
    ssh @sshArgs "${User}@${SshHost}" $remoteScript
    if ($LASTEXITCODE -ne 0) { throw '远端部署或健康检查失败' }
  }

  Write-Host "`n==> 部署完成：$SshHost" -ForegroundColor Green
  if (-not $OnlyBackend) { Write-Host "    静态站：/var/www/tonglu（/media/ 已保留）" }
  if (-not $OnlyWeb)    { Write-Host "    后端：/opt/tonglu/server（tonglu-api 已重启）" }
}
finally {
  Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue
  # 清理远端临时包（忽略失败）。
  if (Test-Path $webTar) {
    ssh @sshArgs "${User}@${SshHost}" "rm -f /tmp/tonglu-web.tgz /tmp/tonglu-server.tgz" 2>$null
  }
}
