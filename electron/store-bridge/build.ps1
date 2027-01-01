<#
.SYNOPSIS
  Build SpeakEasyBridge.exe (.NET Framework 4.7.2) with the in-box csc.exe.

.DESCRIPTION
  No SDK, no NuGet, no project file. The bridge references:
    - Windows.winmd                  (Windows.Services.Store etc.)
    - System.Runtime.WindowsRuntime.dll  (IAsyncOperation<T>.AsTask())
  both of which ship with Windows / .NET Framework, so this builds on any
  Windows 10/11 machine with .NET Framework 4.7.2+.

  Output defaults to .\out-bridge\SpeakEasyBridge.exe, which is where the
  Electron app looks in dev (index.js: ../bridge/out-bridge/). For the
  Store package, copy the exe to resources\bridge\SpeakEasyBridge.exe.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\build.ps1
  powershell -ExecutionPolicy Bypass -File .\build.ps1 -Platform AnyCPU
#>
[CmdletBinding()]
param(
    [string]$OutDir,
    [ValidateSet('x64', 'AnyCPU', 'x86')]
    [string]$Platform = 'x64',
    [switch]$DebugBuild
)

$ErrorActionPreference = 'Stop'

if (-not $OutDir) { $OutDir = Join-Path $PSScriptRoot 'out-bridge' }
$source = Join-Path $PSScriptRoot 'Program.cs'
if (-not (Test-Path $source)) { throw "Program.cs not found next to build.ps1 ($source)" }

# --- csc.exe (64-bit framework compiler) -------------------------------------
$framework64 = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$framework32 = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
$csc = Join-Path $framework64 'csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $framework32 'csc.exe' }
if (-not (Test-Path $csc)) { throw "csc.exe not found under $env:WINDIR\Microsoft.NET" }

# --- Windows.winmd ------------------------------------------------------------
# Prefer the unified Windows.winmd (Windows SDK UnionMetadata). Windows
# itself ships split per-namespace metadata in System32\WinMetadata
# (Windows.Services.winmd, Windows.Foundation.winmd, ... with no unified
# Windows.winmd), which csc accepts just as well for this bridge.
$winmdCandidates = @(
    (Join-Path $env:WINDIR 'System32\WinMetadata\Windows.winmd')
)
$sdkRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\UnionMetadata'
if (Test-Path $sdkRoot) {
    Get-ChildItem $sdkRoot -Directory |
        Where-Object { $_.Name -match '^\d' } |
        Sort-Object Name -Descending |
        ForEach-Object { $winmdCandidates += (Join-Path $_.FullName 'Windows.winmd') }
}
$winmd = $winmdCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($winmd) {
    $winmdRefs = @($winmd)
} else {
    $winMetadata = Join-Path $env:WINDIR 'System32\WinMetadata'
    $winmdRefs = @('Windows.Services.winmd', 'Windows.Foundation.winmd') |
        ForEach-Object { Join-Path $winMetadata $_ } |
        Where-Object { Test-Path $_ }
    if ($winmdRefs.Count -lt 2) {
        throw "No Windows.winmd and no split WinMetadata found (looked in: $($winmdCandidates -join ', '); $winMetadata)"
    }
}

# --- WinRT interop assemblies --------------------------------------------------
$winRt = Join-Path $framework64 'System.Runtime.WindowsRuntime.dll'
if (-not (Test-Path $winRt)) { $winRt = Join-Path $framework32 'System.Runtime.WindowsRuntime.dll' }
if (-not (Test-Path $winRt)) { throw "System.Runtime.WindowsRuntime.dll not found in the framework directory" }

$references = @($winmdRefs) + @($winRt, 'System.dll', 'System.Core.dll')
# The winmd references the System.Runtime facade (CS0012 without it);
# it ships in the framework directory alongside the WinRT interop dlls.
foreach ($facade in 'System.Runtime.dll', 'System.Runtime.InteropServices.WindowsRuntime.dll') {
    $path = Join-Path (Split-Path $winRt) $facade
    if (Test-Path $path) { $references += $path }
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$outExe = Join-Path $OutDir 'SpeakEasyBridge.exe'

$cscArgs = @(
    '/nologo',
    '/target:exe',
    "/platform:$Platform",
    # No /langversion: the in-box Framework csc.exe is the C# 5 compiler,
    # and Program.cs is deliberately C# 5-compatible so it builds anywhere.
    $(if ($DebugBuild) { '/debug:full'; '/optimize-' } else { '/optimize+' }),
    "/out:$outExe"
)
foreach ($ref in $references) { $cscArgs += "/reference:$ref" }
$cscArgs += $source

Write-Host "csc:    $csc"
Write-Host "winmd:  $($winmdRefs -join ', ')"
Write-Host "out:    $outExe"
& $csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

$size = (Get-Item $outExe).Length
Write-Host "Built SpeakEasyBridge.exe ($size bytes, $Platform)"
