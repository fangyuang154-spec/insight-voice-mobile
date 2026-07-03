$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$androidRoot = Join-Path $root "android"

& (Join-Path $PSScriptRoot "sync-android-assets.ps1")

$sdkRoot = $env:ANDROID_HOME
if ([string]::IsNullOrWhiteSpace($sdkRoot)) {
  $sdkRoot = $env:ANDROID_SDK_ROOT
}
if ([string]::IsNullOrWhiteSpace($sdkRoot) -and $env:SILIU_ANDROID_SDK) {
  $sdkRoot = $env:SILIU_ANDROID_SDK
}
if ([string]::IsNullOrWhiteSpace($sdkRoot)) {
  $asciiSdk = "D:\android-sdk-siliu"
  if (Test-Path $asciiSdk) {
    $sdkRoot = $asciiSdk
  }
}
if ([string]::IsNullOrWhiteSpace($sdkRoot)) {
  $localSdk = Join-Path $root ".android-sdk"
  if (Test-Path $localSdk) {
    $sdkRoot = $localSdk
  }
}

if ([string]::IsNullOrWhiteSpace($sdkRoot) -or -not (Test-Path $sdkRoot)) {
  throw "Android SDK not found. Install Android Studio or command-line tools, then set ANDROID_HOME to the SDK directory."
}

$localProperties = Join-Path $androidRoot "local.properties"
$sdkForProperties = $sdkRoot.Replace("\", "/")
Set-Content -Encoding ASCII -Path $localProperties -Value "sdk.dir=$sdkForProperties"

$gradle = Get-Command gradle -ErrorAction SilentlyContinue
$localGradleRoot = if ($env:SILIU_GRADLE_HOME) { $env:SILIU_GRADLE_HOME } else { Join-Path $root ".gradle-local" }
$localGradle = Join-Path $localGradleRoot "gradle-8.10.2\bin\gradle.bat"
if ($gradle) {
  Push-Location $androidRoot
  try {
    & $gradle.Source ":app:assembleDebug"
  } finally {
    Pop-Location
  }
} elseif (Test-Path $localGradle) {
  Push-Location $androidRoot
  try {
    & $localGradle ":app:assembleDebug"
  } finally {
    Pop-Location
  }
} else {
  throw "Gradle not found. Run .\scripts\install-android-toolchain.ps1, or open the android folder in Android Studio."
}

$apk = Join-Path $androidRoot "app\build\outputs\apk\debug\app-debug.apk"
if (Test-Path $apk) {
  Write-Host "APK built: $apk"
} else {
  throw "Build completed without producing app-debug.apk."
}
