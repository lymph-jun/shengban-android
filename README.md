# 声伴 VoiceMate

> 一款 Android 端 AI 声音复刻与语音陪伴应用：上传一段录音或视频复刻声音，用这个声音和 AI 伙伴文字聊天、语音输入，甚至进行免提语音通话。

- 当前版本：**v1.0.1**（versionCode 2）
- 应用包名：`com.voicemate.app`
- 系统要求：Android 8.0+（minSdk 26，targetSdk 34）
- 开源许可：MIT（见 [LICENSE](LICENSE)）

## 功能

- **声音复刻**：上传录音/视频（也可直接录音），波形可视化截取 5~30 秒片段并试听；核对原文后上传，支持硅基流动、MiniMax、StepFun、ElevenLabs 四家服务商。
- **官方预设音色**：内置上述服务商的多款预设音色，无需克隆即可试听与使用。
- **文字转语音**：用克隆或预设音色朗读文本，可调语速；长文本自动按句切分并顺序合成。
- **AI 角色对话**：支持 DeepSeek、硅基流动、MiniMax、StepFun 及任意 OpenAI 兼容接口；可设定 AI 名字与人设，携带上下文，支持自动朗读与重播。
- **语音输入**：录音后经语音识别转为文字并发送（支持硅基流动 SenseVoice、MiniMax ASR、StepFun ASR 及 OpenAI 兼容接口）。
- **免提语音通话**：自动监听声音，静音约 1.1 秒判定说完 → 语音识别 → 大模型思考 → 用复刻音色回答 → 继续聆听；支持暂停聆听、手动“我说完了”、字幕与通话计时。
- **本地存储**：API Key、音色记录、对话历史仅保存在本机 App 的本地存储中；应用没有后端服务器，不收集、不上传任何数据。

## 下载与安装

- 安装包请在仓库的 **Releases** 页面下载：`https://github.com/lymph-jun/shengban-android/releases`（APK 与源码分开发布）。
- 下载 `VoiceMate.apk` 后点击安装；首次安装需允许「安装未知来源应用」，首次使用录音/通话时在系统弹窗中允许麦克风权限。
- 打开 App →「设置」填写你使用的语音服务与对话大模型 API Key（Key 只保存在本机）→「声音」页克隆/选择音色 →「对话」页开始聊天或点右上角「通话」。

### 服务与费用提示

- **推荐最低成本组合**：硅基流动（声音克隆/合成/识别）+ DeepSeek（对话）。硅基流动克隆上传通常免费（需实名认证），语音合成约 0.0003 元/字，DeepSeek 对话按 token 计费。
- **只填 DeepSeek API Key 不够**：DeepSeek 目前只提供对话接口，没有声音克隆、语音合成、语音识别能力；需要使用语音服务商或本地模型。
- 各服务商的价格、接口地址、模型名称、实名与授权规则以其官方文档为准，项目不保证第三方接口长期不变。
- 使用时请遵守各 API 服务商的服务条款。

## 仓库结构

```
.
├─ AndroidManifest.xml                     应用清单（权限、Activity）
├─ build.sh                                APK 命令行构建/签名脚本（不含密钥或密码）
├─ README.md                               项目说明（本文件）
├─ README-Android.md                       Android 工程说明、麦克风修复说明、构建细节
├─ LICENSE                                 MIT 许可证
├─ .gitignore                              忽略密钥、构建产物、媒体与临时文件
├─ java/com/voicemate/app/MainActivity.java  WebView 壳（权限、文件选择、外链、后台释放）
├─ res/                                    图标、主题、颜色、字符串
└─ assets/                                 应用内界面与逻辑（index.html、css/、js/）
```

> `android.jar`（Android SDK 平台库）与构建产物 APK **不在仓库中**。

## 开发与编译

环境要求：JDK 17、Android SDK Build-Tools（`aapt2`、`d8`、`apksigner` 在 `PATH` 中）、`zip`、`keytool`。Termux 下可安装 `openjdk-17 aapt2 d8 apksigner zip unzip`。

```bash
# 1. 提供 Android 平台库（不在仓库内）
export ANDROID_JAR=/path/to/android.jar     # 例如 $ANDROID_HOME/platforms/android-35/android.jar

# 2. 签名密码只通过环境变量传入；密钥库默认生成在仓库外 $HOME/.voicemate/voicemate.keystore
export KEYSTORE_PASS='你的签名密码'

# 3. 构建
bash build.sh                                # 产出 ./VoiceMate.apk
```

- 请勿把 `.keystore`/`.jks` 密钥文件或密码提交到仓库；`.gitignore` 已忽略常见密钥、APK/AAB、媒体文件。
- 首次构建会生成新的签名密钥；升级安装必须使用同一签名，请自行备份密钥库并记住密码。
- 更详细的工程说明、麦克风相关修复记录与 Android Studio 构建方式见 [README-Android.md](README-Android.md)。

## 隐私与安全

- 本仓库**不包含**任何 API Key、访问令牌、服务器密码、个人账号信息、用户录音/语音样本或签名密钥文件。
- App 运行时输入的 API Key、音色记录与聊天记录仅保存在设备本地；调用第三方 API 时数据直接由设备发往你配置的服务商。
- 本仓库 `.gitignore` 已排除签名密钥、keystore、APK/AAB 构建产物、音频/视频文件和临时文件。**请勿将签名密钥或密码提交到仓库。**
- 若要公开发布 APK，建议把签名密钥保存在安全位置并做好备份；更换签名后无法直接覆盖升级。

## 免责声明与合规

- 本项目仅用于个人学习与合法的语音陪伴用途。
- 请仅使用**本人**或已获得**明确授权**的声音进行克隆；严禁用于冒充、诈骗、骚扰、侵犯他人声音权/隐私权或任何违法用途。
- 使用本项目产生的内容与后果由使用者自行承担；请遵守所在地区法律法规及各第三方服务商的使用条款。

## 版本记录

- **v1.0.1**：修复 App 内录音/语音输入/通话报“麦克风被其他应用占用”的问题（补充 `MODIFY_AUDIO_SETTINGS` 权限、切后台释放麦克风、麦克风申请互斥与简化约束重试、错误提示更准确）。
- **v1.0.0**：首个版本：声音复刻、预设音色、TTS、AI 对话、语音输入、免提通话、本地存储。

## 许可证

本项目采用 **MIT License**，Copyright (c) 2026 lymph-jun。详见 [LICENSE](LICENSE)。
