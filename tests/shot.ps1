# Saves a picture of the screen. pwsh -File tests/shot.ps1 FILE
param([string]$File)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$area = [System.Windows.Forms.SystemInformation]::VirtualScreen
$picture = [System.Drawing.Bitmap]::new($area.Width, $area.Height)
[System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
$picture.Save([System.IO.Path]::Combine((Get-Location).Path, $File))
