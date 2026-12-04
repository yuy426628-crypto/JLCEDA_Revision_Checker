#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$Ffmpeg,
    [string]$Output = (Join-Path $PSScriptRoot '原理图改版检查演示.mp4')
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Add-Type -AssemblyName System.Drawing
$outputFile = [IO.Path]::GetFullPath($Output)
$outputDir = [IO.Path]::GetDirectoryName($outputFile)
$encodedFile = Join-Path $outputDir ('.jlceda-' + [guid]::NewGuid().ToString('N') + '.mp4')
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N')))
$timeline = [Collections.Generic.List[string]]::new()
$fonts = @{}
foreach ($size in 19, 23, 27, 38) {
    $fonts[$size] = [Drawing.Font]::new('Microsoft YaHei UI', $size, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
}
function Write-Frame($Title, $Subtitle, [string[]]$Lines, $Seconds, $DiagramPath) {
    $bitmap = [Drawing.Bitmap]::new(1440, 810)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.Clear([Drawing.Color]::FromArgb(247,248,247))
        $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $graphics.FillRectangle([Drawing.Brushes]::Teal, 0, 0, 13, 810)
        $graphics.DrawString($Title, $fonts[38], [Drawing.Brushes]::Black, 54, 44)
        $graphics.DrawString($Subtitle, $fonts[23], [Drawing.Brushes]::DarkSlateGray, 56, 113)
        $graphics.FillRectangle([Drawing.Brushes]::White, 54, 182, 1332, 555)
        if ($DiagramPath) {
            $schematic = [Drawing.Image]::FromFile((Resolve-Path -LiteralPath $DiagramPath))
            try {
                $crop = [Drawing.Rectangle]::new(395, 470, 580, 300)
                $display = [Drawing.Rectangle]::new(198, 190, 1044, 540)
                $graphics.DrawImage($schematic, $display, $crop, [Drawing.GraphicsUnit]::Pixel)
            } finally { $schematic.Dispose() }
        }
        $y = 205
        foreach ($line in $Lines) {
            $rect = [Drawing.RectangleF]::new(82, $y, 1276, 300)
            $height = [Math]::Ceiling($graphics.MeasureString($line, $fonts[23], 1276).Height) + 8
            if ($y + $height -gt 727) { throw "Text overflow in $Title" }
            $ink = if ($line -match '^(结论|> node|已达到的目标|证据不足|额外改动)') { [Drawing.Brushes]::Teal } else { [Drawing.Brushes]::Black }
            $graphics.DrawString($line, $fonts[23], $ink, $rect)
            $y += $height
        }
        $graphics.DrawString('嘉立创 EDA 原理图改版检查器     /     工具生态赛道', $fonts[19], [Drawing.Brushes]::DarkSlateGray, 56, 757)
        $elapsed = [int](($timeline | Where-Object { $_.StartsWith('duration ') } | ForEach-Object { [int]$_.Substring(9) } | Measure-Object -Sum).Sum)
        $timecode = [TimeSpan]::FromSeconds($elapsed).ToString('mm\:ss')
        $graphics.DrawString($timecode, $fonts[19], [Drawing.Brushes]::DarkSlateGray, 1320, 757)
        $image = 'frame-{0:D3}.png' -f $timeline.Count
        $bitmap.Save((Join-Path $work $image), [Drawing.Imaging.ImageFormat]::Png)
        $timeline.Add("file '$image'")
        $timeline.Add("duration $Seconds")
    } finally {
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    $readback = Get-Content evidence/repeat-read.json -Raw -Encoding utf8 | ConvertFrom-Json
    $lines = @('场景：工程师按要求改了一个电阻，需要同时确认其他引脚有没有误接。', '',
        '输入：两个完整的嘉立创 EDA 工程，以及一个 JSON 改版目标。',
        '接口实测：在嘉立创 EDA 专业版重新打开 A、B，按位号读取实例的 Value。')
    foreach ($record in $readback) {
        $part = $record.readback
        $lines += "  $($part.page)  /  $($part.designator)  /  $($part.rawValue)     图元 $($part.primitiveId)"
    }
    Write-Frame '核对一次原理图改版' '从真实工程、改版要求到逐项检查报告' $lines 6
    Write-Frame '基准工程中的 OUT 测试点' '编辑器导出的 P1 图页局部。R1 与 R2 的中点和 TP1 通过同名 OUT 网络连接。' @() 6 'evidence/divider/base/schematic.png'
    $cases = @(
        @{ folder='value'; title='仅修改 R1 阻值'; goal='r1-22k'; code=0 },
        @{ folder='miswire'; title='改值时误接一只引脚'; goal='r1-22k'; code=1 },
        @{ folder='move'; title='移动图元，保持电气连接'; goal='unchanged'; code=0 },
        @{ folder='missing-input'; title='输入缺失时的报告'; goal='unchanged'; code=2 },
        @{ folder='changed'; title='把 C1 从 100 nF 改为 1 µF'; goal='c1-1uf'; code=0; capacitor=$true }
    )
    foreach ($case in $cases) {
        $before = 'examples/divider/base'
        $after = "examples/divider/$($case.folder)"
        if ($case.capacitor) {
            $before = 'examples/capacitor/base'
            $after = 'examples/capacitor/changed'
            $capacitor = Get-Content evidence/capacitor/readback.json -Raw -Encoding utf8 | ConvertFrom-Json
            $original, $changed = $capacitor.reads
            if ($original.component.designator -ne 'C1' -or $original.component.primitiveId -ne $changed.component.primitiveId) {
                throw 'C1 readbacks do not identify the same instance.'
            }
            Write-Frame '同一颗电容，两次独立读回' "嘉立创 EDA 专业版 $($capacitor.editor) 从磁盘重新打开两份完整工程" @(
                "基准工程    C1   /   $($capacitor.property)   /   $($original.component.otherProperty.Value)",
                "改后工程    C1   /   $($capacitor.property)   /   $($changed.component.otherProperty.Value)",
                '', "共同图元 ID    $($original.component.primitiveId)",
                '器件库采购料号仍为 C14663。本例核对原理图实例容值。',
                '', '证据文件    evidence/capacitor/readback.json'
            ) 6
        }
        $goal = "goals/$($case.goal).json"
        $picture = "evidence/divider/$($case.folder)/schematic.png"
        if ($case.folder -eq 'miswire' -and (Test-Path -LiteralPath $picture)) {
            Write-Frame $case.title '编辑器导出的改后图页局部。对照测试点支路与分压中点。' @() 5 $picture
        }
        $goalText = Get-Content -LiteralPath $goal -Raw -Encoding utf8 | ConvertFrom-Json | ConvertTo-Json -Compress -Depth 5
        $argsForCheck = @('check.mjs', $before, $after, $goal)
        $command = 'node ' + ($argsForCheck -join ' ')
        Write-Frame $case.title '输入工程与实际运行命令' @("改前    $before", "改后    $after", '', "目标    $goalText", '', "> $command") 4
        $report = @(& node @argsForCheck)
        $code = $LASTEXITCODE
        if ($code -ne $case.code) { throw "Unexpected exit code $code for $command" }
        $findings = @($report | Where-Object { $_ -match '^\*\*结论|^## |^- |^受检' -and $_ -notmatch '^- (改前工程|改后工程|改版目标)：' } |
            ForEach-Object { $_.Replace('**','').Replace('## ','').Replace([string][char]96,'') })
        for ($i = 0; $i -lt $findings.Count; $i += 7) {
            $subset = @($findings | Select-Object -Skip $i -First 7)
            Write-Frame $case.title "检查器实际输出    /    退出码 $code" $subset 6
        }
    }
    $benchmark = Get-Content evidence/public-board/benchmark.json -Raw -Encoding utf8 | ConvertFrom-Json
    $verification = Get-Content evidence/public-board/verify.json -Raw -Encoding utf8 | ConvertFrom-Json
    if (-not $verification.completeMatch -or $verification.revision -ne $benchmark.upstream.commit -or
        $verification.sheetSHA256 -ne $benchmark.upstream.sheetSha256) {
        throw 'Editor cross-check and benchmark must describe the same verified board revision.'
    }
    $extraCase = @($benchmark.cases | Where-Object id -eq 'extra-capacitor')
    if ($benchmark.total -ne $benchmark.cases.Count -or $benchmark.passed -ne $benchmark.total -or $extraCase.Count -ne 1) {
        throw 'Public benchmark results are incomplete.'
    }
    $result = $extraCase[0].actual
    $checks = $verification.checks
    Write-Frame '公开工程的网络复核' "$($verification.indexFilename)   /   嘉立创 EDA $($verification.clientVersion)   /   $($verification.page)" @(
        "编辑器元件与引脚接口    $($checks.components.editorCount) 个元件，$($checks.pins.editorCount) 个引脚",
        "Protel2 导出    $($verification.exportedGroups) 条网络，列出 $($verification.exportedPins) 个引脚",
        "其余 $($verification.pinsAbsentFromExport) 个引脚按单端点计入，合计 $($checks.endpointGroups.editorCount) 个端点组。",
        '',
        '首次对照发现，坐标的小数尾差让四颗电容的八个引脚被误判为断开。',
        "修正坐标匹配后，双方端点组差集为零，核对的 $($verification.explicitNamesChecked) 个显式网名均一致。",
        '', '核验记录    evidence/public-board/verify.json'
    ) 10
    Write-Frame '在公开工程中发现额外改动' "EasyEDA Prompt Badge   /   $($benchmark.upstream.projectPath)   /   版本 $($benchmark.upstream.commit.Substring(0,8))" @(
        '在固定版本的工程副本上注入属性变化或断路，事先规定每个案例的预期结果。',
        "受控案例通过    $($benchmark.passed) / $($benchmark.total)",
        '', '其中一个案例只允许 R7 从 10 kΩ 改为 22 kΩ，副本中 C10 也被改成了 47 nF。',
        "结论    $($result.verdict)",
        "已达到    $($result.expected -join ' ')",
        "额外改动    $($result.extra -join ' ')",
        '', '运行记录    evidence/public-board/benchmark.json'
    ) 9
    $openCases = @($benchmark.cases | Where-Object id -eq 'r7-open-circuit')
    if ($openCases.Count -ne 1 -or $openCases[0].failedChecks.Count -gt 0) { throw 'Open-circuit result missing.' }
    $openCase = $openCases[0]
    $openCheck = Get-Content evidence/public-board/verify-r7-disconnected.json -Raw -Encoding utf8 | ConvertFrom-Json
    if (-not $openCheck.completeMatch -or $openCheck.sheetSHA256 -ne $openCase.afterSheetSha256) {
        throw 'Editor netlist verification does not match the open-circuit snapshot.'
    }
    $openLines = @('改版目标要求电气设计保持不变。在工程副本中将 R7 移离原导线。', '')
    foreach ($finding in $openCase.topology.checks) {
        if (-not $finding.passed) { throw 'Failed disconnect check' }
        $openLines += "$($finding.pin)    $($finding.beforeNet)（原有 $($finding.beforePins) 个端点） → 单引脚组 [$($finding.afterPins -join '、')]"
    }
    $openLines += @('', "结论    $($openCase.actual.verdict)     /     退出码 $($openCase.exitCode)",
        "全板端点分组    $($openCase.topology.beforeGroups) → $($openCase.topology.afterGroups) 组。改后 $($openCheck.checks.endpointGroups.editorCount) 组均与编辑器独立导出结果一致。")
    Write-Frame '移走 R7 后，原来的两个引脚都断开' '公开工程中的受控断路案例' $openLines 8
    Write-Frame '复现与适用范围' '嘉立创 EDA 单页原理图' @(
        '同一个 CLI 检查分压、电容样例。退出码 0 表示符合，1 表示偏离，2 表示证据不足。', '',
        '从 README 打开目标 JSON 和完整工程，可重跑相同的比较。',
        '阻值和容值来自实例字段，引脚连接按同一网络中实际相连的端点核对。', '',
        '#嘉立创EDA AI生态热身赛') 5
    $timeline.Add($timeline[$timeline.Count - 2])
    $manifest = Join-Path $work 'frames.txt'
    [IO.File]::WriteAllLines($manifest, $timeline)
    & $Ffmpeg -hide_banner -loglevel error -n -f concat -safe 0 -i $manifest -vf 'fps=12,format=yuv420p' -c:v libx264 -crf 20 -movflags +faststart $encodedFile
    if ($LASTEXITCODE) { throw 'Video encoder failed' }
    & $Ffmpeg -hide_banner -loglevel error -xerror -i $encodedFile -map 0:v:0 -f null -
    if ($LASTEXITCODE) { throw 'Encoded video failed decoding' }
    [IO.File]::Move($encodedFile, $outputFile, $true)
} finally {
    Pop-Location
    foreach ($font in $fonts.Values) { $font.Dispose() }
    foreach ($item in (Get-ChildItem -LiteralPath $work.FullName -File)) { Remove-Item -LiteralPath $item.FullName }
    Remove-Item -LiteralPath $work.FullName
    if (Test-Path -LiteralPath $encodedFile) { Remove-Item -LiteralPath $encodedFile }
}
