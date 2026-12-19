<#
.SYNOPSIS
  Invokes Sonar's Tirion CLI for a bounded Night Shift maintenance session on CORTEX.
  Requires Tirion CLI installed (`tirion` on PATH). See https://tirioncode.com
#>
param(
  [string]$Prompt = "Review nightshift/tirion/rules.md, run backend pytest and secret scan, triage any failures or code-quality issues, and append findings to nightshift/reports/MORNING_REPORT.md without bypassing any CORTEX policy checks."
)

if (-not (Get-Command tirion -ErrorAction SilentlyContinue)) {
  Write-Error "Tirion CLI is not installed. Install it on Windows with:"
  Write-Host '$installer = (iwr -UseBasicParsing -ErrorAction Stop "https://raw.githubusercontent.com/tirioncode/tirion/main/install.ps1").Content; & ([scriptblock]::Create([string] $installer))'
  exit 1
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Push-Location $RepoRoot
try {
  Write-Host "Starting Tirion Night Shift session in $RepoRoot"
  tirion $Prompt
} finally {
  Pop-Location
}
