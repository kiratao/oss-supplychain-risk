$ErrorActionPreference = 'Stop'
$secret = Read-Host 'Paste your new GitHub token' -AsSecureString
if ($secret.Length -eq 0) { exit 1 }

$listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    $state = Invoke-RestMethod 'http://127.0.0.1:4173/api/ready' -TimeoutSec 5
    $serverProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($state.app -ne 'oss-risk-workbench' -or $state.running -or
        $serverProcess.Name -ne 'node.exe' -or $serverProcess.CommandLine -notmatch 'serve\.mjs') {
        throw 'Port 4173 is occupied or the demo is running a scan.'
    }
    Stop-Process -Id $serverProcess.ProcessId
    Wait-Process -Id $serverProcess.ProcessId -ErrorAction SilentlyContinue
}

$env:GITHUB_TOKEN = [System.Net.NetworkCredential]::new('', $secret).Password
try {
    node "$PSScriptRoot\..\risk-cli\demo\serve.mjs"
    exit $LASTEXITCODE
} finally {
    Remove-Item Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
    $secret.Dispose()
}
