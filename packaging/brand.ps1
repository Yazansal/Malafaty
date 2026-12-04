param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$Destination = [IO.Path]::GetFullPath($Destination)
[void][IO.Directory]::CreateDirectory($Destination)
$source = [Drawing.Image]::FromFile([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\assets\Malafaty.png')))

function Draw-Logo([int]$Size) {
    $bitmap = [Drawing.Bitmap]::new($Size,$Size,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $bytes = [IO.MemoryStream]::new()
    try {
        $graphics.CompositingMode = 'SourceCopy'
        $graphics.InterpolationMode = 'HighQualityBicubic'
        $graphics.PixelOffsetMode = 'HighQuality'
        $scale = $Size / [double][Math]::Max($source.Width,$source.Height)
        $width = [int][Math]::Round($source.Width * $scale)
        $height = [int][Math]::Round($source.Height * $scale)
        $x = [int][Math]::Floor(($Size - $width) / 2.0)
        $y = [int][Math]::Floor(($Size - $height) / 2.0)
        $graphics.DrawImage($source,$x,$y,$width,$height)
        $bitmap.Save($bytes,[Drawing.Imaging.ImageFormat]::Png)
        return ,$bytes.ToArray()
    } finally { $graphics.Dispose(); $bitmap.Dispose(); $bytes.Dispose() }
}

try {
    [IO.File]::WriteAllBytes((Join-Path $Destination 'Malafaty.png'),(Draw-Logo 512))
    foreach($size in @(44,50,150)) {
        [IO.File]::WriteAllBytes((Join-Path $Destination "Malafaty-$size.png"),(Draw-Logo $size))
    }
    $images = [ordered]@{}
    foreach($size in @(16,24,32,48,64,128,256)){ $images["$size"] = Draw-Logo $size }
    $out = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $Destination 'Malafaty.ico')))
    try {
        $out.Write([uint16]0); $out.Write([uint16]1); $out.Write([uint16]$images.Count)
        $offset = 6+16*$images.Count
        foreach($key in $images.Keys) {
            $edge = [byte]([int]$key % 256)
            $bytes = [byte[]]$images[$key]
            $out.Write($edge); $out.Write($edge); $out.Write([byte]0); $out.Write([byte]0)
            $out.Write([uint16]1); $out.Write([uint16]32)
            $out.Write([uint32]$bytes.Length); $out.Write([uint32]$offset)
            $offset += $bytes.Length
        }
        foreach($key in $images.Keys) { $out.Write([byte[]]$images[$key]) }
    } finally { $out.Dispose() }
} finally { $source.Dispose() }
