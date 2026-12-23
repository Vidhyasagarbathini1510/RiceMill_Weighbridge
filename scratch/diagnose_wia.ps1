$ErrorActionPreference = "Continue"

Write-Host "=== 1. Querying WIA.DeviceManager ==="
try {
  $dm = New-Object -ComObject WIA.DeviceManager
  Write-Host "Total WIA DeviceInfos count: $($dm.DeviceInfos.Count)"
  foreach ($info in $dm.DeviceInfos) {
    Write-Host "Type: $($info.Type)"
    Write-Host "DeviceID: $($info.DeviceID)"
    Write-Host "Name: $($info.Properties.Item('Name').Value)"
    Write-Host "Description: $($info.Properties.Item('Description').Value)"
    Write-Host "------------------------------------"
  }
} catch {
  Write-Host "WIA Error: $($_.Exception.Message)"
}

Write-Host "`n=== 2. Checking PnP / USB Scanner Devices in Windows ==="
Get-PnpDevice -Class "Image" | Select-Object Status, Class, FriendlyName, InstanceId | Format-Table -AutoSize

Write-Host "`n=== 3. Checking WIA Service Status ==="
Get-Service -Name "stisvc" | Select-Object Status, Name, DisplayName | Format-Table -AutoSize
