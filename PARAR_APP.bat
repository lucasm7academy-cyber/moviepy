@echo off
setlocal
chcp 65001 >nul
title MoviePy Studio - Parar App

echo Parando o servidor do MoviePy Studio (porta 8090)...
powershell -NoProfile -Command "$alvos = @(); $pids = Get-NetTCPConnection -LocalPort 8090 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess; foreach ($procId in $pids) { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $procId) -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -match 'main\.py') { $alvos += $procId } }; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.Name -match '^python' -and $_.CommandLine -match 'main\.py' -and $_.CommandLine -match 'moviepy' } | ForEach-Object { $alvos += $_.ProcessId }; $alvos = $alvos | Select-Object -Unique; if ($alvos) { foreach ($procId in $alvos) { Write-Host ('Encerrando PID ' + $procId); Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue } } else { Write-Host 'Nenhum servidor do MoviePy Studio encontrado.' }"

echo Pronto.
endlocal
exit /b 0
