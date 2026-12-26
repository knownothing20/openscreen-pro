<p align="center">
  <img src="public/openscreen.png" alt="OpenScreen" width="64" />
</p>

# OpenScreen Pro

基于 OpenScreen 2.5.0 的 Windows 增强版，开发主线为 `main`。可以只录一个窗口里的某块区域，切到其他应用继续工作，再把长录屏按标记拆成多个视频。

[从源码启动](#从源码启动) · [窗口录制指南](docs/windows-window-recording.md) · [版本说明](docs/releases/2.5.0-windows.md) · [参考项目与致谢](#参考项目与致谢)

## 只录窗口里的一个区域

1. 展开悬浮窗，点击录制源，切换到「窗口」。选中目标卡片。如果窗口已最小化，先点「还原并预览」。
2. 点击左下角「框选窗口区域」。直接点「共享」会选整个窗口。拖动选框或输入像素坐标，常用区域可以命名保存。
3. 下次载入预设时先看预览。比如上次收起了聊天侧栏，这次展开了，就要检查选框是否仍对准正文。窗口尺寸不同需要重新框选。
4. 需要定时结束时，在齿轮菜单设置「本次定时保存」。录制中可切换到其他应用，用控制条上的四角图标查看边框，用画中画图标查看录到的内容。

**目标窗口可以被遮挡，请保持窗口大小且不要最小化。** 改变尺寸、最小化或关闭目标窗口会提前结束录制，并尽量保存已录部分。布局变化只会提醒，无法保证识别所有侧栏变化，也不会自动遮挡画面。定时按录制时长计算，不检测视频是否播完。

## 录制、剪辑与导出

| 场景 | 操作 |
| --- | --- |
| 临时录一段 | 使用托盘、Mini 悬浮窗或极速录屏，可选择录完仅保存。开启系统音频后，可在窗口框选页限制为目标应用及其子进程的声音。 |
| 制作操作教程 | 在「剪辑效果」里添加定格、运镜、按键卡片、标题和音效。旁白可倒计时录制并试听，AI 剪辑可先预览再应用。 |
| 调整摄像头 | 有摄像头轨道时，打开「布局 → 摄像头画面」，调整补光、柔肤、色温和饱和度。原始素材保持不变。 |
| 拆分长视频 | 在「导出 → 批量导出」按片段、标记或自选范围拆分，逐段命名，查看进度或取消。取消后保留已完成文件。 |
| 脚本录制 | 用 [Windows 窗口命令行](docs/windows-window-recording.md#无界面录制)核对窗口和预设，指定区域、时长及音源。通用录制与工程渲染见 [CLI 文档](docs/cli.md)。 |

## 从源码启动

以下以 Windows x64 为例。上游网站和应用商店的下载对应上游版本。本仓库的 Windows 增强功能请从 `main` 构建。

已完成构建时，双击 [OpenScreen-2.5-Preview.cmd](OpenScreen-2.5-Preview.cmd)。保留这个入口名称是为了继续使用 `%LOCALAPPDATA%\OpenScreen-2.5-Preview` 下的偏好、预设和录制库。该入口只启动已有构建。

首次构建请准备 [package.json](package.json) 指定的 Node.js 22.22.1 和 npm 10.9.4、Visual Studio C++ 构建工具、Windows SDK、CMake、Ninja、Rust MSVC 工具链和 LLVM。核对 [libclang 路径](crates/.cargo/config.toml)，在仓库根目录依次执行，遇到错误先停止排查。

```powershell
npm ci
npm run build:native:win
npm run fetch:ffmpeg
npm run fetch:onnxruntime
npm run stage:vcomp
npm run build:native:compositor
npm run build-vite
npm run build:hygiene
.\OpenScreen-2.5-Preview.cmd
```

更新前端后可用 `.\OpenScreen-Dev.cmd -Check` 检查构建是否过期。修改原生代码后还需重新构建相应模块。更多细节见[构建与打包说明](technical-documentation/engineering/build-and-packaging.md)。

旧工程请先用副本打开。v9 工程不保证能在 2.0 中打开，恢复旧版时还需保留原始媒体。详见[兼容与回退记录](docs/reports/OPENSCREEN-2.5-WINDOWS-COMPATIBILITY.md)。

## 参考项目与致谢

| 项目 | 与本项目的关系 |
| --- | --- |
| [Siddharth Vaddem / OpenScreen](https://github.com/siddharthvaddem/openscreen) | 原始开源项目，奠定录屏、自动缩放与演示视频编辑的基础。 |
| [getopenscreen / OpenScreen v2.5.0](https://github.com/getopenscreen/openscreen/releases/tag/v2.5.0) | 直接代码上游。本版以 [3da3499](https://github.com/getopenscreen/openscreen/tree/3da34992a33dfa6392370dc31619cc252c1e3386) 为兼容基线，合入应用源码、依赖与原生模块，保留本地 Windows 录制和编辑功能。 |
| [laogou717 / DogSC](https://github.com/laogou717/dogsc) · [使用指南](https://laogou717.github.io/dogsc/guide.html) | 功能与交互参考，涵盖定格、运镜、按键提示、音效、旁白和 AI 剪辑预览。这里列的是产品设计参考，Windows 实现沿用本项目的录制和合成流程。 |
| [Recordly 的早期 MIT 代码](THIRD-PARTY-NOTICES.md#recordly--helper-code) | 上游沿用的部分缩放、运动平滑、自定义光标和原生采集辅助代码。许可范围以第三方声明为准。 |
| [Microsoft Windows Classic Samples](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/) | 应用音频采集的技术参考，按目标进程及其子进程录音。 |
| [Screen Studio](https://screen.studio/) | 原版 OpenScreen 提到的演示录屏产品参考。 |

项目采用 [MIT 许可证](LICENSE)。依赖、素材与第三方代码的版权和许可见[第三方声明](THIRD-PARTY-NOTICES.md)。如需查阅此前的跨平台安装说明，可查看[原英文 README](https://github.com/knownothing20/openscreen-pro/blob/0bf653d4d553370b5ea8beab16bd4dcd8ae20bde/README.md)。
