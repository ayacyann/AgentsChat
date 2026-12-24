$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  foreach($item in 'LICENSE','THIRD_PARTY_NOTICES.md','NOTICE.md','VALIDATION.md','ASSET_LICENSES.md','README.md','README.upstream.md','UPSTREAM.md','AGENT_GUIDE.md','PROJECT_GUIDE.md'){
    if(Test-Path $item){Copy-Item -LiteralPath $item -Destination release}
  }
  Copy-Item -LiteralPath THIRD_PARTY_NOTICES -Destination release -Recurse -Force
  Copy-Item -LiteralPath src-tauri/vendor/portable-pty/LICENSE.md -Destination release/THIRD_PARTY_NOTICES/portable-pty-LICENSE.md
  Copy-Item -LiteralPath 'src-tauri/agentschat-icons/character-source.png' -Destination 'release/AgentsChat.png'
  Copy-Item -LiteralPath 'src-tauri/agentschat-icons/icon.ico' -Destination 'release/AgentsChat.ico'
  $utf8=[System.Text.UTF8Encoding]::new($false)
  $notices=(Resolve-Path -LiteralPath release/THIRD_PARTY_NOTICES.md).Path
  [IO.File]::WriteAllText($notices,([IO.File]::ReadAllText($notices).Replace('](src-tauri/vendor/portable-pty/LICENSE.md)','](THIRD_PARTY_NOTICES/portable-pty-LICENSE.md)')),$utf8)
  New-Item -ItemType Directory -Force -Path 'release/skills/agentschat-planner' | Out-Null
  Copy-Item -LiteralPath 'skills/agentschat-planner/SKILL.md' -Destination 'release/skills/agentschat-planner/SKILL.md'
  New-Item -ItemType Directory -Force -Path 'release/examples/parallel-math' | Out-Null
  foreach($file in 'addition.md','scaling.md','arithmetic.test.mjs'){
    $sample=Join-Path 'examples/parallel-math' $file
    Copy-Item -LiteralPath $sample -Destination (Join-Path 'release' $sample)
  }
  foreach($name in 'README.md','PROJECT_GUIDE.md','AGENT_GUIDE.md','VALIDATION.md','ASSET_LICENSES.md'){
    $proof=(Resolve-Path -LiteralPath (Join-Path 'release' $name)).Path
    $body=[IO.File]::ReadAllText($proof)
    $body=$body.Replace('](src-tauri/agentschat-icons/character-source.png)','](AgentsChat.png)').Replace('](src-tauri/agentschat-icons/icon.ico)','](AgentsChat.ico)')
    foreach($link in [regex]::Matches($body,'\]\(docs/agentschat/screenshots/((?:agent|project)-[a-z-]+\.png)\)')){
      $img=$link.Groups[1].Value
      Copy-Item -LiteralPath (Join-Path 'docs/agentschat/screenshots' $img) -Destination 'release'
      $body=$body.Replace($link.Value,"]($img)")
    }
    [IO.File]::WriteAllText($proof,$body,$utf8)
  }
} finally {Pop-Location}
