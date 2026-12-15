param([string]$Destination = (Join-Path $PSScriptRoot '../tests/fixtures/ocr'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Path $Destination -Force | Out-Null

# Synthetic documents only; no real identity, meter account or location data.
$cards = @{
    'identity-front-layout.png' = @(
        'DỮ LIỆU KIỂM THỬ',
        'Số: 000000000000',
        'Họ và tên / Full name: NGƯỜI KIỂM THỬ',
        'Ngày sinh / Date of birth: 01/01/2000',
        'Giới tính: Nữ       Quốc tịch: Việt Nam',
        'Nơi cư trú / Place of residence:',
        'THÔN GIẢ LẬP',
        'XÃ KIỂM THỬ, TỈNH MÔ PHỎNG'
    )
    'identity-back-residence.png' = @(
        'DỮ LIỆU KIỂM THỬ',
        'Ngày cấp / Date of issue: 01/07/2024',
        'Nơi cư trú / Place of residence:',
        'THÔN GIẢ LẬP',
        'XÃ KIỂM THỬ, TỈNH MÔ PHỎNG',
        'Nơi cấp: CƠ QUAN GIẢ LẬP'
    )
}
foreach ($entry in $cards.GetEnumerator()) {
    $bitmap = [Drawing.Bitmap]::new(1500, 60 + $entry.Value.Count * 75)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $font = [Drawing.Font]::new('Arial', 32, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
    try {
        $graphics.Clear([Drawing.Color]::White)
        $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $y = 30
        foreach ($line in $entry.Value) { $graphics.DrawString($line, $font, [Drawing.Brushes]::Black, 40, $y); $y += 75 }
        $bitmap.Save((Join-Path $Destination $entry.Key), [Drawing.Imaging.ImageFormat]::Png)
    }
    finally { $font.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }
}
