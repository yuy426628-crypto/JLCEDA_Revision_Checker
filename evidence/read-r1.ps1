#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][string]$ProjectPath,
    [string]$CliPath = (Get-Command lceda-pro.exe -CommandType Application).Source
)

$ErrorActionPreference = 'Stop'
$index = Get-Item -LiteralPath $ProjectPath
if ($index.PSIsContainer -or $index.Extension -ne '.eprj3') {
    throw 'Pass the complete path to the .eprj3 project index.'
}

function Invoke-EdaCli([string[]]$Arguments) {
    $start = [Diagnostics.ProcessStartInfo]::new($CliPath)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = [Text.Encoding]::UTF8
    $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::Start($start)
    try {
        $output = $process.StandardOutput.ReadToEndAsync()
        $errors = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(60000)) {
            throw "CLI timed out during $($Arguments[0])."
        }
        $json = $output.GetAwaiter().GetResult()
        $err = $errors.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { throw "CLI failed: $json $err" }
        $response = $json | ConvertFrom-Json
        if ($response.ok -ne $true) { throw "CLI returned: $json $err" }
        return $response
    } finally {
        $process.Dispose()
    }
}

$readComponent = @'
const delay = () => new Promise(resolve => setTimeout(resolve, 250));
let project;
let pages;
for (let i = 0; i < 60; i++) {
    project = await eda.dmt_Project.getCurrentProjectInfo();
    pages = (project?.data || []).flatMap(board => board.schematic?.page || []);
    if (pages.length) break;
    await delay();
}
if (pages.length !== 1 || pages[0].name !== 'P1') {
    throw new Error('Expected exactly one schematic page named P1');
}
const page = pages[0];
await eda.dmt_EditorControl.openDocument(page.uuid);
let doc;
for (let i = 0; i < 60; i++) {
    doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    if (doc?.uuid === page.uuid && doc.parentProjectUuid === project.uuid) break;
    await delay();
}
if (doc?.uuid !== page.uuid || doc.parentProjectUuid !== project.uuid) {
    throw new Error('Could not verify active project and page');
}
const components = await eda.sch_PrimitiveComponent.getAll();
const matches = components.filter(c => c.getState_Designator() === 'R1');
if (matches.length !== 1) throw new Error('Expected one R1, found ' + matches.length);
const r1 = matches[0];
const rawValue = r1.getState_OtherProperty()?.Value;
if (typeof rawValue !== 'string' || !rawValue.trim()) throw new Error('Missing R1 Value');
return {
    clientVersion: eda.sys_Environment.getEditorCurrentVersion(),
    projectUuid: project.uuid, page: page.name, pageUuid: doc.uuid,
    primitiveId: r1.getState_PrimitiveId(), designator: r1.getState_Designator(),
    field: 'otherProperty.Value', rawValue
};
'@

$previous = (Invoke-EdaCli @('session', 'list')).value
$opened = (Invoke-EdaCli @('open', '--path', $index.FullName, '--headless', 'true')).value
$session = $opened.sessionId
if (-not $session -or $session -in @($previous.sessionId)) {
    throw 'CLI did not create a fresh session.'
}
try {
    $sessions = (Invoke-EdaCli @('session', 'list')).value
    $actual = @($sessions | Where-Object sessionId -eq $session)
    if ($actual.Count -ne 1 -or -not $actual[0].path -or
        [IO.Path]::GetFullPath($actual[0].path) -ne $index.FullName) {
        throw "Session $session did not open $($index.FullName)."
    }
    $result = (Invoke-EdaCli @('invoke', '--session', $session, '--ext-uuid', 'eda',
            '--timeout', '45000', '--code', $readComponent)).value
    if ($result.designator -ne 'R1' -or -not $result.rawValue) {
        throw "CLI did not return an R1 value: $($result | ConvertTo-Json -Depth 5)"
    }
    [ordered]@{
        readAt = [DateTimeOffset]::Now.ToString('o')
        projectPath = $actual[0].path
        sessionId = $session
        readback = $result
    } | ConvertTo-Json -Depth 5
} finally {
    $null = Invoke-EdaCli @('session', 'close', '--session', $session, '--destroy')
}
