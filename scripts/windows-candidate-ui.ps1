# This script drives only the disposable GitHub Actions runner.
param([Parameter(Mandatory)] [string] $FixturePath)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or !$env:RUNNER_TEMP) { throw 'A disposable GitHub Actions runner is required.' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms,System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class CandidatePointer {
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}
"@

function Wait-For([string] $label, [scriptblock] $find) {
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        try {
            $value = & $find
            if ($value) { return $value }
        } catch {
            $errorType = $_.Exception
            while ($errorType.InnerException) { $errorType = $errorType.InnerException }
            if ($errorType -isnot [Windows.Automation.ElementNotAvailableException] -and
                !($errorType -is [System.Runtime.InteropServices.COMException] -and
                  $errorType.HResult -eq -2147418113)) { throw }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for $label"
}

function Get-WindowElements {
    if ($appProcess.HasExited) { throw 'The installed app exited during the UI check.' }
    $root = [Windows.Automation.AutomationElement]::FromHandle($windowHandle)
    $root.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
}

function Find-Element($kind, [string] $pattern) {
    if ($kind -eq 'id') {
        $root = [Windows.Automation.AutomationElement]::FromHandle($windowHandle)
        $condition = New-Object Windows.Automation.PropertyCondition(
            ([Windows.Automation.AutomationElement]::AutomationIdProperty), $pattern)
        return $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
    }
    $all = @(Get-WindowElements)
    $fallback = $null
    foreach ($element in $all) {
        if ($kind -eq 'name' -and $element.Current.Name -match $pattern) {
            $action = $null
            if ($element.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$action)) { return $element }
            if (!$fallback) { $fallback = $element }
        }
    }
    return $fallback
}

function Find-PreviewClose {
    $all = @(Get-WindowElements)
    for ($i = $all.Count - 1; $i -ge 0; $i--) {
        $element = $all[$i]
        if ($element.Current.Name -eq 'Close' -and !$element.Current.IsOffscreen) { return $element }
    }
}

function Invoke-Element($element) {
    $scroll = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scroll)) {
        $scroll.ScrollIntoView()
    }
    $action = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$action)) {
        $action.Invoke()
        return
    }
    $selection = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selection)) {
        $selection.Select()
        return
    }
    $expand = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expand)) {
        $expand.Expand()
        return
    }
    Click-Element $element
}

function Click-Element($element) {
    $scroll = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scroll)) {
        $scroll.ScrollIntoView()
    }
    # TextBlock descendants of a clickable WinUI ListViewItem can have a
    # bounding rectangle without being given a clickable point by UIA.
    try {
        $point = $element.GetClickablePoint()
        $x = $point.X
        $y = $point.Y
    } catch {
        if ($_.Exception.InnerException -isnot [System.Windows.Automation.NoClickablePointException] -and
            $_.Exception -isnot [System.Windows.Automation.NoClickablePointException]) { throw }
        $rect = $element.Current.BoundingRectangle
        if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0) { throw }
        $x = $rect.Left + $rect.Width / 2
        $y = $rect.Top + $rect.Height / 2
    }
    if (![CandidatePointer]::SetCursorPos([int]$x, [int]$y)) { throw 'Could not position the test-runner pointer.' }
    [CandidatePointer]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    [CandidatePointer]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
}

function Open-Sidebar {
    $null = Wait-For 'open sidebar' {
        $newChat = Find-Element id NewChatButton
        if ($newChat -and !$newChat.Current.IsOffscreen) { return $true }
        $toggle = Find-Element name '^Show sidebar$'
        if ($toggle -and !$toggle.Current.IsOffscreen) { Invoke-Element $toggle }
    }
}

function Open-FixtureHistory {
    Open-Sidebar
    $row = Wait-For 'visible history row' {
        $item = Find-Element name '^Fixture history$'
        if ($item -and !$item.Current.IsOffscreen) { $item }
    }
    Click-Element $row
    $null = Wait-For 'fixture transcript' { Find-Element name '^Earlier fixture message 34' }
}

function Save-Window([string] $name) {
    $rect = $window.Current.BoundingRectangle
    if ($rect.Width -le 0 -or $rect.Height -le 0) { throw 'No drawable candidate window.' }
    $bitmap = New-Object Drawing.Bitmap([int]$rect.Width, [int]$rect.Height)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen([int]$rect.X, [int]$rect.Y, 0, 0, $bitmap.Size)
        $bitmap.Save((Join-Path $env:RUNNER_TEMP $name), [Drawing.Imaging.ImageFormat]::Png)
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}

function Test-VisionCard([string] $screenshot) {
    Invoke-Element (Wait-For 'vision tool card' { Find-Element name 'Analyze image' })
    $null = Wait-For 'rendered vision heading' { Find-Element name '^Image overview$' }
    $null = Wait-For 'rendered vision paragraph' { Find-Element name '^One synthetic pixel\.$' }
    Invoke-Element (Wait-For 'full question disclosure' { Find-Element name '^Show full question$' })
    $null = Wait-For 'expanded question ending' { Find-Element name 'End of question\.' }
    Invoke-Element (Wait-For 'copy full question' { Find-Element name '^Copy question$' })
    $null = Wait-For 'exact vision question in clipboard' {
        $copied = (Get-Clipboard -Raw -TextFormatType UnicodeText) -replace [char]13, ''
        if ($copied -ceq $fixture.question) { $true }
    }
    Save-Window $screenshot
    Invoke-Element (Wait-For 'vision image link' { Find-Element name '^vision sample\.png$' })
    # The title bar also exposes a Close button before the dialog opens.
    # MediaView adds its size caption only after decoding the image.
    $null = Wait-For 'decoded vision image' { Find-Element name '^vision sample\.png . [0-9]+' }
    Save-Window ($screenshot -replace '\.png$', '-preview.png')
    [Windows.Forms.SendKeys]::SendWait('{ESC}')
    $null = Wait-For 'dismissed image dialog' {
        if (!(Find-Element name '^vision sample\.png . [0-9]+')) { Find-Element id Input }
    }
    Write-Output "Verified Vision analysis, question and image preview ($screenshot)."
}

function Test-HighlightPixels($editor) {
    $rect = $editor.Current.BoundingRectangle
    if ($rect.Width -le 0 -or $rect.Height -le 0) { return $false }
    $bitmap = New-Object Drawing.Bitmap([int]$rect.Width, [int]$rect.Height)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen([int]$rect.X, [int]$rect.Y, 0, 0, $bitmap.Size)
        for ($y = 0; $y -lt $bitmap.Height; $y += 2) {
            for ($x = 0; $x -lt $bitmap.Width; $x += 2) {
                $pixel = $bitmap.GetPixel($x, $y)
                if ($pixel.R -eq 105 -and $pixel.G -eq 76 -and $pixel.B -eq 25) { return $true }
            }
        }
        return $false
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}

$fixture = Wait-For 'local fixture' {
    if (Test-Path $FixturePath) { Get-Content $FixturePath -Raw -Encoding UTF8 | ConvertFrom-Json }
}
$package = Get-AppxPackage -Name Frange.App
if (!$package) { throw 'Candidate is absent.' }
$vault = New-Object 'Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime'
$credential = New-Object 'Windows.Security.Credentials.PasswordCredential,Windows.Security.Credentials,ContentType=WindowsRuntime'
$credential.Resource = 'HermesCompanion'
$credential.UserName = "http://127.0.0.1:$($fixture.port)"
$credential.Password = $fixture.token
$vault.Add($credential)
try {
    Start-Process explorer.exe "shell:AppsFolder\$($package.PackageFamilyName)!App"
    $appProcess = Wait-For 'candidate process' { Get-Process Hermes -ErrorAction SilentlyContinue | Select-Object -First 1 }
    $window = Wait-For 'candidate UI Automation window' {
        $appProcess.Refresh()
        $handle = $appProcess.MainWindowHandle
        if ($handle -ne [IntPtr]::Zero) {
            try { [Windows.Automation.AutomationElement]::FromHandle($handle) }
            catch [System.ArgumentException] { }
        } else {
            $condition = New-Object Windows.Automation.PropertyCondition(
                ([Windows.Automation.AutomationElement]::ProcessIdProperty), $appProcess.Id)
            [Windows.Automation.AutomationElement]::RootElement.FindFirst(
                [Windows.Automation.TreeScope]::Children, $condition)
        }
    }
    $windowHandle = [IntPtr]$window.Current.NativeWindowHandle
    Open-FixtureHistory
    Write-Output 'Opened the synthetic conversation in the installed app.'
    $input = Wait-For 'composer' { Find-Element id Input }
    $input.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('Synthetic reasoning test')
    Invoke-Element (Wait-For 'send button' { Find-Element id SendMessageButton })
    $work = Wait-For 'live work fold' { Find-Element name '^Worked|^Using tools' }
    Invoke-Element $work
    $linkName = 'scene script\.ts.*:2'
    $link = Wait-For 'streamed quoted file link' { Find-Element name $linkName }
    $linkScroll = $null
    if ($link.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern, [ref]$linkScroll)) { $linkScroll.ScrollIntoView() }
    $scroller = Find-Element id Scroller
    $scrollPattern = $null
    if ($scroller) { $null = $scroller.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern, [ref]$scrollPattern) }
    $position = if ($scrollPattern) { $scrollPattern.Current.VerticalScrollPercent }
    $beforeLinkTop = $link.Current.BoundingRectangle.Top
    Click-Element $link
    Write-Output 'Clicked the streamed quoted path.'
    $mark = Wait-For 'highlighted fixture line' { Find-Element id FilePreviewHighlight }
    if ($mark.Current.Name -notmatch '^\s*2\s+fixture target line$') {
        throw "The highlighted line was '$($mark.Current.Name)'."
    }
    $null = Wait-For 'visible line highlight' { if (Test-HighlightPixels $mark) { $true } }
    Save-Window 'candidate-line-2.png'
    Write-Output 'Verified the native preview and line 2 highlight.'
    Invoke-Element (Wait-For 'close preview' { Find-PreviewClose })
    if ($scrollPattern -and [Math]::Abs($scrollPattern.Current.VerticalScrollPercent - $position) -gt 0.1) {
        throw 'Closing the viewer moved the transcript.'
    }
    if (!$scrollPattern) {
        $restored = Wait-For 'visible transcript link after closing' { Find-Element name $linkName }
        if ([Math]::Abs($restored.Current.BoundingRectangle.Top - $beforeLinkTop) -gt 2) {
            throw 'Closing the viewer moved the transcript link.'
        }
    }
    Write-Output 'Closing the preview preserved the transcript scroll position.'
    Invoke-Element (Wait-For 'image card' { Find-Element name 'Generate image' })
    Invoke-Element (Wait-For 'full prompt disclosure' { Find-Element name '^Show full prompt$' })
    $null = Wait-For 'expanded prompt ending' { Find-Element name 'End of prompt\.' }
    Invoke-Element (Wait-For 'copy full prompt' { Find-Element name '^Copy prompt$' })
    $null = Wait-For 'exact clipboard contents' {
        $copied = (Get-Clipboard -Raw -TextFormatType UnicodeText) -replace [char]13, ''
        if ($copied -ceq $fixture.prompt) { $true }
    }
    Save-Window 'candidate-expanded-prompt.png'
    Write-Output 'Native Windows preview highlighted line 2 and copied the complete tool prompt.'
    Test-VisionCard 'candidate-vision-live.png'
    Open-Sidebar
    Invoke-Element (Wait-For 'new chat' { Find-Element id NewChatButton })
    Open-FixtureHistory
    Write-Output 'Reopened the synthetic conversation from history.'
    Invoke-Element (Wait-For 'stored work fold' { Find-Element name '^(Thought|Worked|Used)\b' })
    Click-Element (Wait-For 'stored quoted file link' { Find-Element name $linkName })
    $null = Wait-For 'reopened highlighted contents' { Find-Element id FilePreviewHighlight }
    Save-Window 'candidate-reopened-history.png'
    Invoke-Element (Wait-For 'close reopened file preview' { Find-PreviewClose })
    Test-VisionCard 'candidate-vision-history.png'
    Write-Output 'Verified the formatted Vision result, full question and image link during streaming and after reopening history.'
} catch {
    if ($window) { try { Save-Window 'candidate-ui-failure.png' } catch { } }
    throw
} finally {
    if ($appProcess) { Stop-Process -Id $appProcess.Id -ErrorAction SilentlyContinue }
    $vault.Remove($credential)
}
