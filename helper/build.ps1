# 编译两个原生助手（只需系统自带的 .NET Framework 4 csc，不用装任何 SDK）：
#   helper.exe  鼠标取词（Helper.cs）
#   shot.exe    截图翻译 / 标注 / 贴图（shot\*.cs）；Windows 自带 OCR 直接引用 System32\WinMetadata 下的 winmd
# 用法：pwsh helper\build.ps1（CI 与本地相同）
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$gac = "C:\Windows\Microsoft.NET\assembly\GAC_MSIL"
$winmd = "C:\Windows\System32\WinMetadata"
$uia = @(
  "/r:$gac\UIAutomationClient\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationClient.dll",
  "/r:$gac\UIAutomationTypes\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationTypes.dll"
)

& $csc /nologo /target:winexe "/out:$here\helper.exe" "$here\Helper.cs" @uia
if ($LASTEXITCODE -ne 0) { throw "helper.exe 编译失败" }

$shotRefs = $uia + @(
  "/r:$gac\WindowsBase\v4.0_4.0.0.0__31bf3856ad364e35\WindowsBase.dll",
  "/r:System.Windows.Forms.dll",
  "/r:System.Drawing.dll",
  "/r:$gac\System.Runtime\v4.0_4.0.0.0__b03f5f7f11d50a3a\System.Runtime.dll",
  # 只为 Windows.Foundation.Rect 这类投影类型；别用它的流扩展方法（AsRandomAccessStream 等绑定 SDK 的合并元数据，系统里没有）
  "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.Runtime.WindowsRuntime.dll",
  "/r:$winmd\Windows.Foundation.winmd",
  "/r:$winmd\Windows.Graphics.winmd",
  "/r:$winmd\Windows.Media.winmd",
  "/r:$winmd\Windows.Storage.winmd",
  "/r:$winmd\Windows.Globalization.winmd"
)
& $csc /nologo /target:winexe /optimize+ "/out:$here\shot.exe" (Get-ChildItem "$here\shot\*.cs").FullName @shotRefs
if ($LASTEXITCODE -ne 0) { throw "shot.exe 编译失败" }
