# 声伴 VoiceMate · Android 工程说明

本目录是「声伴」Android 应用（包名 `com.voicemate.app`，版本 1.1.0 / versionCode 3）的完整源码。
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
├─ assets/
│  ├─ index.html                  页面结构（含底部「时间表」「记忆」入口）
│  ├─ css/style.css               主界面样式
│  ├─ css/modules.css             人生时间表 / 对话记忆样式（独立模块，lm- / mm- 前缀）
│  └─ js/
│     ├─ api.js                   服务商 API 适配层
│     ├─ app.js                   声音/对话/通话主流程与模块挂接点
│     ├─ life.js                  板块 A：人生时间表
│     └─ memory.js                板块 B：对话记忆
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
- DOM Storage 开启：API Key、音色、聊天记录、人生时间表与对话记忆保存在 App 本地存储中
- `onStart` / `onStop` / `onDestroy`：切后台/退出时调用页面 `window.__vmReleaseMedia()` 释放麦克风，回前台恢复 WebView
- 不使用 AndroidX 或任何第三方库，只用 Android SDK 自带 API

## 麦克风问题说明（v1.0.1 修复，v1.1.0 保留）

1. `AndroidManifest.xml` 增加 `MODIFY_AUDIO_SETTINGS` 权限（普通权限，安装即授予）。
2. `MainActivity.java` 增加 `onStart/onStop` 与 `releaseWebMedia()`，切后台/退出时释放麦克风并暂停 WebView。
3. `js/app.js`：
   - 统一入口 `requestMicStream(owner, constraints)`：启动前中止其他录音/通话/浏览器识别，`micAcquiring` 防重复进入；首次 `getUserMedia` 若抛 `NotReadableError/TrackStartError`，等待 200ms 后用 `{audio: true}` 重试一次。
   - 修正通话“先申请麦克风、后取消聊天录音”的顺序问题，并补充取消声音页“直接录音”。
   - 新增 `abortSampleRecording()` / `abortBrowserSTT()` / `releaseAllMedia()`，在离开页面时释放麦克风。
   - `micErrMsg` 对 `NotReadableError` 改为中性描述并附带原始错误信息。

## v1.1.0 新板块（2026-12-24）

在不改动现有声音克隆、对话与通话主流程的前提下，新增两个独立板块（默认私有、仅保存在本机，失败可降级）：

### 板块 A：人生时间表（`assets/js/life.js`，存储键 `voicemate_life_v1`）

- 表 `life_entry`：`id,user_id,entry_type(countdown/elapsed/event),title,content,occurred_at,target_date,repeat_yearly,media_urls,emotion,tags,visibility,converted_from,created_at,updated_at`（`visibility` 固定 `private`；`media_urls` 为最多 2 张压缩后的本机图片）。
- 两种视图：**倒计时视图**（出生至今、进行中的倒计时/纪念日大数字+环形进度、已到期、正计时、已转为事件的原倒计时归档）；**时间线视图**（按年分组、垂直时间轴+卡片流、过去在上/未来在下、今天分隔、配图+心得）。
- 新建/编辑：正计时（起点）/倒计时（目标日）/人生事件（发生时间，可填未来计划/心愿）；支持每年重复（生日/纪念日）；详情页可编辑、删除、转类型、查看关联记录。
- 倒计时一键转为事件：生成新事件并记录 `converted_from`，原倒计时记录保留、不丢数据；每年重复倒计时按最近一次日期转换。
- 支持设置/修改/清除出生日期；首页与详情使用环形进度；本地图片会自动压缩（每条最多 2 张），存储空间不足时给出提示并保留当前填写内容。

### 板块 B：对话记忆（`assets/js/memory.js`，存储键 `voicemate_memory_v1`）

- 两张表：
  - `memory_person(id,user_id,person_type(ai/real),display_name,relation,avatar_url,consent_confirmed,visibility,created_at)`
  - `dialogue_memory(id,user_id,person_id,content,occurred_at,importance,source(manual/extracted),embedding,created_at,updated_at)`
  - `embedding` 字段保留为 `null`（当前为纯本地检索，不依赖向量服务）；未归属记忆的 `person_id` 为 `null`。
- 人物档案页：AI 角色 / 真人、关系、授权勾选（保存前必须勾选“有权使用对方信息/有权记录”，勾选状态与创建日期留痕，档案页显示）；可见性固定“仅本机私有”。
- 手动录入为主：人物页可添加、编辑、删除记忆（内容、日期、重要度 1~5、来源手动）；支持未归属记忆批量查看、指定归属或删除。
- 自动抽取为辅（首页「从最近对话提取候选」）：只读取最近 30 条用户发送的文字；模型被要求只抽明确事实并附原文片段；前端核对原文片段必须逐字存在，忽略低置信度（<0.6）、无原文依据、重复候选；候选必须由用户逐条勾选确认才以 `source=extracted` 入库；失败不保存任何内容。
- 归属分辨：命中唯一人物自动归属；命中多个人物在确认页提示并让用户选择；无法判断默认未归属（不会猜测）。真人记忆不参与通话注入。
- 语音通话注入（仅 AI 人物且与「对话」页人设同名时生效，写在 `js/app.js` 的通话挂接点 + `MemoryModule.buildCallContext`）：读取该人物相关记忆，按近 7 天、高重要度、临近纪念日等加权排序并去重压缩 ≤400 字，追加到 system prompt，并注入当前日期与距上次通话天数；要求只引用已记录事实、不得编造或煽情；未匹配、数据异常或模块不可用时自动跳过，不影响正常通话。
- 删除能力：删除单条记忆、删除人物及其全部记忆、首页删除全部人物与记忆；「设置 → 清空全部本地数据」同时清空两个新板块（`LifeModule.clearAll(true)` / `MemoryModule.clearAll(true)`）。

### 页面与改动范围

- `index.html`：底部导航新增「时间表」「记忆」两个标签；新增 `#view-life`、`#view-memory` 容器；引入 `css/modules.css`、`js/life.js`、`js/memory.js`。
- `js/app.js` 仅增加挂接点：`switchTab` 新标签映射与 `onShow` 回调、`buildSystemPrompt/buildLlmMessages` 可选 `extraContext`、`startCall/callTurn/endCall` 记忆上下文、`doResetAll` 清空新板块、`window.VoiceMateBridge`（供自动抽取读取最近用户消息与 LLM 配置）、模块初始化防御调用。原声音克隆、对话、通话主流程不变。
- 两个模块互相独立；任一模块脚本缺失或出错时，仅自身不可用，不影响主应用。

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

- 应用包体积约 99KB（v1.1.0）；需要联网调用你在 App 内配置的第三方 API。
- 只填 DeepSeek 的 Key 只能文字聊天：DeepSeek API 不提供声音克隆、语音合成、语音识别。
- 默认语音服务商为硅基流动（克隆上传通常免费，需实名认证；合成按字数计费），对话默认 DeepSeek。
- 人生时间表与对话记忆的自动抽取仅在用户点击时调用已配置的大模型服务；生成候选后必须人工确认才保存。
