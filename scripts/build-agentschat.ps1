$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  if(Test-Path .dev/cargo/bin/cargo.exe){
    $env:CARGO_HOME="$PWD\.dev\cargo"
    $env:RUSTUP_HOME="$PWD\.dev\rust"
    $env:Path="$env:CARGO_HOME\bin;$env:Path"
  }
  $env:CARGO_PROFILE_RELEASE_OPT_LEVEL='1'
  $env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS='32'
  $env:CARGO_BUILD_JOBS='6'
  npm run tauri -- build --no-bundle
  if($LASTEXITCODE){throw 'Desktop build failed'}
  New-Item -ItemType Directory -Force release | Out-Null
  Copy-Item -LiteralPath src-tauri/target/release/AgentsChat.exe -Destination release/AgentsChat.exe
  & (Join-Path $PSScriptRoot "copy-agentschat-docs.ps1")
  (Get-FileHash release/AgentsChat.exe -Algorithm SHA256).Hash+'  AgentsChat.exe' | Set-Content release/SHA256.txt -Encoding ascii
} finally {Pop-Location}
