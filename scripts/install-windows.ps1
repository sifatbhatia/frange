<#
  Installs Interfrange from the signed package next to this script.
    Right-click > Run with PowerShell   (it asks for administrator rights once, to trust the certificate)

  The package is signed with a development certificate (Interfrange.cer). Trusting it lets Windows install this one
  package; it is not a general-purpose certificate. A store or public release would use a real code-signing one.
#>
param(
  [string]$Package = (Get-ChildItem -Path $PSScriptRoot -Filter 'Interfrange-*.msix' | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName),
  [string]$Certificate = (Join-Path $PSScriptRoot 'Interfrange.cer')
)

$ErrorActionPreference = 'Stop'

if (-not $Package -or -not (Test-Path $Package)) { throw "No Interfrange-*.msix found next to this script." }
if (-not (Test-Path $Certificate)) { throw "Interfrange.cer not found next to this script." }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host 'Asking for administrator rights to trust the certificate...'
  Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Package', "`"$Package`"", '-Certificate', "`"$Certificate`""
  exit
}

Write-Host "Trusting $Certificate"
Import-Certificate -FilePath $Certificate -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

Write-Host "Installing $Package"
Add-AppxPackage -Path $Package -ForceApplicationShutdown

Write-Host ''
Write-Host 'Interfrange is installed. Start it from the Start menu.'
Write-Host 'It starts its own bridge on this PC; Hermes needs to be installed and on your PATH.'
Read-Host 'Press Enter to close'
