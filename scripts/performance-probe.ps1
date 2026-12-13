param([Parameter(Mandatory=$true)][int]$AppPid)
$ErrorActionPreference='Stop'
$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId)
$ids = [Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($AppPid)
do {
    $count = $ids.Count
    foreach ($p in $all) {
        if ($ids.Contains([int]$p.ParentProcessId)) { [void]$ids.Add([int]$p.ProcessId) }
    }
} while ($ids.Count -ne $count)
$rows = @(foreach ($p in (Get-Process -Id @($ids) -ErrorAction SilentlyContinue)) {
    try {
        [pscustomobject]@{pid=$p.Id;name=$p.ProcessName;start=$p.StartTime.ToUniversalTime().Ticks.ToString();workingSet=$p.WorkingSet64;privateBytes=$p.PrivateMemorySize64;cpuSeconds=$p.TotalProcessorTime.TotalSeconds}
    } catch { continue }
})
if (!($rows | Where-Object {$_.pid -eq $AppPid})) {throw 'App process missing from sample'}
[pscustomobject]@{timestamp=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();logicalProcessors=[Environment]::ProcessorCount;processes=$rows} | ConvertTo-Json -Depth 4 -Compress
