$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$cacheDir = Join-Path $root ".toolcache"
$sdkRoot = if ($env:SILIU_ANDROID_SDK) { $env:SILIU_ANDROID_SDK } else { "D:\android-sdk-siliu" }
$gradleRoot = if ($env:SILIU_GRADLE_HOME) { $env:SILIU_GRADLE_HOME } else { Join-Path $root ".gradle-local" }
$cmdlineZip = Join-Path $cacheDir "commandlinetools-win.zip"
$gradleZip = Join-Path $cacheDir "gradle-8.10.2-bin.zip"
$cmdlineUrl = "https://dl.google.com/android/repository/commandlinetools-win-14742923_latest.zip"
$gradleUrl = "https://services.gradle.org/distributions/gradle-8.10.2-bin.zip"

New-Item -ItemType Directory -Force -Path $cacheDir, $sdkRoot, $gradleRoot | Out-Null

if (-not (Test-Path (Join-Path $sdkRoot "cmdline-tools\latest\bin\sdkmanager.bat"))) {
  if (-not (Test-Path $cmdlineZip)) {
    Write-Host "Downloading Android command-line tools..."
    Invoke-WebRequest -Uri $cmdlineUrl -OutFile $cmdlineZip
  }

  $extractDir = Join-Path $cacheDir "cmdline-tools-extract"
  Remove-Item -Recurse -Force $extractDir -ErrorAction SilentlyContinue
  Expand-Archive -Force $cmdlineZip $extractDir
  $latestDir = Join-Path $sdkRoot "cmdline-tools\latest"
  New-Item -ItemType Directory -Force -Path $latestDir | Out-Null
  Copy-Item -Recurse -Force (Join-Path $extractDir "cmdline-tools\*") $latestDir
}

$sdkmanager = Join-Path $sdkRoot "cmdline-tools\latest\bin\sdkmanager.bat"
Write-Host "Accepting Android SDK licenses..."
1..20 | ForEach-Object { "y" } | & $sdkmanager --sdk_root=$sdkRoot --licenses | Out-Host

Write-Host "Installing Android SDK packages..."
& $sdkmanager --sdk_root=$sdkRoot "platform-tools" "platforms;android-35" "build-tools;35.0.0"

if (-not (Test-Path (Join-Path $gradleRoot "gradle-8.10.2\bin\gradle.bat"))) {
  if (-not (Test-Path $gradleZip)) {
    Write-Host "Downloading Gradle..."
    Invoke-WebRequest -Uri $gradleUrl -OutFile $gradleZip
  }

  Expand-Archive -Force $gradleZip $gradleRoot
}

Write-Host "Android SDK: $sdkRoot"
Write-Host "Gradle: $(Join-Path $gradleRoot 'gradle-8.10.2\bin\gradle.bat')"
