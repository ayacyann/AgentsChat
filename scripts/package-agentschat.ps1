$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  $release=(Resolve-Path -LiteralPath 'release').Path
  $app=Get-Item -LiteralPath (Join-Path $release 'AgentsChat.exe')
  $version=(Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
  if($version -notmatch '^\d+\.\d+\.\d+$' -or $app.VersionInfo.FileVersion -ne $version) {throw 'Build the matching EXE before packaging.'}
  $hash=(Get-FileHash -LiteralPath $app.FullName -Algorithm SHA256).Hash
  if ((Get-Content -Raw -LiteralPath release/SHA256.txt).Trim() -ne "$hash  AgentsChat.exe"){throw 'Build artifact changed after hashing'}
  & (Join-Path $PSScriptRoot 'copy-agentschat-docs.ps1')
  $files=@('AgentsChat.exe','AgentsChat.ico','AgentsChat.png','LICENSE','THIRD_PARTY_NOTICES.md','NOTICE.md','VALIDATION.md','ASSET_LICENSES.md','README.md','README.upstream.md','UPSTREAM.md','AGENT_GUIDE.md','PROJECT_GUIDE.md','skills/agentschat-planner/SKILL.md','SHA256.txt')
  # Confirm the Windows build contains every supplied ICO payload, even on incremental builds.
  $ico=[IO.File]::ReadAllBytes((Join-Path $release 'AgentsChat.ico'))
  $count=[BitConverter]::ToUInt16($ico,4)
  if([BitConverter]::ToUInt32($ico,0) -ne 65536 -or $count -lt 1){throw 'Invalid application icon'}
  $encoding=[Text.Encoding]::GetEncoding(28591)
  $image=$encoding.GetString([IO.File]::ReadAllBytes($app.FullName))
  foreach($i in 0..($count-1)){
    $entry=6+16*$i
    $length=[BitConverter]::ToUInt32($ico,($entry+8))
    $offset=[BitConverter]::ToUInt32($ico,($entry+12))
    if(!$length -or !$image.Contains($encoding.GetString($ico,$offset,$length))){throw "EXE missing icon entry $i. Rebuild the desktop application."}
  }
  $image=$null
  foreach($item in 'addition.md','scaling.md','arithmetic.test.mjs'){$files+='examples/parallel-math/'+$item}
  foreach($name in 'project-overview','project-home','project-web','project-promoted','project-protected','project-recovery','project-live','project-heartbeat','project-room-flow','project-saved-flow','project-diagnosis','project-order','agent-agy','project-permissions','project-board','project-theme','project-light','project-editor','project-solo','project-native','project-members','project-channels','project-sorted','project-ordered','agent-install','agent-remove','agent-avatars','agent-empty','agent-catalog','agent-google','agent-verified','agent-workbuddy','agent-pair-google','agent-pair','gpt-reference','families','preview','portraits-large','portraits-art'){
    if(Test-Path -LiteralPath "release/$name.png"){$files+="$name.png"}
  }
  $files+=Get-ChildItem -LiteralPath release/THIRD_PARTY_NOTICES -File | Where-Object {$_.Name -match 'LICENSE|^provider-quota\.md$'} | ForEach-Object {'THIRD_PARTY_NOTICES/'+$_.Name}
  foreach($name in 'README.md','AGENT_GUIDE.md','PROJECT_GUIDE.md','NOTICE.md','VALIDATION.md','ASSET_LICENSES.md','THIRD_PARTY_NOTICES.md'){
    $body=Get-Content -LiteralPath (Join-Path $release $name) -Raw
    foreach($link in [regex]::Matches($body,'\]\(((?!https?://|#)[^)]+)\)')){
      if($link.Groups[1].Value -notin $files){throw "Missing file in $name - $($link.Groups[1].Value)"}
    }
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $target=Join-Path $PWD.Path "AgentsChat-$version-Windows-x64.zip"
  $stream=[IO.File]::Open($target,[IO.FileMode]::Create,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  try {
    $zip=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create,$true)
    try {
      foreach($item in $files){
        $path=Join-Path $release $item
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$path,$item,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
      }
    }finally{$zip.Dispose()}
  }finally{$stream.Dispose()}
  $bundle=[IO.Compression.ZipFile]::OpenRead($target)
  try {
    if ($bundle.Entries.Count -ne $files.Count){throw 'Archive file count mismatch'}
    foreach($name in $files){
      $reader=$bundle.GetEntry($name).Open()
      try {
        $digest=(Get-FileHash -InputStream $reader -Algorithm SHA256).Hash
        if($digest -ne (Get-FileHash -LiteralPath (Join-Path $release $name) -Algorithm SHA256).Hash) {throw "Bad ZIP entry $name"}
      }finally{$reader.Dispose()}
    }
  }finally{$bundle.Dispose()}
  $record=Get-FileHash -LiteralPath $target -Algorithm SHA256
  ($record.Hash+'  '+[IO.Path]::GetFileName($target)) | Set-Content -LiteralPath ($target+'.sha256') -Encoding ascii
  Write-Output "Verified $($files.Count) files in $target"
  Write-Output "EXE $hash"
  Write-Output "ZIP $($record.Hash)"
} finally {Pop-Location}
