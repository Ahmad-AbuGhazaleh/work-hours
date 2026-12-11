# Drives the Scrin.io desktop app through Windows UI Automation (same as clicking and typing in it).
#   powershell -File scrin-control.ps1 state|start|stop|task
# start/task read the task name from the SCRIN_TASK environment variable (never parsed as a parameter).
# Prints JSON: {"result": "...", "tracking": true|false, "task": "..."}
param([ValidateSet("state", "start", "stop", "task")][string]$Action = "state")
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]
$All = [System.Windows.Automation.Condition]::TrueCondition
$CT = [System.Windows.Automation.ControlType]
$Task = "$env:SCRIN_TASK".Trim()

function Out($result, $ui) {
    $o = @{ result = $result }
    if ($ui) { $o.tracking = $ui.Tracking; $o.task = $ui.Task }
    $o | ConvertTo-Json -Compress
    exit
}

# Finds Scrin.io's play/stop button and task box. Re-run after every action: React redraws them.
function Get-UI {
    $ids = @(Get-Process scrin.io -ErrorAction SilentlyContinue).Id
    if (-not $ids) { return $null }
    $wins = $AE::RootElement.FindAll($Scope::Children, $All) | Where-Object { $ids -contains $_.Current.ProcessId }
    for ($i = 0; $i -lt 6; $i++) {   # Chromium builds its accessibility tree on first request
        foreach ($w in $wins) {
            $els = $w.FindAll($Scope::Descendants, $All)
            $btn = $els | Where-Object { $_.Current.ControlType -eq $CT::Button -and $_.Current.Name -match '^(Start|Stop) tracking$' } | Select-Object -First 1
            $box = $els | Where-Object { $_.Current.Name -eq 'Task search' } | Select-Object -First 1
            if ($btn) {
                $text = ""
                if ($box) { try { $text = $box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch {} }
                return [pscustomobject]@{ Button = $btn; Box = $box; Tracking = ($btn.Current.Name -like 'Stop*'); Task = $text }
            }
        }
        Start-Sleep -Milliseconds 400
    }
    return "nobutton"
}

function Click($el) { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }

function Wait-Tracking([bool]$want) {
    for ($i = 0; $i -lt 15; $i++) { $u = Get-UI; if ($u -isnot [string] -and $u -and $u.Tracking -eq $want) { return $u }; Start-Sleep -Milliseconds 300 }
    return $u
}

function Set-Task($ui) {
    if (-not $ui.Box) { Out "nobox" $ui }
    $ui.Box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Task)
    Start-Sleep -Milliseconds 300
}

# Scrin.io closed or hidden in the tray: run its exe (a second launch just shows the running copy),
# wait until its Start button exists, then minimize it so it stays out of the way.
function Open-Scrin {
    # Where Scrin.io's installer registered its scrinio:// links. HKEY_CLASSES_ROOT covers a per-user install
    # (HKCU) and an all-users one (HKLM), wherever Scrin.io was installed.
    $cmd = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\scrinio\shell\open\command" -ErrorAction SilentlyContinue).'(default)'
    $exe = if ($cmd -match '^"([^"]+)"') { $Matches[1] } else { $null }
    if (-not $exe -or -not (Test-Path $exe)) { return $null }
    Start-Process $exe
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        $u = Get-UI
        if ($u -and $u -isnot [string]) {
            try {
                $w = [System.Windows.Automation.TreeWalker]::ControlViewWalker
                $top = $u.Button; while (($p = $w.GetParent($top)) -and -not $p.Equals($AE::RootElement)) { $top = $p }
                $top.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).SetWindowVisualState("Minimized")
            } catch {}
            return $u
        }
    }
    return $null
}

$ui = Get-UI
if (-not $ui -and $Action -eq "stop") { Out "idle" }        # not running = not tracking
if (-not $ui -and $Action -ne "state") { $ui = Open-Scrin }
if (-not $ui) { Out "nowindow" }
if ($ui -is [string]) { Out $ui }

switch ($Action) {
    "state" { Out "ok" $ui }
    "stop" {
        if (-not $ui.Tracking) { Out "idle" $ui }
        Click $ui.Button; Out "stopped" (Wait-Tracking $false)
    }
    "task" {
        # Only fill the task box; never touches a running timer.
        if ($ui.Tracking -or -not $Task -or $ui.Task -eq $Task) { Out "unchanged" $ui }
        Set-Task $ui; Out "taskset" (Get-UI)
    }
    "start" {
        if ($ui.Tracking -and (-not $Task -or $ui.Task -eq $Task)) { Out "tracking" $ui }
        if ($ui.Tracking) { Click $ui.Button; $ui = Wait-Tracking $false }   # switching task: stop first
        if ($Task -and $ui.Task -ne $Task) { Set-Task $ui; $ui = Get-UI }
        Click $ui.Button
        $u = Wait-Tracking $true
        if ($u.Tracking) { Out "started" $u } else { Out "notstarted" $u }
    }
}
