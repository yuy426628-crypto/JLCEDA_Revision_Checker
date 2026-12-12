#Requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$Cases,
    [Parameter(Mandatory)][string]$Ffmpeg,
    [Parameter(Mandatory)][string]$Work,
    [string]$Voice = 'Microsoft Yaoyao',
    [switch]$ProofsOnly
)
# Re-run the case library and the public CLI before drawing a single frame.
# No screen capture, network service or user engineering file is needed.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Speech
$Cases = (Resolve-Path -LiteralPath $Cases).Path
$Ffmpeg = (Resolve-Path -LiteralPath $Ffmpeg).Path
$Work = (New-Item -ItemType Directory -Path $Work).FullName
$fps = 24
$width = 1600
$height = 900
$paper = '#FAFCFA'
$ink = '#102F30'
$mid = '#446262'
$green = '#006B54'
$mint = '#7BEBBD'
$rust = '#B83520'
$rose = '#FFE8DE'
$blue = '#225789'
$sky = '#E6F1FA'
$sage = '#DBF4E8'
$gray = '#C4D4D0'
$white = '#FFFFFF'
$fonts = @{}
$inks = @{}
$pens = @{}
function Read-PageJson($path) { Get-Content -Raw -LiteralPath $path -Encoding utf8 | ConvertFrom-Json }
function Read-TestReport($case,$goal,$code,[switch]$Board) {
    if($Board) {
        $result = & node check.mjs --json --pcb (Join-Path $Cases 'base') (Join-Path $Cases $case) "goals/$goal.json"
    } else {
        $result = & node check.mjs --json examples/multipage/base "examples/multipage/$case" "goals/$goal.json"
    }
    if($LASTEXITCODE -ne $code){throw "Unexpected exit code on $case"}
    $result | ConvertFrom-Json
}
function Get-PageBrush($color) {
    if(!$inks.ContainsKey($color)){$inks[$color]=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))}
    return $inks[$color]
}
function Get-PageFont($size,$bold,$mono) {
    $key="$size/$bold/$mono"
    if(!$fonts.ContainsKey($key)){
        $family=if($mono){'Consolas'}else{'Microsoft YaHei UI'}
        $style=if($bold){[Drawing.FontStyle]::Bold}else{[Drawing.FontStyle]::Regular}
        $fonts[$key]=[Drawing.Font]::new($family,$size,$style,[Drawing.GraphicsUnit]::Pixel)
    }
    return $fonts[$key]
}
function Draw-Label([string]$text,$x,$y,$size,$color,[bool]$bold=$false,[bool]$mono=$false,$limit=0) {
    $font=Get-PageFont $size $bold $mono
    $w=$canvas.MeasureString($text,$font).Width
    if($x+$w -gt 1596 -or ($limit -gt 0 -and $w -gt $limit)){throw "Label overflow at $x, $y. Width $w. $text"}
    $canvas.DrawString($text,$font,(Get-PageBrush $color),[single]$x,[single]$y)
}
function Draw-Centered($text,$center,$y,$size,$color,[bool]$bold=$false) {
    $w=$canvas.MeasureString($text,(Get-PageFont $size $bold $false)).Width
    Draw-Label $text ($center-$w/2) $y $size $color $bold
}
function Draw-Box($x,$y,$w,$h,$color) {
    $canvas.FillRectangle((Get-PageBrush $color),[single]$x,[single]$y,[single]$w,[single]$h)
}
function Draw-Line($x,$y,$xx,$yy,$color,$weight=3) {
    $key="$color-$weight"
    if(!$pens.ContainsKey($key)){$pens[$key]=[Drawing.Pen]::new((Get-PageBrush $color),[single]$weight)}
    $canvas.DrawLine($pens[$key],[single]$x,[single]$y,[single]$xx,[single]$yy)
}
function Draw-Point($x,$y,$r,$color) {
    $canvas.FillEllipse((Get-PageBrush $color),[single]($x-$r),[single]($y-$r),[single](2*$r),[single](2*$r))
}
function Draw-Badge($label,$x,$y,$widthBadge,$bg,$fg) {
    Draw-Box $x $y $widthBadge 53 $bg
    Draw-Centered $label ($x+$widthBadge/2) ($y+7) 26 $fg $true
}
function Draw-Sheet($x,$label,$heading) {
    Draw-Box $x 213 611 485 $white
    Draw-Line $x 213 ($x+611) 213 $green 5
    Draw-Badge $label ($x+25) 238 80 $sage $green
    Draw-Label $heading ($x+126) 240 31 $ink $true
    for($i=0;$i -lt 21;$i++){ for($j=0;$j -lt 12;$j++){Draw-Point ($x+32+$i*27) (321+$j*30) 1 '#C5D6D3'} }
}
function Draw-Circuit([bool]$split) {
    Draw-Sheet 68 'P1' '分压输出'
    Draw-Sheet 921 'P2' '滤波电容'
    Draw-Line 281 346 281 605 $ink 5
    foreach($offset in 0,128){
        Draw-Box 263 (376+$offset) 36 72 $ink
        Draw-Box 268 (381+$offset) 26 62 $white
    }
    Draw-Line 251 346 311 346 $ink 5
    Draw-Label 'VIN' 246 297 29 $ink $true $true
    Draw-Line 249 605 313 605 $ink 5
    Draw-Line 261 617 301 617 $ink 5
    Draw-Line 272 629 290 629 $ink 5
    Draw-Label 'R1' 132 368 31 $ink $true $true
    Draw-Label '10 kΩ' 132 409 24 $mid
    Draw-Label 'R2' 132 498 31 $ink $true $true
    Draw-Label '10 kΩ' 132 539 24 $mid
    Draw-Line 281 476 678 476 $green 6
    Draw-Point 281 476 10 $green
    Draw-Line 397 476 397 391 $green 5
    Draw-Point 397 386 13 $green
    Draw-Point 397 386 7 $white
    Draw-Label 'TP1' 358 330 31 $green $true $true
    Draw-Label 'OUT' 503 407 40 $green $true $true
    Draw-Label 'R1.2  R2.1  TP1.1' 334 505 26 $mid $false $true
    $trace=if($split){$rust}else{$green}
    Draw-Line 921 476 1234 476 $trace 6
    Draw-Point 1234 476 10 $trace
    Draw-Line 1234 476 1234 539 $ink 5
    Draw-Line 1185 539 1283 539 $ink 7
    Draw-Line 1185 557 1283 557 $ink 7
    Draw-Line 1234 557 1234 610 $ink 5
    Draw-Line 1234 610 1104 610 $ink 5
    Draw-Point 1104 610 6 $ink
    Draw-Label 'GND' 1019 590 31 $ink $true $true
    Draw-Label 'C1' 1315 502 33 $ink $true $true
    Draw-Label '100 nF' 1315 552 26 $mid
    Draw-Label 'OUT' 1014 407 40 $trace $true $true
    Draw-Label 'C1.1' 1195 410 28 $mid $false $true
    Draw-Label 'C1.2' 1189 637 26 $mid $false $true
    if($split) {
        Draw-Line 678 476 753 476 $green 6
        Draw-Line 846 476 921 476 $rust 6
        Draw-Point 753 476 10 $green
        Draw-Point 846 476 10 $rust
        Draw-Line 783 459 817 493 $rust 7
        Draw-Line 817 459 783 493 $rust 7
        Draw-Badge '已断开' 709 364 182 $rose $rust
    } else {
        Draw-Line 678 476 921 476 $green 6
        Draw-Badge '同一网络' 709 364 182 $sage $green
    }
}
function Draw-GridRow($y,$name,$left,$right,$state,[bool]$good=$true) {
    Draw-Line 108 $y 1494 $y $gray 2
    Draw-Label $name 120 ($y+25) 30 $ink $true $false 354
    Draw-Label $left 474 ($y+25) 30 $mid $false $false 338
    $tone=if($good){$green}else{$rust}
    $bg=if($good){$sage}else{$rose}
    Draw-Label $right 852 ($y+25) 30 $tone $true $false 357
    Draw-Badge $state 1255 ($y+20) 222 $bg $tone
}
function Draw-Grid($col2,$col3,$col4) {
    Draw-Box 68 209 1464 454 $white
    Draw-Label '检查项' 120 233 24 $mid
    Draw-Label $col2 474 233 24 $mid
    Draw-Label $col3 852 233 24 $mid
    Draw-Label $col4 1282 233 24 $mid
}
function Draw-Command($command) {
    Draw-Box 68 675 1464 67 '#143D3B'
    Draw-Label '>' 95 688 32 $mint $true $true
    Draw-Label $command 138 691 28 $white $false $true 1374
}
function Read-VoicePcm($wave) {
    $reader=[IO.BinaryReader]::new([IO.File]::OpenRead($wave))
    try {
        if([Text.Encoding]::ASCII.GetString($reader.ReadBytes(4)) -ne 'RIFF'){throw 'Audio is not WAV'}
        $reader.BaseStream.Position=12
        while($reader.BaseStream.Position -lt $reader.BaseStream.Length) {
            $id=[Text.Encoding]::ASCII.GetString($reader.ReadBytes(4))
            $length=$reader.ReadUInt32()
            if($id -eq 'data'){return ,$reader.ReadBytes($length)}
            $reader.BaseStream.Position += ($length + ($length%2))
        }
        throw 'Missing WAV data'
    } finally { $reader.Dispose() }
}
function Draw-Scene([int]$step,[string]$title,[string]$caption) {
    $bitmap = [Drawing.Bitmap]::new($width,$height,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $canvas = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $canvas.Clear([Drawing.ColorTranslator]::FromHtml('#EAF1EF'))
        $canvas.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $canvas.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
        Draw-Box 0 0 1600 168 $ink
        Draw-Line 74 42 106 42 $mint 5
        Draw-Point 72 42 8 $mint
        Draw-Point 106 42 8 $mint
        Draw-Label '嘉立创 EDA   /   原理图改版检查器' 130 23 25 $mint $true
        Draw-Label ('实测演示     {0:00} / 08' -f (1+[Math]::Floor($step/2))) 1293 25 23 '#C1DCD4' $true
        Draw-Label $title 61 73 52 $white $true $false 1485
        switch ($step) {
            {$_ -lt 2} { Draw-Circuit ($step -eq 1); break }
            {$_ -lt 4} {
                Draw-Grid '改前   /   base' '改后   /   local' '对照结果'
                Draw-GridRow 297 'P1.esch2' $indexA.pages[0].sha256.Substring(0,12) $indexB.pages[0].sha256.Substring(0,12) '文件一致'
                Draw-GridRow 402 'P2.esch2' $indexA.pages[1].sha256.Substring(0,12) $indexB.pages[1].sha256.Substring(0,12) '文件一致'
                Draw-GridRow 507 '标签跨页连接' '开启' '关闭' '设置变化' $false
                Draw-Label '图页列显示 SHA-256 前 12 位，校验使用完整文件。' 116 607 22 $mid
                Draw-Command 'node check.mjs examples/multipage/base examples/multipage/local goals/unchanged.json'
                break
            }
            {$_ -lt 6} {
                Draw-Box 68 203 702 462 $white
                Draw-Box 801 203 731 462 $white
                Draw-Badge '改前' 99 234 130 $sage $green
                Draw-Badge '改后' 842 234 130 $rose $rust
                Draw-Label ('编辑器导出  ' + $indexA.exportedGroups + '  组') 266 237 30 $ink $true
                Draw-Label ('编辑器导出  ' + $indexB.exportedGroups + '  组') 1002 237 30 $ink $true
                Draw-Label 'OUT' 109 332 51 $green $true $true
                Draw-Label $outPins 109 425 33 $ink $true $true
                Draw-Label '两张图页的引脚在同一组' 109 552 29 $mid
                Draw-Label ($indexB.localPrefixes.P1 + 'OUT') 851 323 40 $rust $true $true
                Draw-Label $localPins1 852 388 34 $ink $true $true
                Draw-Line 852 466 1479 466 $gray 2
                Draw-Label ($indexB.localPrefixes.P2 + 'OUT') 851 491 40 $rust $true $true
                Draw-Label $localPins2 852 556 34 $ink $true $true
                Draw-Command 'evidence/multipage/base/editor.net     ->     evidence/multipage/local/editor.net'
                break
            }
            {$_ -lt 8} {
                Draw-Grid '改前' '改后' '目标核对'
                Draw-GridRow 298 'C1  实例值' $oldCap $newCap '按要求改值'
                Draw-GridRow 403 'C1.1  网络' $misPin.before.schematicNet $misPin.after.schematicNet '额外改线' $false
                Draw-GridRow 508 'C1.2  网络' $returnPin.before.schematicNet $returnPin.after.schematicNet '保持一致'
                Draw-Label ('源位置    ' + $misPin.after.schematicLocation + '      /      只改值版本    ' + $value.verdict + '      /      误接版本    ' + $miswire.verdict) 116 607 24 $mid $true
                Draw-Command 'node check.mjs examples/multipage/base examples/multipage/miswire goals/c1-1uf.json'
                break
            }
            {$_ -lt 10} {
                Draw-Sheet 68 'P2' '新增复位上拉'
                Draw-Line 282 361 282 605 $green 6
                Draw-Line 246 361 318 361 $green 6
                Draw-Label $pad1.schematicNet 246 302 36 $green $true $true
                Draw-Box 257 420 50 111 $ink
                Draw-Box 263 426 38 99 $white
                Draw-Label 'R301.1' 332 370 25 $mid $false $true
                Draw-Label 'R301' 348 423 37 $ink $true $true
                Draw-Label '10 kΩ' 347 476 30 $ink
                Draw-Label 'R301.2' 332 545 25 $mid $false $true
                Draw-Point 282 605 10 $green
                Draw-Line 282 605 558 605 $green 6
                Draw-Label $pad2.schematicNet 475 550 33 $green $true $true
                Draw-Label $pad2.schematicLocation 99 641 24 $mid $false $true
                Draw-Sheet 921 'PCB' '焊盘网络'
                Draw-Box 1115 354 234 244 '#193F3D'
                Draw-Box 1153 389 159 70 '#DCB472'
                Draw-Box 1153 492 159 70 '#DCB472'
                Draw-Centered '1' 1233 396 36 $ink $true
                Draw-Centered '2' 1233 500 36 $ink $true
                Draw-Line 1312 424 1383 424 $green 6
                Draw-Line 1312 527 1383 527 $rust 6
                Draw-Label $pad1.pads[0].net 1392 401 34 $green $true $true
                Draw-Label $pad2.pads[0].net 1392 505 34 $rust $true $true
                Draw-Label $pad2.pads[0].location 951 641 24 $mid $false $true
                Draw-Badge '第 2 脚' 708 392 182 $rose $rust
                Draw-Centered '≠' 802 454 69 $rust $true
                break
            }
            {$_ -lt 12} {
                Draw-Grid '原理图目标' 'PCB 实际状态' '联合结论'
                Draw-GridRow 297 '漏放副本' $missing.schematic.verdict '没有 R301' $missing.verdict $false
                Draw-GridRow 402 '错网副本' $wrong.schematic.verdict ('第 2 脚接 ' + $pad2.pads[0].net) $wrong.verdict $false
                Draw-GridRow 507 '同步副本' $sync.schematic.verdict '两脚都正确' $sync.verdict
                Draw-Label '三份副本的 P1、P2 文件逐字节相同。每次只改变 PCB 端。' 115 610 23 $mid
                Draw-Command 'node check.mjs --pcb $cases/base $cases/page-wrong goals/r301-pullup.json'
                break
            }
            {$_ -lt 14} {
                $stats=@(
                    @($netResult.checks.components.editorCount,'原理图元件','元件与所在图页'),
                    @($netResult.checks.pins.editorCount,'引脚','含未列入网表的单脚'),
                    @($netResult.checks.endpointGroups.editorCount,'端点分组','74 个具名组 + 24 个单脚'),
                    @($pcbResult.physicalPads.editorCount,'物理焊盘','逐一核对编号与归网')
                )
                for($j=0;$j -lt 4;$j++){
                    $x=68+$j*371
                    Draw-Box $x 219 351 344 $white
                    Draw-Line $x 219 ($x+351) 219 $green 5
                    Draw-Label $stats[$j][1] ($x+20) 257 32 $mid $true
                    Draw-Label $stats[$j][0] ($x+14) 316 102 $green $true $true
                    Draw-Label $stats[$j][2] ($x+18) 486 22 $ink $false $false 318
                }
                Draw-Label '嘉立创 EDA 专业版 4.1.100    /    同步版    /    编辑器读回与离线提取一致' 78 594 29 $ink $true
                Draw-Command 'evidence/cross-domain/page-synced-netlist.json    +    page-synced-pcb.json'
                break
            }
            default {
                Draw-Box 68 215 1464 475 $white
                Draw-Badge '01' 110 260 97 $sage $green
                Draw-Label '打开 offline.html' 247 258 35 $ink $true
                Draw-Label '选择改版前、改版后的完整工程文件夹' 735 264 28 $mid
                Draw-Line 110 359 1484 359 $gray 2
                Draw-Badge '02' 110 398 97 $sage $green
                Draw-Label '填写改版目标' 247 396 35 $ink $true
                Draw-Label '指定阻容改值，或用 JSON 声明改线与新增器件' 735 401 28 $mid
                Draw-Line 110 498 1484 498 $gray 2
                Draw-Badge '03' 110 539 97 $sage $green
                Draw-Label '按引脚回查' 247 537 35 $ink $true
                Draw-Label '查看原始文件行号，保存 Markdown 或 JSON' 735 543 28 $mid
                Draw-Label 'github.com/yuy426628-crypto/JLCEDA_Revision_Checker' 110 627 29 $green $true $true
            }
        }
        Draw-Box 0 773 1600 127 $ink
        Draw-Centered $caption 800 807 34 $white $true
    } finally { $canvas.Dispose() }
    return $bitmap
}
function Write-PageFrame($bitmap,$stream) {
    $locked=$bitmap.LockBits([Drawing.Rectangle]::new(0,0,$width,$height),
        [Drawing.Imaging.ImageLockMode]::ReadOnly,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        [Runtime.InteropServices.Marshal]::Copy($locked.Scan0,$rawFrame,0,$rawFrame.Length)
        $stream.Write($rawFrame,0,$rawFrame.Length)
    } finally {$bitmap.UnlockBits($locked)}
}
function Get-CueTime($f) { [TimeSpan]::FromSeconds($f/$fps).ToString('hh\:mm\:ss\.fff') }
$scenes=@(
    @('图页没改，滤波电容怎么断开了？','第一页的分压输出，接到第二页的滤波电容。'),
    @('图页没改，滤波电容怎么断开了？','两张图页都没动，只关掉一个开关，连接就断了。'),
    @('从工程索引里找变化','先比较文件。两张图页的校验值，改版前后完全一致。'),
    @('从工程索引里找变化','变化藏在工程设置里。普通网络标签不再跨页连接。'),
    @('让编辑器独立读一次网表','改版前，电容的一号脚和分压电阻在同一个网络。'),
    @('让编辑器独立读一次网表','改版后，同名标签分开了。换成全局标识，跨页连接仍然有效。'),
    @('改对了容值，也可能接错线','再试一个改值任务。电容从一百纳法改到一微法，数值正确。'),
    @('改对了容值，也可能接错线','但一号脚从分压输出移到了输入电源。报告指向第二页的实例行。'),
    @('四层板受控副本   /   追到实际焊盘','在四层徽章板的副本里，第二页新增了一只十千欧的复位上拉。'),
    @('四层板受控副本   /   追到实际焊盘','原理图的二号脚接复位信号，板上却被分配到了地。'),
    @('同一份双页原理图，三种 PCB 结果','再把这两张图页，分别配上漏放、错网和正确同步的电路板。'),
    @('同一份双页原理图，三种 PCB 结果','三份原理图都符合要求。只有最后一份通过了联合检查。'),
    @('同步副本   /   编辑器逐项核验','在同步副本上，检查器和编辑器读到的九十八个引脚分组完全一致。'),
    @('同步副本   /   编辑器逐项核验','还逐一核对了七百二十一个物理焊盘。铜箔是否布通，需要另查。'),
    @('用自己的两版工程复核','打开离线工作台，选择两个完整工程，填好这次允许的改动。'),
    @('用自己的两版工程复核','点击具体引脚，回查原始记录。也可以保存报告，交给同事复核。')
)
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    & node scripts/report-eco.mjs $Cases (Join-Path $Work 'reports')
    if($LASTEXITCODE){throw 'Board evidence failed'}
    $indexA=Read-PageJson 'evidence/multipage/base/readback.json'
    $indexB=Read-PageJson 'evidence/multipage/local/readback.json'
    foreach($caseId in 'base','value','miswire','local','global'){
        $proof=Read-PageJson "evidence/multipage/$caseId/readback.json"
        $sourceDir="examples/multipage/$caseId"
        if(!$proof.completeMatch -or (Get-FileHash -LiteralPath "$sourceDir/DividerFilter.eprj3").Hash -ne $proof.indexSHA256 -or
          (Get-FileHash -LiteralPath "evidence/multipage/$caseId/editor.net").Hash -ne $proof.rawNetlistSHA256){throw 'Input evidence mismatch'}
        foreach($p in $proof.pages){
            if((Get-FileHash -LiteralPath "$sourceDir/sch/Schematic1/$($p.name).esch2").Hash -ne $p.sha256){throw 'Input page mismatch'}
        }
    }
    $scope=Read-TestReport 'local' 'unchanged' 1
    $outputSignal=$scope.crossPage.signals | Where-Object name -eq 'OUT'
    if(!$outputSignal.before.connected -or $outputSignal.after.connected -or
        $indexA.pages[0].sha256 -ne $indexB.pages[0].sha256 -or $indexA.pages[1].sha256 -ne $indexB.pages[1].sha256){throw 'Unexpected scope change'}
    $outPins=$outputSignal.before.rows.pins -join '   '
    $localPins1=$outputSignal.after.rows[0].pins -join '   '
    $localPins2=$outputSignal.after.rows[1].pins -join '   '
    $value=Read-TestReport 'value' 'c1-1uf' 0
    $miswire=Read-TestReport 'miswire' 'c1-1uf' 1
    $oldCap=($miswire.before.components | Where-Object designator -eq 'C1').value
    $newCap=($miswire.after.components | Where-Object designator -eq 'C1').value
    $misPin=$miswire.endpoints | Where-Object pin -eq 'C1.1'
    $returnPin=$miswire.endpoints | Where-Object pin -eq 'C1.2'
    $missing=Read-TestReport 'page-missing' 'r301-pullup' 1 -Board
    $wrong=Read-TestReport 'page-wrong' 'r301-pullup' 1 -Board
    $sync=Read-TestReport 'page-synced' 'r301-pullup' 0 -Board
    $pad1=($wrong.endpoints | Where-Object pin -eq 'R301.1').after
    $pad2=($wrong.endpoints | Where-Object pin -eq 'R301.2').after
    $netResult=Read-PageJson 'evidence/cross-domain/page-synced-netlist.json'
    $pcbResult=Read-PageJson 'evidence/cross-domain/page-synced-pcb.json'
    if($netResult.checks.endpointGroups.editorCount -ne 98 -or $pcbResult.physicalPads.editorCount -ne 721 -or
       $pad2.pads[0].net -ne 'GND' -or $pad2.schematicNet -ne 'NRST' -or $misPin.after.schematicNet -ne 'VIN'){throw 'Narration no longer matches results'}
    $frames=[Collections.Generic.List[Drawing.Bitmap]]::new()
    for ($i=0;$i -lt $scenes.Count;$i++){
        $still=Draw-Scene $i $scenes[$i][0] $scenes[$i][1]
        $frames.Add($still)
        $still.Save((Join-Path $Work "cue-$i.png"),[Drawing.Imaging.ImageFormat]::Png)
    }
    if($ProofsOnly){return}
    $voiceSynth=[Speech.Synthesis.SpeechSynthesizer]::new()
    $voiceSynth.SelectVoice($Voice)
    $voiceSynth.Rate=1
    $format=[Speech.AudioFormat.SpeechAudioFormatInfo]::new(24000,[Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[Speech.AudioFormat.AudioChannel]::Mono)
    $narration=[IO.File]::Create((Join-Path $Work 'narration.raw'))
    $cueLengths=[Collections.Generic.List[int]]::new()
    $captions=[Collections.Generic.List[string]]::new()
    $captions.Add('WEBVTT')
    $captions.Add('')
    $total=0
    try {
        foreach($scene in $scenes) {
            $wave=Join-Path $Work ('line-'+$cueLengths.Count+'.wav')
            $voiceSynth.SetOutputToWaveFile($wave,$format)
            $voiceSynth.Speak($scene[1])
            $voiceSynth.SetOutputToNull()
            $pcm=Read-VoicePcm $wave
            $bytesPerFrame=48000/$fps
            $count=[int][Math]::Ceiling($pcm.Length/$bytesPerFrame)+12
            $narration.Write([byte[]]::new(4*$bytesPerFrame))
            $narration.Write($pcm,0,$pcm.Length)
            $narration.Write([byte[]]::new(($count-4)*$bytesPerFrame-$pcm.Length))
            $cueLengths.Add($count)
            $captions.Add((Get-CueTime $total)+' --> '+(Get-CueTime ($total+$count)))
            $captions.Add($scene[1])
            $captions.Add('')
            $total+=$count
        }
    } finally { $narration.Dispose(); $voiceSynth.Dispose() }
    [IO.File]::WriteAllText((Join-Path $Work 'pages.vtt'),($captions -join [char]10))
    Write-Output "Frames $total / $fps fps"
    $outputFile=Join-Path $Work 'pages.mp4'
    $ff=[Diagnostics.ProcessStartInfo]::new($Ffmpeg)
    $ff.UseShellExecute=$false
    $ff.CreateNoWindow=$true
    $ff.RedirectStandardInput=$true
    foreach($arg in @('-nostdin','-hide_banner','-loglevel','error','-n','-f','rawvideo','-pixel_format','bgra',
       '-video_size','1600x900','-framerate','24','-i','pipe:0','-f','s16le','-ar','24000','-ac','1','-i',
       (Join-Path $Work 'narration.raw'),'-map','0:v:0','-map','1:a:0','-c:v','libx264','-pix_fmt','yuv420p',
       '-preset','veryfast','-crf','18','-threads','4','-af','loudnorm=I=-16:TP=-1.5:LRA=7','-c:a','aac',
       '-b:a','112k','-ar','48000','-movflags','+faststart',$outputFile)){$ff.ArgumentList.Add($arg)}
    $encoder=[Diagnostics.Process]::Start($ff)
    $output=$encoder.StandardInput.BaseStream
    $rawFrame=[byte[]]::new(4*$width*$height)
    $bitmap=[Drawing.Bitmap]::new($width,$height,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $canvas=[Drawing.Graphics]::FromImage($bitmap)
    $canvas.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $pos=0
    try {
        for($i=0;$i -lt $scenes.Count;$i++){
            for($k=0;$k -lt $cueLengths[$i];$k++){
                $canvas.DrawImageUnscaled($frames[$i],0,0)
                $pct=$k/$cueLengths[$i]
                Draw-Box 0 893 ([Math]::Round(1600*($pos+1)/$total)) 7 $mint
                if($i -lt 2) {
                    $x=if($i -eq 0){281+953*(($pct*2)%1)}else{281+472*(($pct*2)%1)}
                    Draw-Point $x 476 13 $green
                    Draw-Point $x 476 8 '#FFF0AB'
                } elseif($i -in 2,3,6,7,10,11) {
                    $row=(@{2=0;3=2;6=0;7=1;10=1;11=2})[$i]
                    $top=299+105*$row
                    if($i -eq 2 -and $pct -gt 0.5){$top+=105}
                    $shade=if($i -in 3,7,10){$rust}else{$green}
                    Draw-Box 84 $top 8 94 $shade
                    Draw-Box 103 ($top+98) ([Math]::Min(1387,1387*$pct*2)) 3 $shade
                } elseif ($i -in 4,5) {
                    if($i -eq 4){Draw-Line 112 483 (112+[Math]::Min(567,1100*$pct)) 483 $green 5}
                    else{Draw-Line 854 618 (854+[Math]::Min(278,600*$pct)) 618 $rust 5}
                } elseif ($i -in 8,9) {
                    $zoom=17+6*[Math]::Sin($pct*4*[Math]::PI)
                    $color=if($i -eq 8){$green}else{$rust}
                    $xx=if($i -eq 8){282}else{1355}
                    $yy=if($i -eq 8){605}else{527}
                    Draw-Point $xx $yy $zoom $color
                    Draw-Point $xx $yy 9 $white
                } elseif ($i -in 12,13) {
                    $stat=if($i -eq 12){[Math]::Min(2,[int][Math]::Floor(3*$pct))}else{3}
                    Draw-Box (68+$stat*371) 556 351 7 $green
                } else {
                    $jj=if($i -eq 14 -and $pct -lt 0.45){0}elseif($i -eq 14){1}else{2}
                    Draw-Box 74 (232+$jj*140) 8 111 $green
                }
                Write-PageFrame $bitmap $output
                $pos++
            }
        }
    } finally {
        $output.Close()
        $encoder.WaitForExit()
        $canvas.Dispose()
        $bitmap.Dispose()
        $status=$encoder.ExitCode
        $encoder.Dispose()
    }
    if ($status -ne 0 -or $pos -ne $total){throw 'Encoding failed'}
    & $Ffmpeg -nostdin -v error -xerror -i $outputFile -map 0:v:0 -map 0:a:0 -f null -
    if($LASTEXITCODE){throw 'Decode check failed'}
    Write-Output $outputFile
} finally {
    foreach($item in $frames){$item.Dispose()}
    foreach($dict in $fonts,$inks,$pens){foreach($item in $dict.Values){$item.Dispose()}}
    Pop-Location
}
