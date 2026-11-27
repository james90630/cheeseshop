# Desktop icons for Cheese Shop and the G-code Scanner. They open the installed copies next to
# this repo (Documents\Projects\Cheese Shop\cheeseshop.html and gscan.html), which
# `python build.py --install` keeps up to date. Run again any time; it overwrites the shortcuts.
#     powershell -ExecutionPolicy Bypass -File tools\desktop_icons.ps1
$repo = Split-Path -Parent $PSScriptRoot
$base = Split-Path -Parent $repo
$desk = [Environment]::GetFolderPath("Desktop")
$shell = New-Object -ComObject WScript.Shell
$links = @(
    @{ Name = "Cheese Shop";    Page = "cheeseshop.html"; Icon = "cheeseshop.ico"; Note = "Cheese Shop: CNC operations to G-code" },
    @{ Name = "G-code Scanner"; Page = "gscan.html";      Icon = "gscan.ico";      Note = "G-code Scanner: find and fix G-code mistakes, check feeds and speeds" }
)
foreach ($l in $links) {
    $target = Join-Path $base $l.Page
    if (-not (Test-Path $target)) { Write-Output "missing $target (run python build.py --install)"; continue }
    $lnk = $shell.CreateShortcut((Join-Path $desk ($l.Name + ".lnk")))
    $lnk.TargetPath = $target
    $lnk.WorkingDirectory = $base
    $lnk.IconLocation = (Join-Path $repo ("icons\" + $l.Icon)) + ",0"
    $lnk.Description = $l.Note
    $lnk.Save()
    Write-Output ("made " + $l.Name + " -> " + $target)
}
