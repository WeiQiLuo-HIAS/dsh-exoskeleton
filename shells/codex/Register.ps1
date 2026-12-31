[CmdletBinding()]
param([string]$CodexPath, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
if (-not $CodexPath) {
  $found = Get-Command -Name codex.exe -ErrorAction SilentlyContinue
  $CodexPath = if ($found) { $found.Source } else { Join-Path $env:USERPROFILE '.codex/plugins/.plugin-appserver/codex.exe' }
}
if (-not (Test-Path -LiteralPath $CodexPath -PathType Leaf)) { throw 'Missing Codex CLI.' }
$node = (Get-Command -Name node.exe).Source
$entry = Join-Path $PSScriptRoot 'index.mjs'
if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) { throw 'Missing index.mjs.' }
# Windows PowerShell 5.1 strips nested quotes when invoking native programs.
$nodeMajor = & $node -p 'parseInt(process.versions.node,10)'
if ($LASTEXITCODE -ne 0 -or [int]$nodeMajor -lt 24) { throw 'Node.js >=24 required.' }
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$codexConfigPath = Join-Path $codexHome 'config.toml'
function Get-CodexConfigExoState {
  param([string]$ConfigPath)
  $state = [pscustomobject]@{ PluginEnabled = $false; DirectMcpConfigured = $false }
  if (-not $ConfigPath -or -not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) { return $state }
  $section = ''
  foreach ($rawLine in Get-Content -LiteralPath $ConfigPath -Encoding UTF8) {
    $line = ($rawLine -replace '#.*$', '').Trim()
    if (-not $line) { continue }
    if ($line -match '^\[(.+)\]$') {
      $section = $Matches[1].Trim()
      if ($section -eq 'mcp_servers.exo_codex') { $state.DirectMcpConfigured = $true }
      continue
    }
    if ($section -match '^plugins\.(?:"exoskeleton-codex(?:@[^"]+)?"|''exoskeleton-codex(?:@[^'']+)?''|exoskeleton-codex)$' -and
        $line -match '^enabled\s*=\s*true\s*$') {
      $state.PluginEnabled = $true
    }
  }
  return $state
}
$configState = Get-CodexConfigExoState -ConfigPath $codexConfigPath
if ($configState.PluginEnabled -and $configState.DirectMcpConfigured) {
  Write-Warning 'Detected both enabled exoskeleton-codex plugin and duplicate [mcp_servers.exo_codex] in config.toml. Remove [mcp_servers.exo_codex] to prevent duplicate exo_codex MCP processes.'
}
function Get-ExoCodexEntry {
  # The native CLI emits UTF-8 even if this PowerShell was launched without a console.
  $priorEncoding = [Console]::OutputEncoding
  try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $rows = & $CodexPath mcp list --json
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read the configured MCP list. Configuration preserved.' }
  } finally {
    [Console]::OutputEncoding = $priorEncoding
  }
  $config = ConvertFrom-Json -InputObject ($rows -join [Environment]::NewLine)
  return @($config | Where-Object { $_.name -eq 'exo_codex' })
}
$items = @(Get-ExoCodexEntry)
if ($items.Count -eq 0) {
  if ($configState.PluginEnabled) {
    Write-Warning 'exoskeleton-codex plugin is already enabled in config.toml; skipping duplicate [mcp_servers.exo_codex] registration.'
    $version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    $bundleEntry = [IO.Path]::GetFullPath((Join-Path $codexHome "plugins/cache/exoskeleton-local/exoskeleton-codex/$version/index.mjs"))
    [pscustomobject]@{ Server = 'exo_codex'; Enabled = $true; Transport = 'stdio'; Entry = $bundleEntry; Source = 'plugin'; SkippedDuplicateMcp = $true }
    return
  }
  if ($CheckOnly) { throw 'No exo_codex entry. No settings changed.' }
  & $CodexPath mcp add exo_codex -- $node $entry | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Failed to register exo_codex.' }
  $items = @(Get-ExoCodexEntry)
}
if ($items.Count -ne 1) { throw 'Expected one exo_codex registration. Check your MCP settings.' }
$cfg = $items[0]
$transport = $cfg.transport
if (-not $cfg.enabled -or $transport.type -ne 'stdio' -or @($transport.args).Count -ne 1) {
  throw 'Existing exo_codex registration is disabled or incompatible. Preserved without replacement.'
}
$mode = 'direct'
$actual = [IO.Path]::GetFullPath($transport.args[0])
if ($actual -ne $entry -or $transport.command -ne $node) {
  # Match only the same build in the official local marketplace cache.
  $version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
  $bundle = [IO.Path]::GetFullPath((Join-Path $codexHome "plugins/cache/exoskeleton-local/exoskeleton-codex/$version"))
  if ($actual -ne (Join-Path $bundle 'index.mjs') -or $transport.command -notin @('node', $node) -or
      -not $transport.cwd -or [IO.Path]::GetFullPath($transport.cwd) -ne $bundle) {
    throw 'Existing exo_codex registration is disabled or points elsewhere. Preserved without replacement.'
  }
  foreach ($name in @('plugin.json','mcp.json','adapter.mjs','daily.mjs','room-actions.mjs','runtime.mjs','diagnostics.mjs','client.mjs','index.mjs','hooks/hooks.json','hooks/direction.mjs')) {
    if ((Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $name)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $bundle $name)).Hash) {
      throw "Installed plugin differs in $name. Preserved without replacement."
    }
  }
  $mode = 'plugin'
}
[pscustomobject]@{ Server = 'exo_codex'; Enabled = $true; Transport = 'stdio'; Entry = $actual; Source = $mode }
