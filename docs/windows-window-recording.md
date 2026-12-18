# Windows 窗口区域录制

## 录微信视频号

1. 打开独立播放窗口，调到需要的大小。先让播放控件消失。
2. 在 OpenScreen 展开控制条，点击当前录制源，切到「窗口」。单击播放器卡片，再点左下角「框选窗口区域」。直接点「共享」会选整个窗口。
3. 在静态预览里拖出矩形。下方显示成片像素数，宽高向内取偶数。确认后回到浮窗，检查显示的是「窗口区域」。如需干净画面，关闭摄像头和麦克风。窗口区域不记录鼠标轨迹。
4. 需要播放器声音时，开启浮窗的「系统音频」。如需隔离其他应用，同时在框选页勾选「仅录此应用及其子进程的声音」。系统音频关着时，这个复选框不会开启录音。仅应用模式无法启动时不会扩大到系统混音。多进程播放器若通过兄弟进程播放，可能仍然无声，先录一小段试听。
5. 点齿轮，在「本次定时保存」填时、分、秒。例如 8 分 35 秒填 00 / 08 / 35。全零关闭定时。开始后计时，暂停不计入。到点直接保存，下一条恢复不限时。手动提前停止仍按原保存偏好处理。
6. 保持窗口未最小化并正常播放。可以移动、遮挡和切去别的软件。调整大小、最小化、隐藏或关闭时自动停止并保留已录部分。跨屏移动造成尺寸变化也会触发保护。原窗口失效后，请重新选择，软件不会自动改录桌面。

定时依据录制时长。缓冲、暂停播放、循环和倍速变化可能让视频结束时间改变。应用自身后台停播或受保护内容黑屏时，录屏程序不会绕开限制。

## 无界面录制

本机 Skill 为 `$openscreen-recorder`，版本 1.0.0。可提供标注截图并说明目标窗口、时长、音源和目录。示例请求为「用 $openscreen-recorder 录微信视频号独立窗口，按图里的红框录 8 分 35 秒，只要应用声音，保存到我的视频目录」。

Windows 桌面需已登录。命令行使用本地 WGC，依赖 Node、ffmpeg 和 ffprobe。命令行不弹出编辑器，不修改浮窗偏好。与现有 Electron CLI 的全窗口录制命令分开使用。

在项目根目录执行以下 PowerShell 示例。把句柄替换为目标窗口十进制 HWND，按预览调整坐标，输出路径须为新文件。

```powershell
$cli = '.\scripts\openscreen-window.mjs'
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*视频号*' } | Select-Object Id, MainWindowTitle, MainWindowHandle
$hwnd = Read-Host '目标 HWND'
$preview = node $cli preview --hwnd $hwnd --output .\preview.png | ConvertFrom-Json
if ($preview.event -ne 'preview') { throw '窗口预览失败' }
$preview
```

核对 PNG 后，提供原始像素坐标 x,y,宽,高。最小尺寸为 16×16，宽高为偶数。时长单位为秒，支持 30 或 60 帧。音源可选 app、off 或 system，默认无声。

```powershell
node $cli record --hwnd $hwnd --frame $preview.frame --crop 40,80,360,228 --duration 515 --audio app --fps 30 --output .\clip.mp4
```

标准输入写入 stop 并回车可提前保存。done 表示按时完成并验证基本媒体信息，partial 表示保存了部分内容或媒体信息不符，error 时先检查临时文件和错误信息。勿对不明结果重复录制。

本次参考上游的 [录制 Skill](https://github.com/getopenscreen/openscreen/blob/211cfab73c777d37fb39f1400e1170b10bd1cb71/plugin/skills/openscreen-capture/SKILL.md) 和[按录制任务确认保存](https://github.com/getopenscreen/openscreen/blob/211cfab73c777d37fb39f1400e1170b10bd1cb71/electron/mcp/recording-completion.ts)，在本地使用独立进程和确切输出路径验证完成。没有启用 MCP 服务。音频隔离采用 [Windows 进程树回环采集](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/)。
