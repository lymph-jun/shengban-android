# 声伴 VoiceMate · Android 工程说明

本目录是「声伴」Android 应用（包名 `com.voicemate.app`，版本 1.0.1 / versionCode 2）的完整源码。
它是一个**内嵌 WebView 的 Android 应用**：界面与逻辑在 `assets/` 中（`index.html`、`css/`、`js/`），
安装后从桌面图标独立运行，无需浏览器（只有调用语音/大模型 API 时才联网）。

## 目录结构

```
.
├─ AndroidManifest.xml            权限（INTERNET、RECORD_AUDIO、MODIFY_AUDIO_SETTINGS）与 Activity 声明
├─ java/com/voicemate/app/MainActivity.java   WebView 壳（麦克风授权、文件选择、外链、后台释放）
├─ res/values/                    应用名「声伴」、深色主题、颜色
├─ res/drawable/                  图标前景/背景（自适应图标）
├─ res/mipmap-anydpi-v26/         自适应图标
├─ assets/                        打包进 APK 的界面与逻辑（index.html、css/、js/）
├─ build.sh                       编译与签名脚本（不包含任何密钥或密码）
├─ README.md                      仓库根说明
├─ README-Android.md              本文件
├─ LICENSE                        MIT 许可证
└─ .gitignore                     忽略密钥、构建产物、媒体与临时文件
```

> `android.jar`（Android SDK 平台库）不在仓库中；构建前请按下方说明提供。

## 主要实现

- 页面加载自 `file:///android_asset/index.html`
- `RECORD_AUDIO` 运行时权限 + `WebChromeClient.onPermissionRequest`：页面录音、语音输入、语音通话可获取麦克风
- `MODIFY_AUDIO_SETTINGS` 普通权限：WebView 的音频采集（WebRTC）启动时需要切换系统音频模式；缺少它可能导致 `getUserMedia` 抛 `NotReadableError`
- `onShowFileChooser`：页面「上传音频 / 视频」选择手机文件
- `setMediaPlaybackRequiresUserGesture(false)`：允许自动播放回复语音
- `setAllowUniversalAccessFromFileURLs(true)`：本地页面可直接 `fetch` 各 API
- `shouldOverrideUrlLoading`：外部 http/https/mailto 链接用系统浏览器打开
- DOM Storage 开启：API Key、音色、聊天记录保存在 App 的本地存储中
- `onStart` / `onStop` / `onDestroy`：切后台/退出时调用页面 `window.__vmReleaseMedia()` 释放麦克风，回前台恢复 WebView
- 不使用 AndroidX 或任何第三方库，只用 Android SDK 自带 API

## 麦克风问题说明（v1.0.1 修复）

针对“直接录音 / 语音输入 / 语音通话均报麦克风被其他应用占用”的问题，v1.0.1 做了以下修改：

1. `AndroidManifest.xml` 增加 `MODIFY_AUDIO_SETTINGS` 权限（普通权限，安装即授予）。
2. `MainActivity.java` 增加 `onStart/onStop` 与 `releaseWebMedia()`，切后台/退出时释放麦克风并暂停 WebView。
3. `js/app.js`：
   - 统一入口 `requestMicStream(owner, constraints)`：启动前中止其他录音/通话/浏览器识别，`micAcquiring` 防重复进入；首次 `getUserMedia` 若抛 `NotReadableError/TrackStartError`，等待 200ms 后用 `{audio: true}` 重试一次。
   - 修正通话“先申请麦克风、后取消聊天录音”的顺序问题，并补充取消声音页“直接录音”。
   - 新增 `abortSampleRecording()` / `abortBrowserSTT()` / `releaseAllMedia()`，在离开页面时释放麦克风。
   - `micErrMsg` 对 `NotReadableError` 改为中性描述并附带原始错误信息。

## 提供依赖的 android.jar

`android.jar` 是 Android SDK 平台库（体积约 27MB），不随本仓库分发，请任选一种方式：

- 如果已安装 Android SDK：`export ANDROID_JAR="$ANDROID_HOME/platforms/android-35/android.jar"`
- 或从 Android SDK Manager 下载 `Android 15 (API 35)` 平台包，取出其中的 `android.jar`
- 或直接复制到仓库根目录 `android.jar`（`.gitignore` 已忽略该文件，不会被提交）

## 构建（Termux / Linux）

Termux 中需要：`openjdk-17 aapt2 d8 apksigner zip unzip`（如 aapt2 报缺少符号，请先安装最新 `libc++`）。
电脑上需要：JDK 17、Android SDK Build-Tools（`aapt2`、`d8`、`apksigner`）在 `PATH` 中。

```bash
export ANDROID_JAR=/path/to/android.jar       # 必需
export KEYSTORE_PASS='你的签名密码'              # 首次会生成密钥库；密码不要写进任何仓库文件
bash build.sh                                  # 产出 ./VoiceMate.apk
```

`build.sh` 的流程：`aapt2 compile` → `aapt2 link` → `javac` → `d8` → 把 `classes.dex` 加入 APK
→ 生成/使用密钥库 → `apksigner sign`（v2/v3 签名）→ `apksigner verify`。

## 签名密钥（重要）

- 脚本默认把密钥库放在 `$HOME/.voicemate/voicemate.keystore`（仓库之外），可通过 `KEYSTORE_PATH` 指定；密钥别名默认为 `voicemate`（可用 `KEY_ALIAS` 修改）。
- **不要把 `.keystore` / `.jks` 文件、密钥密码提交到 Git 仓库**（`.gitignore` 已排除常见扩展名）。
- 首次构建会生成新的密钥库（CN=VoiceMate, O=VoiceMate, C=CN, RSA 2048）；请自行备份密钥库并记住密码。
- Android 升级安装要求**前后签名一致**：换签名后需先卸载旧版本再安装（会丢失 App 本地数据）。
- 如果公开发布 APK，建议把签名密钥保存在安全的地方，不要上传到代码仓库。

## 用 Android Studio 构建（可选）

1. 新建 Empty Activity 工程（包名 `com.voicemate.app`，minSdk 26，compileSdk 35，targetSdk 34）；
2. 用本目录的 `AndroidManifest.xml`、`MainActivity.java`、`res/`、`assets/` 替换对应文件；
3. 确保 assets 位于 `app/src/main/assets/`；
4. 签名与发布请使用你自己的密钥库（Android Studio → Build → Generate Signed Bundle / APK）。

## 说明

- 应用包体积约 65KB；需要联网调用你在 App 内配置的第三方 API。
- 只填 DeepSeek 的 Key 只能文字聊天：DeepSeek API 不提供声音克隆、语音合成、语音识别。
- 默认语音服务商为硅基流动（克隆上传通常免费，需实名认证；合成按字数计费），对话默认 DeepSeek。
