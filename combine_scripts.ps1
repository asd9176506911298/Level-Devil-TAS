# Combine several frida scripts (DebugMenu, TAS, ...) into one combined.js.
# frida-inject only loads one -s script, so the bat runs this first and loads combined.js.
# Each script is wrapped so that (a) their top-level const/let names cannot collide and
# (b) one script throwing at startup does not stop the others.
$names = @('enable_debug.js', 'LevelDevilTAS.js')   # add more files here

$out = New-Object System.Collections.Generic.List[string]
foreach ($n in $names) {
    $p = Join-Path $PSScriptRoot $n
    if (Test-Path $p) {
        $out.Add('(function () { try {')
        $out.Add([System.IO.File]::ReadAllText($p))
        $out.Add("} catch (e) { console.log('[$n] failed: ' + e + (e.stack ? '\n' + e.stack : '')); } })();")
        Write-Host "included $n"
    } else {
        Write-Host "skipped  $n (not found)"
    }
}
$enc = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'combined.js'), ($out -join "`n"), $enc)
