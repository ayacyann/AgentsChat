# Hide only the EXE we just spawned with an isolated QA profile. Never search by window title.
param([int]$ChildId)
$ErrorActionPreference="Stop"
Add-Type -Namespace QA -Name Window -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr hWnd,int command);'
for($attempt=0;$attempt -lt 140;$attempt++){
  $app=Get-Process -Id $ChildId -ErrorAction Stop
  if ($app.ProcessName -notin @("AgentLab","AgentsChat")){exit 1}
  if ($app.MainWindowHandle -ne [IntPtr]::Zero){
    [void][QA.Window]::ShowWindowAsync($app.MainWindowHandle,0)
    exit 0
  }
  Start-Sleep -Milliseconds 50
}
exit 1
