$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  foreach($item in 'LICENSE','THIRD_PARTY_NOTICES.md','NOTICE.md','VALIDATION.md','ASSET_LICENSES.md','README.md','README.upstream.md','UPSTREAM.md','AGENT_GUIDE.md'){
    if(Test-Path $item){Copy-Item -LiteralPath $item -Destination release}
  }
  Copy-Item -LiteralPath THIRD_PARTY_NOTICES -Destination release -Recurse -Force
  Copy-Item -LiteralPath src-tauri/vendor/portable-pty/LICENSE.md -Destination release/THIRD_PARTY_NOTICES/portable-pty-LICENSE.md
  $utf8=[System.Text.UTF8Encoding]::new($false)
  $notices=(Resolve-Path -LiteralPath release/THIRD_PARTY_NOTICES.md).Path
  [IO.File]::WriteAllText($notices,([IO.File]::ReadAllText($notices).Replace('](src-tauri/vendor/portable-pty/LICENSE.md)','](THIRD_PARTY_NOTICES/portable-pty-LICENSE.md)')),$utf8)
  $proof=(Resolve-Path -LiteralPath release/VALIDATION.md).Path
  $body=[IO.File]::ReadAllText($proof)
  foreach($link in [regex]::Matches($body,'\]\(docs/agentschat/screenshots/(agent-[a-z-]+\.png)\)')){
    $img=$link.Groups[1].Value
    Copy-Item -LiteralPath (Join-Path 'docs/agentschat/screenshots' $img) -Destination 'release'
    $body=$body.Replace($link.Value,"]($img)")
  }
  [IO.File]::WriteAllText($proof,$body,$utf8)
} finally {Pop-Location}
