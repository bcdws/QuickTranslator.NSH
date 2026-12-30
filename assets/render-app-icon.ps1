# Export the hand-tuned PNG frames from the multi-resolution Windows icon.
$ErrorActionPreference = 'Stop'
$ico = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'app.ico'))
$count = [BitConverter]::ToUInt16($ico, 4)
foreach ($size in 32, 128) {
    for ($i = 0; $i -lt $count; $i++) {
        $entry = 6 + 16 * $i
        if ($ico[$entry] -eq $size -and $ico[$entry + 1] -eq $size) { break }
    }
    if ($i -eq $count) { throw "Missing ${size}px frame in app.ico" }

    $length = [BitConverter]::ToUInt32($ico, $entry + 8)
    $offset = [BitConverter]::ToUInt32($ico, $entry + 12)
    if ([BitConverter]::ToString($ico, $offset, 8) -ne '89-50-4E-47-0D-0A-1A-0A') {
        throw "The ${size}px frame in app.ico must be PNG-encoded."
    }
    $png = [byte[]]::new($length)
    [Array]::Copy($ico, $offset, $png, 0, $length)
    [IO.File]::WriteAllBytes((Join-Path $PSScriptRoot "app-$size.png"), $png)
}
