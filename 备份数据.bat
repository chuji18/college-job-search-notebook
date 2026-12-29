@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=Get-Date -Format 'yyyyMMdd-HHmm'; $src='%~dp0data'; $dst=Join-Path ([Environment]::GetFolderPath('Desktop')) ('记事本备份-' + $d + '.zip'); Compress-Archive -Path $src -DestinationPath $dst -Force; Write-Host ('已备份到：' + $dst); Start-Sleep -Seconds 2"
