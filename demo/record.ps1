#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$Ffmpeg,
    [string]$Output = (Join-Path $PSScriptRoot '原理图改版检查演示.mp4')
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Add-Type -AssemblyName System.Drawing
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
        $graphics.FillRectangle([Drawing.Brushes]::Teal, 0, 0, 1440, 10)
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
            $graphics.DrawString($line, $fonts[23], [Drawing.Brushes]::Black, $rect)
            $y += $height
        }
        $graphics.DrawString('嘉立创 EDA 原理图改版检查器     /     工具生态赛道', $fonts[19], [Drawing.Brushes]::DarkSlateGray, 56, 757)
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
        @{ folder='missing-input'; title='输入缺失时的报告'; goal='unchanged'; code=2 }
    )
    foreach ($case in $cases) {
        $before = 'examples/divider/base'
        $after = "examples/divider/$($case.folder)"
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
    Write-Frame '复现与适用范围' '嘉立创 EDA 单页原理图' @(
        '用 Node.js 执行 README 中的三条示例命令，退出码分别为 0、1、0。',
        '0 表示符合，1 表示偏离，2 表示证据不足。', '',
        '受检范围为受支持的单页原理图元件属性和引脚连接。',
        '改值以实例字段为准；采购料号与实物选型需另行核对。', '',
        '#嘉立创EDA AI生态热身赛') 5
    $timeline.Add($timeline[$timeline.Count - 2])
    $manifest = Join-Path $work 'frames.txt'
    [IO.File]::WriteAllLines($manifest, $timeline)
    & $Ffmpeg -hide_banner -loglevel error -n -f concat -safe 0 -i $manifest -vf 'fps=12,format=yuv420p' -c:v libx264 -crf 20 -movflags +faststart $Output
    if ($LASTEXITCODE) { throw 'Video encoder failed' }
} finally {
    Pop-Location
    foreach ($font in $fonts.Values) { $font.Dispose() }
    foreach ($item in (Get-ChildItem -LiteralPath $work.FullName -File)) { Remove-Item -LiteralPath $item.FullName }
    Remove-Item -LiteralPath $work.FullName
}
