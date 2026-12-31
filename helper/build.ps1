# 编译两个原生助手（只需系统自带的 .NET Framework 4 csc，不用装任何 SDK），并准备本地 OCR 文件：
#   helper.exe  鼠标取词（Helper.cs）
#   shot.exe    截图翻译 / 滚动截图 / 标注 / 贴图（shot\*.cs）
#   两个都带上 Common.cs（行协议、stdin 命令、切窗口）和 Native.cs（Win32 声明）
#   ocr\        截图识字用的 PP-OCRv5 mobile 模型（RapidOCR 转的 ONNX）+ ONNX Runtime + VC++ 运行库
#               第一次运行时下载并校验 SHA-256，之后跳过；不入库（.gitignore）
# 用法：pwsh helper\build.ps1（CI 与本地相同）
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$gac = "C:\Windows\Microsoft.NET\assembly\GAC_MSIL"
$uia = @(
  "/r:$gac\UIAutomationClient\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationClient.dll",
  "/r:$gac\UIAutomationTypes\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationTypes.dll"
)

$shared = "$here\Common.cs", "$here\Native.cs"
& $csc /nologo /target:winexe "/out:$here\helper.exe" "$here\Helper.cs" @shared @uia
if ($LASTEXITCODE -ne 0) { throw "helper.exe 编译失败" }

$shotRefs = $uia + @(
  "/r:$gac\WindowsBase\v4.0_4.0.0.0__31bf3856ad364e35\WindowsBase.dll",
  "/r:System.Windows.Forms.dll",
  "/r:System.Drawing.dll"
)
& $csc /nologo /target:winexe /optimize+ "/out:$here\shot.exe" (Get-ChildItem "$here\shot\*.cs").FullName @shared @shotRefs
if ($LASTEXITCODE -ne 0) { throw "shot.exe 编译失败" }

# ---------- 本地 OCR 文件 ----------
$ocr = Join-Path $here "ocr"
New-Item -ItemType Directory -Force $ocr | Out-Null

function Test-Hash($path, $sha256) {
  (Test-Path $path) -and ((Get-FileHash $path -Algorithm SHA256).Hash -eq $sha256.ToUpperInvariant())
}

$models = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master"
$files = @(
  @{ Name = "det.onnx"; Url = "$models/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx"; Sha = "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae" },
  @{ Name = "rec.onnx"; Url = "$models/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx"; Sha = "5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5" },
  @{ Name = "dict.txt"; Url = "$models/paddle/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile/ppocrv5_dict.txt"; Sha = "d1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b" }
)
foreach ($f in $files) {
  $path = Join-Path $ocr $f.Name
  if (Test-Hash $path $f.Sha) { continue }
  Write-Host "下载 $($f.Name)"
  Invoke-WebRequest $f.Url -OutFile $path -UseBasicParsing
  if (-not (Test-Hash $path $f.Sha)) { Remove-Item $path; throw "$($f.Name) 校验失败" }
}

# ONNX Runtime（CPU，win-x64）：从 NuGet 包里取 onnxruntime.dll
$ortVersion = "1.31.1"
$ortSha = "cb2fa518b18356617f6f9f460c012501da2819ec7e5c1d80bd8f5de20492db0c"
$ortDll = Join-Path $ocr "onnxruntime.dll"
if (-not (Test-Hash $ortDll $ortSha)) {
  Write-Host "下载 ONNX Runtime $ortVersion"
  $pkg = Join-Path ([IO.Path]::GetTempPath()) "onnxruntime.$ortVersion.nupkg"
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/$ortVersion/microsoft.ml.onnxruntime.$ortVersion.nupkg" -OutFile $pkg -UseBasicParsing
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($pkg)
  try {
    $entry = $zip.GetEntry("runtimes/win-x64/native/onnxruntime.dll")
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $ortDll, $true)
  } finally { $zip.Dispose() }
  Remove-Item $pkg
  if (-not (Test-Hash $ortDll $ortSha)) { Remove-Item $ortDll; throw "onnxruntime.dll 校验失败" }
}

# onnxruntime.dll 依赖的 VC++ 运行库：随程序带一份（应用本地部署，没装运行库的电脑也能用）
foreach ($name in "msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll") {
  $src = Join-Path $env:SystemRoot "System32\$name"
  if (-not (Test-Path $src)) { throw "缺少 $src（装 VC++ 2015-2022 x64 运行库）" }
  Copy-Item $src (Join-Path $ocr $name) -Force
}
