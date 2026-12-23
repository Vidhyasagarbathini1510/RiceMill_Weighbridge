$ErrorActionPreference = "Continue"

Write-Host "Restarting WIA Service (stisvc)..."
try {
  Restart-Service -Name "stisvc" -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
} catch {
  Write-Host "Restart service error: $($_.Exception.Message)"
}

$dm = New-Object -ComObject WIA.DeviceManager
Write-Host "WIA DeviceInfos count after refresh: $($dm.DeviceInfos.Count)"
foreach ($info in $dm.DeviceInfos) {
  Write-Host "DeviceID: $($info.DeviceID)"
  Write-Host "Name: $($info.Properties.Item('Name').Value)"
}
