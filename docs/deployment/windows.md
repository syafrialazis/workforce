# Windows Server installation

Use an organization-maintained Windows Server release compatible with Node 26 and the native dependencies. The development results on Windows x64 do not certify a server version.

1. Use a private release directory such as `C:\Workforce\releases\v1`. Reserve `C:\WorkforceData\evidence` and, for SQLite, `C:\WorkforceData\db` on local NTFS. Keep IIS content separate.
2. Create a dedicated non-administrator service identity. Review inherited NTFS permissions. Give the identity read and execute on release files and Modify on the required data directories and runtime cache. Limit configuration access to the operator and service. The IIS application pool needs no database or evidence permissions.
3. Follow [installation](README.md) from PowerShell. Verify the absolute Node path with `Get-Command node.exe`. Check the production build and native SQLite, password and PDF dependencies for the selected platform.
4. Use an approved process supervisor capable of running a console program as a [Windows service](https://learn.microsoft.com/en-us/windows/win32/services/service-programs). Workforce does not ship a service wrapper. Set the working directory to the release root, executable to the absolute node.exe path and arguments to `node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3000`. Supply protected runtime settings, automatic startup, graceful stop and bounded restart on failure. Keep secrets out of command arguments.
5. Configure [IIS or the site gateway](reverse-proxy.md). Check that the process runs after sign-out and an approved reboot, with one listener and the intended service identity. Restrict and rotate service logs. Complete [site acceptance](../security/deployment-checklist.md).

## Verify shutdown

During [clean installation testing](installation-acceptance.md#windows-observations), Ctrl+C through the test terminal left the server running. In a maintenance window, drain requests and stop the service through its supervisor. Confirm the Node process exits and releases the port within the site's shutdown budget. Start the service again and verify a single listener, login and protected data access. Investigate any need for forced termination before accepting the service configuration.

### If the application is still running

Forced termination can interrupt uploads, writes and reports. First stop new traffic, wait for active work to finish and use the supervisor's stop command or Ctrl+C in the original terminal. Wait for the normal shutdown period. Check that the supervisor will not immediately restart the process.

If the listener persists, run the following in PowerShell on the application host. Set the **Node backend port** to match the startup command. Never use the HTTPS proxy port or database port. The example handles the loopback `next start` and `next dev` commands documented here. If the address, process or command differs, stop and inspect the service configuration.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $backendPort = 3000
    $listeners = @(Get-NetTCPConnection -State Listen |
        Where-Object { $_.LocalPort -eq $backendPort })
    if (!$listeners.Count) { Write-Output 'Port already released.'; return }
    $owners = @($listeners.OwningProcess | Sort-Object -Unique)
    if ($owners.Count -ne 1 -or ($listeners | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' })) {
        throw 'Expected one loopback process. Check the configured backend.'
    }
    $server = Get-Process -Id $owners[0]
    $started = $server.StartTime
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($server.Id)"
    if ($server.ProcessName -ne 'node' -or $info.CommandLine -notmatch 'next[\\/]dist[\\/]bin[\\/]next(\.js)?"?\s+(start|dev)\b') {
        throw 'Cannot verify a Next.js server. No process stopped.'
    }
    $info | Format-List ProcessId, ParentProcessId, CreationDate, ExecutablePath, CommandLine | Out-Host
    $answer = Read-Host 'Verify the Workforce launch command, port and start time. Type the matching PID to terminate or press Enter to cancel'
    if ($answer -ne [string]$server.Id) { return }
    $current = Get-Process -Id $server.Id
    $active = Get-NetTCPConnection -State Listen | Where-Object {
        $_.LocalPort -eq $backendPort -and $_.OwningProcess -eq $server.Id
    }
    if (!$active -or $current.StartTime -ne $started) { throw 'Listener changed. Check again.' }
    Stop-Process -InputObject $current -Force
    if (!$current.WaitForExit(10000)) { throw 'Process exit unconfirmed.' }
    if (Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq $backendPort }) {
        throw 'Port still occupied. Check supervisor restart settings.'
    }
    Write-Output 'Process exited and backend port released.'
}
```

Confirm the PID against the original terminal or supervisor before typing it. If you cannot distinguish this instance from another Next.js application, cancel. Never stop every Node process. Keep command-line details private. For permissions and parameters see Microsoft's [listener lookup](https://learn.microsoft.com/en-us/powershell/module/nettcpip/get-nettcpconnection) and [process termination](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/stop-process) references.

After a forced stop, check recent logs and reconcile any interrupted submissions or evidence uploads before retrying. Start one instance through the normal supervisor, restore its restart policy and verify sign-in and affected records before reopening traffic.
