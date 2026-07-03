$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$assetRoot = Join-Path $root "android\app\src\main\assets\www"

New-Item -ItemType Directory -Force -Path $assetRoot | Out-Null
Copy-Item -Force (Join-Path $root "index.html") (Join-Path $assetRoot "index.html")
Copy-Item -Force (Join-Path $root "styles.css") (Join-Path $assetRoot "styles.css")
Copy-Item -Force (Join-Path $root "app.js") (Join-Path $assetRoot "app.js")
Copy-Item -Force (Join-Path $root "manifest.webmanifest") (Join-Path $assetRoot "manifest.webmanifest")
Copy-Item -Force (Join-Path $root "sw.js") (Join-Path $assetRoot "sw.js")

$assetDir = Join-Path $assetRoot "assets"
New-Item -ItemType Directory -Force -Path $assetDir | Out-Null
Copy-Item -Force (Join-Path $root "assets\icon.svg") (Join-Path $assetDir "icon.svg")

Write-Host "Android assets synced to $assetRoot"
