$ErrorActionPreference = 'Stop'
$secret = Read-Host 'Paste your Gitee token' -AsSecureString
if ($secret.Length -eq 0) { exit 1 }
$env:GITEE_ACCESS_TOKEN = [System.Net.NetworkCredential]::new('', $secret).Password
try {
    node -e "const u=new URL('https://gitee.com/api/v5/repos/openkylin/community');u.searchParams.set('access_token',process.env.GITEE_ACCESS_TOKEN);fetch(u,{redirect:'error',signal:AbortSignal.timeout(15000)}).then(async r=>{if(!r.ok){console.error('Gitee API HTTP '+r.status);process.exitCode=1;return;}const j=await r.json();if(j.full_name!=='openkylin/community'){console.error('Unexpected Gitee response');process.exitCode=1;return;}console.log('Gitee API verified: '+j.full_name);}).catch(()=>{console.error('Gitee API connection failed');process.exitCode=1;})"
    if ($LASTEXITCODE -ne 0) { exit 1 }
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
    node "$PSScriptRoot\..\risk-cli\demo\serve.mjs" --open
    exit $LASTEXITCODE
} finally {
    Remove-Item Env:GITEE_ACCESS_TOKEN -ErrorAction SilentlyContinue
    $secret.Dispose()
}
