' run_rclone.vbs
Set WshShell = CreateObject("WScript.Shell")
' The "0" at the end tells Windows to hide the window entirely
WshShell.Run "D:\rclone\rclone.exe rcd --rc-allow-origin * --rc-addr localhost:5572 --rc-no-auth --config ""C:\Users\Meghana Rodd\AppData\Roaming\rclone\rclone.conf"" -vv", 0, False