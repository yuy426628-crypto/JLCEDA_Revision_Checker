#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$Cases,
    [Parameter(Mandatory)][string]$Ffmpeg,
    [string]$Output = (Join-Path $PSScriptRoot 'PCB改版核对.mp4'),
    [string]$WorkbenchImage
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Add-Type -AssemblyName System.Drawing
$casesDir = (Resolve-Path -LiteralPath $Cases).Path
$outputFile = [IO.Path]::GetFullPath($Output)
$temp = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('jlceda-pcb-video-' + [Guid]::NewGuid().ToString('N')))
$timeline = [Collections.Generic.List[string]]::new()
$assets = [Collections.Generic.List[IDisposable]]::new()
$fonts = @{}
$brushes = @{}
function Brush($hex) {
    if (!$brushes.ContainsKey($hex)) {
        $brushes[$hex] = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($hex))
        $assets.Add($brushes[$hex])
    }
    return $brushes[$hex]
}
function Font($size,[bool]$bold) {
    $key = "$size-$bold"
    if (!$fonts.ContainsKey($key)) {
        $style = if ($bold) { [Drawing.FontStyle]::Bold } else { [Drawing.FontStyle]::Regular }
        $fonts[$key] = [Drawing.Font]::new('Microsoft YaHei UI', $size, $style, [Drawing.GraphicsUnit]::Pixel)
        $assets.Add($fonts[$key])
    }
    return $fonts[$key]
}
function Words($text,$x,$y,$size,$hex,[bool]$bold=$false) {
    $font = Font $size $bold
    $extent = $gfx.MeasureString($text,$font)
    if ($extent.Width + $x -gt 1440 -or $extent.Height + $y -gt 810) { throw "文字越界 $text" }
    $gfx.DrawString($text,$font,(Brush $hex),$x,$y)
}
function Box($x,$y,$w,$h,$hex) { $gfx.FillRectangle((Brush $hex),$x,$y,$w,$h) }
function Chip($text,$x,$y,$w,$color) {
    Box $x $y $w 62 $color
    Words $text ($x+16) ($y+8) 31 '#FFFFFF' $true
}
function Read-ProvenCase($case, $target, $expectedCode) {
    $result = & node check.mjs --pcb --json (Join-Path $casesDir base) (Join-Path $casesDir $case) $target
    if ($LASTEXITCODE -ne $expectedCode) { throw "$case 验收退出码 $LASTEXITCODE" }
    $report = $result | ConvertFrom-Json
    $record = @($readbacks.checks | Where-Object version -eq $case)
    if ($record.Count -ne 1) { throw "缺少 $case 的独立编辑器记录" }
    $inputDir = Split-Path -Parent (Join-Path $casesDir $record[0].index)
    foreach ($file in $record[0].hashes.PSObject.Properties) {
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $inputDir $file.Name)).Hash -ne $file.Value) {
            throw "$case 工程与读回记录的 SHA256 不一致"
        }
    }
    return @{ Report=$report; Editor=$record[0].editor }
}
function Frame($section,$title,$subtitle,$duration,[scriptblock]$draw) {
    $bitmap=[Drawing.Bitmap]::new(1440,810)
    $gfx=[Drawing.Graphics]::FromImage($bitmap)
    try {
        $gfx.Clear([Drawing.ColorTranslator]::FromHtml('#101C2D'))
        $gfx.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        Box 64 44 6 24 '#51D5B5'
        Words '嘉立创 EDA 改版检查器' 83 38 23 '#C5D1DD' $true
        Words $section 1100 38 23 '#A5BBCA'
        Words $title 61 95 51 '#F6FAFF' $true
        Words $subtitle 65 179 25 '#B6CEDE'
        & $draw
        Box 64 741 1310 1 '#344658'
        Words 'EasyEDA Prompt Badge    /    rev3-4layer    /    84560a02' 66 757 19 '#91ADBE'
        $seconds=($timeline | Where-Object { $_ -like 'duration *' } | ForEach-Object { [int]$_.Substring(9) } | Measure-Object -Sum).Sum
        Words ([TimeSpan]::FromSeconds([int]$seconds).ToString('mm\:ss')) 1302 754 21 '#BCD2DE'
        $image = 'pcb-{0:D3}.png' -f $timeline.Count
        $bitmap.Save((Join-Path $temp.FullName $image),[Drawing.Imaging.ImageFormat]::Png)
        $timeline.Add("file '$image'")
        $timeline.Add("duration $duration")
    } finally { $gfx.Dispose(); $bitmap.Dispose() }
}
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    $verify = Get-Content -Raw -Encoding utf8 -LiteralPath evidence/public-board/verify-pcb.json | ConvertFrom-Json
    $readbacks = Get-Content -Raw -Encoding utf8 -LiteralPath evidence/cross-domain/readbacks.json | ConvertFrom-Json
    if (!$verify.completeMatch) { throw '基准 PCB 全量读回尚未通过' }
    $goal = Get-Content -Raw -Encoding utf8 -LiteralPath goals/r7-swap.json | ConvertFrom-Json
    $reports=@{}
    foreach ($case in 'synced','stale','wrong') {
        $expected=if($case -eq 'synced'){0}else{1}
        $checked=Read-ProvenCase $case goals/r7-swap.json $expected
        $reports[$case]=$checked.Report
        foreach($number in '1','2'){
            $row=$reports[$case].endpoints | Where-Object pin -eq "R7.$number"
            $sch=$checked.Editor.pins | Where-Object number -eq $number
            $pcbPad=$checked.Editor.pads | Where-Object number -eq $number
            if($row.after.schematicNet -ne $sch.net -or $row.after.pads[0].net -ne $pcbPad.net){throw 'CLI 与编辑器读回不一致'}
        }
    }
    $missing = Read-ProvenCase 'missing-part' goals/r301-pullup.json 1
    $published = Get-Content -Raw -Encoding utf8 -LiteralPath evidence/eco/missing-part.json | ConvertFrom-Json
    $added = $missing.Editor.addedPullup
    $refs = @($missing.Report.endpoints | Where-Object pin -like 'R301.*')
    if ($added.components.Count -ne 1 -or $added.pcbInstances -ne 0 -or $refs.Count -ne 2 -or
        $published.verdict -ne $missing.Report.verdict -or $published.extra[0] -ne $missing.Report.extra[0]) {
        throw 'R301 漏放案例与存档报告或编辑器读回不一致'
    }
    foreach($ep in $refs) {
        $n=$ep.pin.Split('.')[-1]
        if(($added.pins | Where-Object number -eq $n).net -ne $ep.after.schematicNet -or $ep.after.pads.Count -ne 0) {
            throw 'R301 端点证据不一致'
        }
    }
    Frame '新增器件核对' '复位上拉已经画进原理图，板上有吗？' '公开四层板受控改版：为 NRST 增加一颗 10 kΩ 上拉电阻。' 8 {
        Words '按嘉立创 EDA 读回的 R301 连接绘制' 81 255 23 '#A8BECD'
        $y=373
        Chip $added.pins[0].net 100 $y 173 '#147A71'
        Box 273 ($y+30) 225 5 '#7BDCC8'
        Box 498 ($y-4) 218 71 '#BDDAD7'
        Box 503 ($y+1) 208 61 '#152B36'
        Words $added.components[0].value 548 ($y+7) 31 '#F7FEFE' $true
        Words 'R301' 554 ($y-67) 36 '#FAFCFF' $true
        Box 716 ($y+30) 224 5 '#7BDCC8'
        Chip $added.pins[1].net 940 $y 177 '#3C5975'
        Words '1' 457 ($y+52) 25 '#A8BECD'
        Words '2' 731 ($y+52) 25 '#A8BECD'
        Words "改版来源    $($refs[0].after.schematicLocation)" 81 554 28 '#CFDFE8'
        Words '检查器读取相同位号与焊盘网络，再与目标和改前工程逐项对照。' 81 627 28 '#E4EEF3'
    }
    Frame '漏放器件' '原理图目标达成，PCB 清单中缺少 R301' '实际 CLI JSON 报告摘录 · base/rev3-4layer → missing-part/rev3-4layer' 9 {
        Box 74 264 1285 199 '#07101B'
        Words 'node check.mjs --pcb --json "$Cases/base" "$Cases/missing-part" goals/r301-pullup.json' 95 306 25 '#70DFC6'
        Words $missing.Report.extra[0] 95 393 32 '#FFB28F' $true
        Chip $missing.Report.verdict 78 523 155 '#A85231'
        Words "原理图    $($missing.Report.schematic.verdict)       PCB    $($missing.Report.pcb.verdict)       编辑器读回的 R301 PCB 实例数    $($added.pcbInstances)" 258 532 28 '#F1F6F8'
        Words '保存的核对报告    evidence/eco/missing-part.json' 81 652 25 '#BCD0DE'
    }
    $placed=Read-ProvenCase 'added-synced' goals/r301-pullup.json 0
    $placement=$placed.Editor.addedPullup
    if ($placement.pcbInstances -ne 1 -or $placement.pcbPlacements[0].pads.Count -ne 2) {
        throw '新增器件正对照缺少完整编辑器记录'
    }
    Frame '放板成功对照' '相同原理图，放上 R301 后再核对' '实际 CLI 检查与编辑器独立读回 · base/rev3-4layer → added-synced/rev3-4layer' 9 {
        Chip $placed.Report.verdict 78 245 174 '#15776D'
        Words "编辑器中的 R301 PCB 实例数    $($placement.pcbInstances)" 283 258 29 '#E7F2F6' $true
        $i=0
        foreach($number in '1','2'){
            $step=$placed.Report.endpoints | Where-Object pin -eq "R301.$number"
            $actual=$placement.pcbPlacements[0].pads | Where-Object number -eq $number
            $sch=$placement.pins | Where-Object number -eq $number
            if($step.after.schematicNet -ne $sch.net -or $step.after.pads[0].net -ne $actual.net){throw 'R301 正对照焊盘读回不一致'}
            $y=355+104*$i; $i++
            Box 77 $y 1284 83 '#1B2B3E'
            Words $step.pin 101 ($y+17) 32 '#F4FAFF' $true
            Words "原理图    $($sch.net)" 345 ($y+17) 30 '#CDDFE8'
            Words "PCB    $($actual.net)" 679 ($y+17) 30 '#73DEC4' $true
            Words $step.after.pads[0].location 990 ($y+20) 24 '#BDCFDB'
        }
        Words '两个工程使用同一张已增加上拉电阻的原理图，区别在于 PCB 是否同步放置和分网。' 81 632 26 '#D3E3EC'
    }
    Frame '改版目标' 'R7 换了方向，PCB 跟上了吗？' '同一份目标，核对原理图引脚与 PCB 焊盘的网络分配。' 7 {
        Words '引脚' 123 283 24 '#96AFC0'
        Words '改前网络' 441 283 24 '#96AFC0'
        Words '改后目标' 863 283 24 '#96AFC0'
        for($i=0; $i -lt 2; $i++) {
            $y=342+116*$i; $change=$goal.rewires[$i]
            Words $change.pin 117 $y 44 '#F6FAFF' $true
            Chip $change.from 440 $y 190 '#374B63'
            Words '→' 701 $y 46 '#8FA6B8'
            Chip $change.to 865 $y 205 '#137F74'
        }
        Words '接下来用同一个 R7 目标检查三个工程副本，分别观察两只焊盘的网络。' 119 639 25 '#C2D2DF'
    }
    Frame '工程与命令' '比较完整的工程目录' '每个版本保留 .eprj3 索引、P1.esch2 原理图以及 PCB1.epcb2 板文件。' 8 {
        Box 70 255 1300 310 '#07101B'
        Words 'PowerShell  /  项目根目录' 97 278 22 '#7FA1B6'
        Words "案例目录    $([IO.Path]::GetFileName($casesDir))    /    base、synced、stale、wrong" 96 346 25 '#BDCFDB'
        Words 'node check.mjs --pcb --json "$Cases/base" "$Cases/synced" goals/r7-swap.json' 96 409 25 '#74E2C9'
        Words '变量 $Cases 指向案例目录。替换第二个工程目录名，可复现其余两个版本。' 96 484 24 '#B9CBD8'
        Words "编辑器 $($verify.clientVersion) 独立核验原板    $($verify.components.editorCount) 个 PCB 实例    ·    $($verify.physicalPads.editorCount) 个物理焊盘    ·    $($verify.namedLogicalNets) 个具名网" 75 651 26 '#D3E0E9'
    }
    $titles=@{synced='两只焊盘都完成了换网';stale='原理图改对了，PCB 仍是旧网';wrong='一只焊盘已同步，另一只误接 GND'}
    foreach ($case in 'synced','stale','wrong') {
        $result=$reports[$case]
        Frame '改版核对' $titles[$case] "改前工程  base/rev3-4layer      改后工程  $case/rev3-4layer" 8 {
            $ink=if($result.verdict -eq '符合'){'#15776D'}else{'#A85231'}
            Chip $result.verdict 78 245 174 $ink
            Words "原理图目标    $($result.schematic.verdict)          PCB 焊盘分配    $($result.pcb.verdict)" 285 257 29 '#EBF2F7' $true
            Words '位号 · 引脚' 92 357 23 '#9FB8CA'
            Words '原理图实际网络' 371 357 23 '#9FB8CA'
            Words 'PCB 实际网络' 704 357 23 '#9FB8CA'
            Words '焊盘来源' 981 357 23 '#9FB8CA'
            $i=0
            foreach($pin in 'R7.1','R7.2') {
                $row=$result.endpoints | Where-Object pin -eq $pin
                $y=418+100*$i; $i++
                $pad=$row.after.pads[0]
                $tint=if($pad.net -eq $row.after.schematicNet){'#73DEC4'}else{'#FFAC8B'}
                Box 80 ($y-10) 1278 75 '#1B2B3E'
                Words $pin 94 $y 35 '#FAFCFF' $true
                Words $row.after.schematicNet 370 $y 35 '#E2EFF5' $true
                Words $pad.net 704 $y 35 $tint $true
                Words $pad.location 981 ($y+6) 25 '#C6D6E3'
            }
            Words "抽查位号 R7 的两个焊盘；此报告覆盖 $($result.pcb.coverage.after.comparableEndpoints) 个可比端点。" 82 658 25 '#B9CEDB'
        }
    }
    $wrong=$reports.wrong.endpoints | Where-Object pin -eq 'R7.2'
    $pad=$wrong.after.pads[0]
    $pcb=Get-ChildItem (Join-Path $casesDir wrong) -File -Recurse -Filter '*.epcb2'
    $lineNumber=[int]($pad.location.Split(':')[-1])
    $line=[IO.File]::ReadAllLines($pcb.FullName)[$lineNumber-1]
    $parts=$line -split '\|\|',2; $header=$parts[0] | ConvertFrom-Json; $data=$parts[1].TrimEnd('|') | ConvertFrom-Json
    $key=$header.id | ConvertFrom-Json
    if($header.type -ne 'PAD_NET' -or $data.padNet -ne $pad.net) {throw '行号与映射记录不一致'}
    Frame '证据定位' '沿着报告找到错网记录' "wrong/rev3-4layer   →   pcb/PCB1.epcb2   →   第 $lineNumber 行" 9 {
        Box 72 266 1290 263 '#07101B'
        Words 'PAD_NET' 105 302 31 '#60D5BB' $true
        Words "器件实例     $($key[1])                焊盘编号     $($key[2])" 105 374 30 '#D8E8F1'
        Words "封装内 ID     $($key[3])                     padNet        $($data.padNet)" 105 446 30 '#FFB08D'
        Words "同一位号 R7.2 的原理图来源    $($wrong.after.schematicLocation)" 80 576 27 '#E0EBF2'
        Words "该引脚预期接 $($wrong.after.schematicNet)，保存的 PCB 焊盘却分配到 $($pad.net)。" 80 638 28 '#FFB899' $true
    }
    if ($WorkbenchImage) {
        Frame '交互复核' '在浏览器工作台查看同一份报告' '从位号找到端点证据，并回到工程文件中的对应记录。' 6 {
            $im=[Drawing.Image]::FromFile((Resolve-Path -LiteralPath $WorkbenchImage))
            try {
                $ratio=[Math]::Min(1290/$im.Width,500/$im.Height)
                $w=[int]($im.Width*$ratio); $h=[int]($im.Height*$ratio)
                $gfx.DrawImage($im,[Drawing.Rectangle]::new([int]((1440-$w)/2),226,$w,$h))
            } finally { $im.Dispose() }
        }
    }
    Frame '实机读回' '回到嘉立创 EDA 复核' '改版结论来自保存后的工程，也可在编辑器独立读取各副本的 R7。' 7 {
        $rec=$readbacks.checks | Where-Object version -eq 'wrong'
        $r=$rec.editor.pads | Where-Object number -eq '2'
        $s=$rec.editor.pins | Where-Object number -eq '2'
        Words "R7.2    Protel2 网表    $($s.net)       /       PCB 焊盘接口    $($r.net)" 78 288 36 '#F2F8FC' $true
        Words "物理焊盘 ID    $($r.padId)" 78 368 27 '#BDD2E0'
        Words 'evidence/cross-domain/readbacks.json' 78 450 29 '#80E7CC' $true
        Words '本次核验范围' 78 549 23 '#98B3C4'
        Words '逻辑网络同步。铜箔布线、载流能力和制造规则另行验证。' 78 603 30 '#F2F8FC'
    }
    $timeline.Add($timeline[$timeline.Count-2])
    $total=($timeline | Where-Object { $_ -like 'duration *' } | ForEach-Object { [int]$_.Substring(9) } | Measure-Object -Sum).Sum
    $manifest=Join-Path $temp.FullName 'timeline.txt'
    [IO.File]::WriteAllLines($manifest,$timeline)
    $encoded=Join-Path $temp.FullName 'encoded.mp4'
    & $Ffmpeg -hide_banner -loglevel error -n -f concat -safe 0 -i $manifest -t $total -vf 'fps=12,format=yuv420p' -c:v libx264 -crf 19 -movflags +faststart $encoded
    if($LASTEXITCODE -ne 0){throw '编码失败'}
    & $Ffmpeg -hide_banner -loglevel error -xerror -i $encoded -map 0:v:0 -f null -
    if($LASTEXITCODE -ne 0){throw '解码验证失败'}
    [IO.File]::Copy($encoded,$outputFile,$true)
} finally {
    Pop-Location
    foreach($asset in $assets){$asset.Dispose()}
    foreach($item in (Get-ChildItem -LiteralPath $temp.FullName -File)){Remove-Item -LiteralPath $item.FullName}
    Remove-Item -LiteralPath $temp.FullName
}
