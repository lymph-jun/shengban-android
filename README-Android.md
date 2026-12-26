# 声伴 VoiceMate · Android 工程说明

本目录是「声伴」Android 应用（包名 `com.voicemate.app`，版本 2.4.3 / versionCode 18）的完整源码。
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
cp .env.example .env                          # 本机模板；.env 已被 .gitignore 忽略
# 在 .env 中填写 ANDROID_JAR / KEYSTORE_PATH / KEYSTORE_PASS 等（不要提交 .env）
bash build.sh                                  # 产出 ./VoiceMate.apk
```

也可以不创建 `.env`，直接在 shell 中 `export` 同名环境变量：

```bash
export ANDROID_JAR=/path/to/android.jar       # 必需
export KEYSTORE_PASS='你的签名密码'              # 首次会生成密钥库；密码不要写进任何仓库文件
bash build.sh                                  # 产出 ./VoiceMate.apk
```

> 客户端运行时的语音服务 / 大模型 / 语音识别 API Key 在 App「设置 → API 与模型」中填写并只保存在本机，不编译进 APK，也不应写入 `.env`、源码或仓库；`.env` 只用于本机构建/发布所需的路径、签名密码与临时发布 Token。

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


## v2.0.0-p0 重构（P0 已实现，2026-12-24）

按《双主体赛博分身重构需求》P0-1 → P0-10 落地：

- **底栏 4 页**：对话（顶部可保存当前对话对象，P3/P4 接入联动）/ 我的 / 别人 / 设置。原「声音」底栏取消：声音克隆/试听/预设入口迁入「我的 → 声音」；语音服务与 LLM 配置仍在「设置」。
- **v2 数据层**（`assets/js/db.js`，IndexedDB `voicemate_v2`，测试库独立）：stores：persona、life_entry、memory_item、entry_persona_link、voice_profile、persona_profile、injection_log、deletion_log、extraction_pending（待确认队列预留）、meta。约束校验：other_* 必须授权且留 consent_at / consent_text_ver；is_public 恒 0；visibility 固定 private；删除/清空物理删除业务表、关联表、待确认队列、注入日志，仅保留 deletion_log 删除审计。
- **迁移**（`assets/js/migrate.js`）：读取旧 localStorage 的 `voicemate_life_v1` / `voicemate_memory_v1` / `voicemate_v1.voices`，事务导入 v2 表（self persona、他者档案、记忆、时间表、voice_profile、birth_date、lastCall 等）；未授权人物跳过并保留旧键/提示；成功后删除旧 life/memory 键避免残留敏感数据；`meta.migration_v2_done` 保证幂等。真实设备从 v1.1.0 升级后实测数据保留（时间表、出生日期、人物、记忆、声音、聊天记录/设置均正常）。
- **合规**：他人信息必须授权留痕（UI + 数据层双校验）；可撤销授权（撤销后不能新增/归属/使用该人物声音，既有数据不自动删除）；默认私有；支持删除人物（级联独立时间表/记忆/声音/待确认队列 + 写 deletion_log；可选是否一并删除共同经历；不勾选则保留我的侧主记录并解除关联，**不自动写 detached_note**）、清空我的/别人/全部（物理删除 + 审计）。
- **共同经历结构**（P0 已就绪，UI 双向录入在 P1）：`entry_persona_link` 主记录只存一份（owner=self、participant=other，UNIQUE + 索引）；`addSharedLink/removeSharedLink/listSharedForPersona`；删除别人保留我的主记录、is_shared 归零、解绑、不自动生成备注；`detached_note` 仅用于用户手动备注/解绑备注，不参与任何注入。
- **时间表**（`assets/js/life.js` 参数化 owner）：我的科幻时间表使用 `theme-scifi.css`（深空黑/暗紫底、霓虹青紫描边、玻璃拟态卡片、环形进度、星轨时间轴、等宽数字、克制无循环动画）；倒计时/时间线两视图；新建/编辑/删除；正计时/倒计时/人生事件；每年重复（2/29 平年按 2/28）；到期一键转事件保留原记录（converted_from）；配图压缩本地存储；未授权他者禁止新增/编辑。别人的时间表在人物档案「时间表」页签。
- **时间格式**（`assets/js/timefmt.js`，全局唯一入口）：年月日 / 年月周天 / 年月 / 月日 / 仅天数 / 科幻紧凑（D+X / T-X / 02Y04M12D）；仅天数为「已过去 X 天 / 距还有 X 天」；设置里统一切换；卡片点击不切换；2/29 平年按 2/28。
- **记忆**（`assets/js/memory.js` 重写）：我的记忆 / 他者记忆（独立）/ 未归属池（owner=NULL，不参与注入；可手动归属给已授权人物或删除/编辑）；手动录入、来源标记；删除物理删除 + 审计。自动抽取与待确认队列属 P3，本版不提供入口但已预留 `extraction_pending` store 并在删除/清空中处理。
- **设置 v2**（`assets/js/settings-v2.js`）：时间显示格式、记忆注入开关（P3 生效，默认开）、清空我的/别人/全部、删除审计列表、迁移提示过滤。
- **人物档案**（`assets/js/others.js` + `assets/js/persona.js`）：人物列表、新建/编辑（授权勾选必填）、授权留痕展示、撤销授权、删除人物（可选连同共同经历一起删）、人物档案页签：时间表 / 记忆 / 共同经历（P0 只读展示，P1 双向录入）/ 声音（P0 只读，P2 接入克隆）；未归属池入口在「别人」首页。
- **新增/改动文件**：`assets/js/{constants,timefmt,ui,db,persona,migrate,admin,router,me,others,settings-v2}.js`、`assets/css/theme-scifi.css`、`assets/js/{app,life,memory}.js` 重构/挂接、`assets/index.html` 四页结构与声音入口迁移；`assets/js/api.js` 未改动，麦克风/VAD/通话主循环保持，原 19 项 API 测试通过。
- **P0 之后（未做）**：P1 共同经历双向录入 UI/删除细节完善；P2 声音档案状态机与克隆 UI、降级；P3 注入（时间表+记忆+共同经历去重压缩 ≤400 字、超时静默降级、注入审计）与自动抽取待确认队列、归属分辨；P4 对话对象完整联动与声音绑定、可视化增强。


## v2.1.0（P1–P4 完成，2026-12-25）

- **P1 共同经历双向录入**：
  - 我的时间表 / 我的记忆编辑页可勾选已授权人物「共同经历（一起经历）」；别人人物档案的时间表 / 记忆编辑页可勾选「同时记入我的（共同经历）」。
  - 主记录只保存一份（owner=self，entry_persona_link 写 owner + participant），双方看到同一条；我的侧可更新参与者，别人侧取消勾选或删除仅解除关联、保留我的侧主记录，不自动写 detached_note；人物档案「共同经历」页签支持解除关联；解除关联写 deletion_log（scope=shared_unlink）；删除人物时保留我的侧记录并置 is_shared=0。
  - 列表与计数包含共同经历；未授权人物不可勾选/不可建立关联（数据层双校验）。
- **P2 声音档案状态机与降级**：
  - voice_profile 扩展 name 字段；状态 pending → ready/failed，记录 updated_at / last_error；应用重启时未完成的 pending 自动标记 failed，避免卡死。
  - 我的 → 声音 与 人物档案 → 声音 均接入声音档案面板：从已有克隆导入（他人导入需再次确认授权留痕）、录制/上传音频克隆（不保存录音到本机数据库，WAV 转换后仅上传服务商）、试听、绑定/解绑、删除（物理删除 + deletion_log）、失败重试。
  - 克隆失败仅标记该档案 failed 与原因，不阻塞对话/通话；运行时按 绑定/最新 ready 档案 → 当前默认音色 → 文字降级；TTS 合成失败会标记档案 failed 并降级默认音色；缺少 API Key 不误标失败。
  - 他人已撤销授权后不能新增、导入、试听、绑定，也不会被使用；声音绑定偏好保存在 preferences.personaVoiceBindings。
- **P3 注入与自动抽取**：
  - 新增 js/context.js：按当前对话对象（我的分身 / 别人）收集本人/对方独立与共同经历的时间表 + 记忆 + 共同经历；内容去重、按重要度/临近度排序，压缩上限 400 字；未归属记忆不注入；授权撤销对象不注入；读取失败或超过 250ms 静默降级为空文本，不阻塞聊天/通话。
  - 每次聊天/通话请求前构建上下文并写入 injection_log（对象、模式 chat/call、状态 ok/empty/timeout/error/blocked/disabled、记忆与时间表数量、字数、耗时、text_hash）；关闭记忆注入开关后不注入也不写日志。设置页新增「注入审计」列表。
  - 新增 js/extraction.js：对话后自动抽取记忆候选（默认开启，可在设置关闭以节省调用；60 秒冷却、至少 2 条新用户消息、1.8 秒防抖），也可在记忆面板点击「扫描最近对话」手动扫描当前对象。
  - 只接受置信度 ≥0.75 且 source_quote 能在最近用户原话中匹配的候选；低置信度、无原话依据、解析失败、超时全部丢弃；不直接写入 memory_item，只进入 extraction_pending 待确认队列。
  - 归属分辨：明确指向当前对象 / 我 / 已授权其他人物才归属；不确定的进入未归属（owner=NULL），不猜；指向已撤销或未授权人物的候选直接丢弃。记忆面板与未归属池展示待确认卡片，可修改归属后确认入库或拒绝（物理删除）；待确认在删除人物/清空别人/清空我/清空全部时按范围物理删除并遵守授权校验。
- **P4 按对象联动与分对象聊天**：
  - 新增 js/session.js 与 IndexedDB v2 升级（DB_VERSION=2，新增 chat_message store，旧库自动升级）：聊天记录按对话对象分别保存；旧版单数组聊天记录首次启动迁移到「我的分身」；切换对象时保存旧对象记录并加载新对象记录；删除/撤销人物时若为当前对象自动回退到我的分身。
  - 聊天与通话按当前对象联动：头像/名字/系统提示词改为对象资料（我的分身使用设置里的人设名与描述；别人使用人物档案名称、关系和人物设定，明确 AI 分身身份，不假冒真人）；基座规则增加"不知道就说不知道、不要编造"。
  - 声音联动：我的分身显式绑定声音档案后使用该档案，否则沿用设置里当前音色；别人优先绑定/最新 ready 声音档案，否则降级当前默认音色；合成失败降级默认音色或文字；已撤销人物声音不可用；对话选择器禁用撤销人物。
  - 可视化增强：我的页新增分身概览统计（时间表/记忆/声音档案/共同经历/待确认数量）；别人人物卡片显示声音就绪状态；人物档案显示共同经历计数；聊天目标栏与设置审计可视化增强；保持科幻时间表主题与无循环动画。
- **新增文件**：js/voiceprofiles.js、js/context.js、js/session.js、js/extraction.js；测试 test/v3-tests.html、test/voice-ui-test.html；db.js 升级到 IndexedDB v2（chat_message store + 新辅助方法）；app.js 增加 VoiceMateBridge 扩展与目标/上下文/降级挂接；main 语音服务与通话主循环保持。
- **已知边界**：自动抽取需要配置大模型（与聊天共用），默认开启自动抽取会额外产生少量大模型调用（可在设置关闭自动抽取，保留手动扫描）；P0 计划中清空「我的」仍保留聊天记录与设置/API Key（清空别人会删除别人的聊天记录，清空全部会删除全部聊天记录）；未实现后台服务端，全部本机存储；录音/音频不写入数据库，克隆时仅实时上传到所选服务商。


## v2.2.0（可恢复删除 / 农历倒计时 / 统一时间差，2026-12-25）

- **可恢复删除与回收站**：
  - 数据层升级到 IndexedDB v3，新增 `recycle_snapshot` store（含 batch_id、deleted_at、scope、target_id、summary、data、restored_count 等）；旧 v2 数据自动升级兼容。
  - 「清空我的数据」「清空别人数据」「清空全部数据」以及删除人物、时间表记录、记忆、声音档案、抽取候选均改为**软删除**：先自动写本地快照移入回收站，再移除活跃数据；原物理删除逻辑仅保留给导入/彻底删除。
  - 设置 → 数据与删除：新增「回收站 / 可恢复快照」列表（显示批次、删除时间、范围、数据摘要、恢复次数），支持「恢复」和「彻底删除」（彻底删除需二次确认）；默认保留最近 10 批，可配置 1–100 批，超出自动裁剪并写入彻底删除审计；恢复不会删除快照，仅彻底删除/裁剪才物理抹除快照数据。
  - 保留删除审计，并新增「恢复审计」「彻底删除审计」「注入审计」列表。
  - 新增「导出完整备份 / 导入备份恢复」：完整备份包含人物、时间表、记忆、共同经历关联、声音档案元数据、聊天记录、回收站快照、审计与偏好、非敏感设置/旧音色列表；**不包含 API Key/Token，也不包含原始录音/音频**；导出写入本机 Downloads/VoiceMate-backups（Android 10+ 通过 MediaStore，旧系统写应用目录；浏览器回退为 Blob 下载），导入通过系统文件选择器选择 JSON，导入前自动为当前数据创建 pre_import 快照，导入后保留本机当前 API Key。
  - 快照与声音档案元数据保存在本机 IndexedDB，备份文件保存在本机文件目录，不占用 localStorage 配额；所有快照/备份/恢复均纯本地，不上传网络。
- **农历（阴历）倒计时**：
  - 新增 `assets/js/lunarcal.js`（1900–2100 农历年信息表，纯本地离线换算，含 lunarToSolar/solarToLunar/nextLunarOccurrence/prevLunarOccurrence）。
  - 新建/编辑倒计时增加「阳历 / 农历（阴历）」切换；农历选择月（正月…腊月）与日（初一…三十）及可选「闰月」；实时预览并显示下次对应的阳历日期。
  - 每年重复时按农历换算下一次阳历日期：支持跨年、大小月（小月无三十按廿九）、闰月（勾选闰月仅在有该闰月的农历年出现）；阳历 2/29 平年按 2/28 规则保留。
  - 倒计时卡片、详情页、编辑预览均显示下次对应的阳历日期；转为事件时使用下一次阳历日期（农历重复转事件后不再按阳历每年重复）。
- **移除时间显示格式设置，统一时间差**：
  - 设置页删除「时间显示格式」下拉框及说明，不再读写全局 timeFormat 偏好；删除 `TIME_FORMATS` 常量与旧版多格式/仅天数/科幻紧凑时间格式化代码。
  - 我的人生时间表（倒计时卡片、出生至今、正计时、已到期、时间线卡片、详情页）统一显示日历差：过去事件显示「已过去 X年X月X日」，未来/倒计时显示「距还有 X年X月X日」，当天显示「就是今天」；不再出现「已过去 N 天」「距还有 N 天」的仅天数显示。
  - 时间差按日历年/月/日计算（含月末/2月29日等边界），绝对日期固定为「YYYY年M月D日」。
- **文件变更**：新增 `assets/js/lunarcal.js`、`assets/js/backup.js`、测试 `test/v4-tests.html`；修改 `db.js`（DB v3 + 软删除/回收站/备份 API）、`life.js`（农历 + 周期时间显示）、`settings-v2.js`（回收站/备份/审计，移除时间格式）、`timefmt.js`（周期差 helper，移除旧格式）、`memory.js`/`others.js`（固定日期显示）、`MainActivity.java`（`VoiceMateNative.saveBackup` 本地备份导出桥 + 文件选择器放开 JSON 选择）、`theme-scifi.css`、`index.html`。


## v2.2.1（精简板块 / 共同记录进时间表 / 时间差去零单位，2026-12-25）

- **移除记忆板块与独立共同经历板块**：
  - 「我的」只保留「时间表」「声音」两个子页；顶部统计改为时间表 / 声音档案 / 共同记录，去掉记忆与待确认统计；移除「我的记忆」页面入口。
  - 「别人」人物档案只保留「时间表」「声音」两个子页；移除独立「共同经历」子页、未归属记忆入口与人物卡片上的记忆计数；删除人物确认文案同步精简。
  - 记忆数据层、上下文注入开关与自动抽取开关仍保留在后端/设置中，已有记忆数据与删除快照兼容，不丢数据。
- **共同记录直接放进时间表**：
  - 在「我的 → 时间表」新建/编辑记录时，可勾选「共同记录（关联某个人物）」并从下拉框选择一位已授权人物；只在该勾选时要求选择人物，未勾选为我的独立记录。
  - 在「别人 → 时间表」新建/编辑记录时，可勾选「共同记录（同时记入我的时间表，关联当前人物）」，主记录保存在「我」名下并关联当前人物；取消勾选只解除关联、保留我的侧记录，不自动生成备注。
  - 界面标签由「共同经历」统一为「共同记录」；原有共同经历底层 entry_persona_link 数据与兼容逻辑不变。
- **时间差去掉 0 单位**：
  - 统一显示规则：0 年不显示年、0 月不显示月、0 日不显示日；全为 0 显示「当天」。
  - 例：0年5月3日 → 5月3日；0年0月12日 → 12天；1年0月5日 → 1年5日；1年0月0日 → 1年；0年5月0日 → 5月；当天/全 0 → 当天。
  - 时间表卡片、倒计时、出生至今、正计时、详情页与时间差提示全部生效；绝对日期仍显示完整「YYYY年M月D日」。
- **测试**：v4 新功能 92/92 通过（含零单位时间格式、回收站/备份/农历回归）；v2 64/64、v3 68/68、API 19/19 通过。

## v2.2.2（声音板块精简 / 清空数据收进设置 / 倒计时百分比与桌面小部件，2026-12-25）

- **声音板块精简**：
  - 「我的 → 声音」移除底部的「我的声音档案」模块（不再挂载 VoiceProfiles 自管理页），仅保留当前音色 / 克隆新声音 / 我的声音 / 预设音色；旧克隆音色仍同步到声音档案，供别人导入与统计；进入声音页时解除旧的「我的声音档案」绑定，以当前音色为准。
  - 「别人 → 人物档案 → 声音」移除「别人的声音档案」模块与「录音/上传克隆」入口；仅保留「导入已有音色（已有克隆声音）」：从本机已有克隆音色中选择并导入绑定当前人物。
- **清空数据按钮收进设置**：
  - 移除「我的」页底部的「清空我的数据」按钮，以及时间表底部的「清空我的时间表 / 清空 TA 的时间表」按钮，避免误触；清空我的/别人/全部数据统一在 设置 → 数据与删除 中操作（仍会先创建可恢复快照）。
- **倒计时百分比**：
  - 倒计时圆环中心改为显示「剩余 XX%」；倒计时卡片与详情页圆环均生效。
- **桌面小部件**：
  - 新增 Android 桌面小部件 `CountdownWidgetProvider`（`res/layout/widget_countdown.xml`、`res/xml/countdown_widget_info.xml`、`res/drawable/widget_bg.xml`），显示倒计时标题与「剩余 N 天」（当天显示「当天」，过期显示「已到期」）。
  - 倒计时详情页新增「添加到桌面」按钮，通过 `VoiceMateNative.pinCountdownWidget(...)` 调起系统「添加到桌面」确认；App 打开/刷新时间表时通过 `syncCountdownWidgets` 同步下次目标日期；删除/转为事件时通过 `removeCountdownWidget` 标记小部件。
  - `build.sh` 改为编译 `java/` 下全部 `.java` 文件。

## v2.3.0（人生年历 / 时间点·时间段·模糊时间，2026-12-25）

- **「我的时间表」新增独立「人生年历」可视化模块**：
  - 仅在我的时间表显示「年历」页签；支持设置预期寿命 70 / 80 / 90 / 自定义（1–150 岁），保存于本机 `persona_profile.life_expectancy`。
  - 按实际生日周年展示一生年份网格（每格一年，10 列适配手机屏），已度过 / 当前 / 未来使用不同颜色，当前正在经历的年份高亮且带无障碍标记；点击年份格子查看该年重叠的人生记录。
  - 显示已度过百分比、理论剩余百分比、已度过时间、估算剩余时间、年度进度与月度进度；百分比与进度按出生日期、当前日期、预期寿命对应的实际天数精确计算（含生日与闰年，2/29 出生在平年按 2/28 处理）。
  - 出生日期缺失时提示设置；界面明确说明「预期寿命只是可视化目标，不是寿命预测或医学建议」。
  - 新增 `assets/js/lifecal.js`（纯计算模块：生命周期天数、百分比、年度/月度进度、活年区间、记录时间区间归属，不依赖网络）。
- **新建/编辑记录新增独立「时间类型」**：
  - 保留 `entry_type` 的倒计时 / 正计时 / 人生事件三种类型；人生事件新增「时间点 / 时间段 / 模糊时间」。
  - 时间点支持年、年月、年月日三种精度；每个精度独立保存，不允许自动补全或编造未填写的月/日（未填日月时 `occurred_at` 为空）。
  - 时间段支持独立的开始时间与结束时间，并可分别选择年 / 月 / 日精度；支持添加多个内部事件，内部事件同样支持时间点 / 时间段 / 模糊时间，且可嵌套内部子事件；多个时间段允许重叠，不做误合并。
  - 模糊时间支持某年、某季节、某月上旬/中旬/下旬、大约某个时间段、自定义描述；只保存所选描述，不自动换算成具体日期；未填年份的自定义描述不会被强行归入某一年。
  - 保留每年重复（精确到日的时间点与倒计时可用）、共同记录/关联人物、心得、心情、标签与配图；倒计时/正计时保持时间点·精确到日。
  - 时间线、详情页、年历年份记忆展示支持新时间类型；倒计时/正计时/人生时间轴原有功能保持不变。
- **数据兼容与迁移**：
  - IndexedDB 升级到 `DB_VERSION = 4`（v3 → v4 自动迁移 life_entry 旧记录，不改动旧字段、不丢数据；旧事件迁移为「时间点·精确到日」）。
  - 新增 life_entry 字段：`time_type`、`time_precision`、`time_year/month/day`、`start_*`、`end_*`、`fuzzy_*`、`sub_events`（JSON）；旧备份导入、旧回收站快照恢复、旧版本地数据迁移均自动补齐时间字段。
  - 完整备份导出/导入自动包含新字段与内部事件；导出文件 `appVersion` 更新为 2.3.0。
- **测试**：新增 `test/v5-tests.html` 71/71 通过（LifeCal 精确天数/闰年/百分比、DB v3→v4 迁移、时间点/时间段/模糊时间/内部事件、旧备份兼容、年历 UI、时间类型 UI）；v2 64/64、v3 68/68、v4 92/92、voice-ui 17/17 通过。
- **文件变更**：新增 `assets/js/lifecal.js`；修改 `assets/js/constants.js`（DB_VERSION=4）、`assets/js/db.js`（迁移/时间类型校验/备份兼容/人生预期寿命）、`assets/js/life.js`（年历/时间类型表单/详情/时间线）、`assets/css/modules.css` 与 `assets/css/theme-scifi.css`（年历/时间类型样式）、`index.html`（加载 lifecal.js）、`AndroidManifest.xml`（2.3.0 / 13）、`db.js` 备份版本号。

## v2.3.1（声音导入列表 / 时间表展示 / 开始至今 / 分类隔离 / 设置文件夹，2026-12-25）

- **修复声音导入后消失、只能使用最新导入音色**：
  - 「别人 → 人物档案 → 声音」在「导入已有音色」下新增「已导入的声音」列表：所有已导入音色都会保留展示，支持切换绑定、试听和删除；导入多个后不再只保留最新一个。
  - 新增自有音色双向同步：`VoiceDB` 声音档案中已就绪的自有音色会自动补回主应用「我的 → 声音」列表；主应用克隆成功时也会立即写入声音档案，避免只存在于 localStorage 而丢失。
- **时间表展示修复**：
  - 「倒计时与纪念日」卡片移除百分比圆环与“剩余 XX%”，只保留标题、时间差、日期/下次日期与类型；倒计时详情页圆环保留。
  - 「出生至今」右侧圆环改为按 `已活时间 ÷ 预期寿命总天数` 展示已活占比（与年历使用同一套 `LifeCal` 精确天数计算，含生日/闰年），不再显示“今年已过 %”；文字显示已活占比与总寿命目标，右侧圆环同步。
  - 「修改」按钮移入左侧内容区，不再与右侧圆环重叠。
- **新增「开始至今」时间类型**：
  - 人生事件新增「开始至今」（进行中）：只填开始时间（支持年 / 年月 / 年月日精度），结束时间固定为「至今」，不编造结束日期；支持添加多个内部事件。
  - 时间线、详情页、年历年份记忆按 `YYYY年M月—至今` 展示并标记「进行中」；年历归属从开始时间覆盖到当前年份；备份/迁移/旧数据兼容。
- **分类隔离**：
  - 时间线只展示「人生事件」；正计时与倒计时仅在「倒计时」页展示，不再混入时间线。
  - 人生年历只展示「人生事件」；倒计时/正计时不计入年份网格、年份记忆与计数。
- **设置页文件夹体系**：
  - 设置页改为一级 / 二级文件夹导航（面包屑、返回上级、文件夹索引自动生成）：一级为「API 与模型」「人设与对话」「记忆与自动化」「数据与隐私」。
  - 需要 API Key 的配置统一收进「API 与模型」：二级「语音服务」「对话大模型」「语音识别」；「数据与隐私」下二级「隐私与 Key」「数据与删除」；「人设」与「记忆与抽取」为对应一级文件夹内容。以后新增设置项只需放入 `.sf-folder` / `.sf-subfolder` 标记的文件夹结构即可自动进入导航体系。
  - 保留原设置项全部 ID、事件绑定与备份/回收站/审计功能；设置文件夹导航由 `settings-v2.js` 统一管理。
- **测试**：新增 `test/v6-tests.html` 42/42 通过（进行中时间类型、倒计时卡片/出生占比/修改按钮、时间线与年历分类隔离、声音多导入与切换、设置文件夹导航）；v5 71/71、v2 64/64、v3 68/68、v4 92/92、voice-ui 17/17、API 19/19 通过。
- **文件变更**：修改 `assets/js/db.js`（ongoing 时间类型/备份版本 2.3.1）、`assets/js/lifecal.js`（ongoing 区间）、`assets/js/life.js`（展示修复/ongoing/分类隔离）、`assets/js/voiceprofiles.js`（已导入列表/自有音色反向同步）、`assets/js/me.js`（自有音色同步调用）、`assets/js/app.js`（克隆后同步声音档案/保留 createdAt）、`assets/js/settings-v2.js`（文件夹导航与双挂载点）、`index.html`（设置文件夹结构与 settingsMemoryRoot/settingsDataRoot）、`assets/css/modules.css`（设置文件夹/时间类型样式）、`AndroidManifest.xml`（2.3.1 / 14）。

## v2.4.0（独立 Tab 返回栈 / 年历跨年交集 / 智能 Excel 导入导出 / 正计时小部件，2026-12-26）

- **每个底部 Tab 独立返回栈**：
  - `router.js` 重构为 4 个独立页面栈（对话 / 我的 / 别人 / 设置）：切换底部 Tab 不写入返回栈，切回原 Tab 恢复该 Tab 上次页面栈顶；Tab 内二级页返回上一级；根页面返回弹出退出确认（Android 原生 `MainActivity.onBackPressed` 改为调用网页 `window.VoiceBack()`，确认后由 `VoiceMateNative.finishApp()` 退出），不再回到上一个 Tab，也不再使用 WebView 全局历史。
  - 我的时间表内部状态、设置文件夹位置等在切回 Tab 时尽量保留；详情/编辑页硬件返回优先由 LifeModule 处理（编辑返回详情/首页、详情返回列表），“我的”时间表挂载复用避免重置状态。
  - 内部导航统一使用 `history.replaceState` 更新地址栏 hash，不污染浏览器/WebView 历史。
- **年历跨年事件交集匹配**：
  - 生日年网格、计数、年份记忆统一按时间区间交集匹配；跨年时间段/开始至今事件覆盖的每个生日年都会出现，同年多个事件全部列出。
  - 年份记忆卡片显示与当前生日年的交集时间段（如「交集：2019年9月1日 — 2019年12月31日」）并保留「全程：…」说明；当前进行中的开始至今事件显示「进行中」；点开年份面板头部明确「第 X 年 + 生日年日期范围」，网格格子、第X年、日期范围与事件时间保持一致。
  - 模糊时间不编造日期，仅按区间与本年有交集提示。
- **时间线 / 年历智能 Excel 导入导出（设置 → 数据与隐私 → 时间线 Excel）**：
  - Android 使用系统文件选择器 SAF（`ACTION_OPEN_DOCUMENT` / `ACTION_CREATE_DOCUMENT`），解析与生成在原生后台线程执行；支持 `.xlsx`（ZIP+XML）、`.xls`（OLE2+BIFF8 常见表格）、`.csv`（UTF-8/GB18030 回退），兼容合并单元格、空单元格、表头行。
  - 导入不强制固定模板：自动识别“左列时间、右列事件”；右列多件事按换行/逗号/顿号/分号/竖线拆成多条事件；同一时间段多件事都挂到该时间段；自动识别时间点/时间段/开始至今/模糊时间及常见中文日期写法；导出格式可再次智能导入。
  - 导入前展示预览弹窗（文件、识别条数、跳过行及原因、前 20 条预览），支持「追加导入」或「覆盖现有时间线事件」；覆盖仅清空我的「人生事件」并自动创建可恢复快照，不影响倒计时/正计时；空行与非法行跳过提示；导入后自动刷新时间线与人生年历。
  - 导出字段：时间、开始时间、结束时间、模糊时间、事件内容、事件类型、时间精度、结束精度、心得；导出为 `.xlsx`。
  - 新增 `assets/js/lifeexcel.js`、`java/com/voicemate/app/SpreadsheetParser.java`；`db.js` 新增 `clearLifeEventsForPersona`（仅清空人生事件、保留倒计时/正计时，写入回收站快照）。
- **正计时桌面小部件**：
  - 新增 `ElapsedWidgetProvider.java`、`res/layout/widget_elapsed.xml`、`res/xml/elapsed_widget_info.xml`、`widget_desc_elapsed`；`MainActivity` 提供 `pinElapsedWidget` / `syncElapsedWidgets` / `removeElapsedWidget` 桥。
  - 显示标题、起点日期与正向累计时间；支持创建、删除/转事件时标记已删除、App 打开/刷新时同步起点；点击小部件通过 `vm_open_entry` 打开「我的 → 时间表 → 对应正计时详情」。（v2.4.1 修正显示为「已过X年X月X天 / 已过X月X天」，详见 v2.4.1 说明）
  - 正计时详情页新增「添加到桌面」；倒计时详情原有入口保留。
- **测试**：新增 `test/v7-tests.html` 45/45 通过（独立 Tab 返回栈、跨年事件交集、Excel 智能解析/导出可再导入、覆盖导入仅清事件、正计时小部件同步与添加桥）；v2 64/64、v3 68/68、v4 92/92、v5 71/71、v6 42/42、voice-ui 17/17、API 19/19 通过。
- **文件变更**：新增 `assets/js/lifeexcel.js`、`java/com/voicemate/app/SpreadsheetParser.java`、`java/com/voicemate/app/ElapsedWidgetProvider.java`、`res/layout/widget_elapsed.xml`、`res/xml/elapsed_widget_info.xml`；修改 `assets/js/router.js`、`assets/js/app.js`（底部 Tab 使用 openTab）、`assets/js/life.js`（年历交集/正计时小部件/返回钩子/详情打开）、`assets/js/me.js`、`assets/js/others.js`、`assets/js/settings-v2.js`（Excel 导入预览/回调/设置文件夹返回）、`assets/js/db.js`、`assets/js/lifecal.js`、`assets/js/voiceprofiles.js`、`assets/css/modules.css`、`index.html`、`java/com/voicemate/app/MainActivity.java`、`AndroidManifest.xml`（2.4.0 / 15）、`res/values/strings.xml`、`README-Android.md`。

## v2.4.1（年历移除交集文案 / 正计时桌面累计时间修复，2026-12-26）

- **年历移除交集显示**：
  - 年份记忆卡片不再显示「交集：…」「全程：…」及模糊交集提示等附加文案，只显示事件自身的时间（时间点/时间段/开始至今/模糊时间原文），避免与年份范围叠加造成观感混乱。
  - 生日年网格与事件归属仍按时间区间交集匹配，跨年事件仍会出现在覆盖的每个生日年并全部列出；仅移除卡片上的交集文案。
- **桌面正计时修复负数并改为年/月/天累计**：
  - 原因：原 Chronometer 使用系统开机相对时钟，但 base 传入了公历时间戳，导致显示负数。
  - 现移除 Chronometer，改为按起点日期与当天日期计算正向累计：有年显示「已过X年X月X天」，无年显示「已过X月X天」，同月内显示「已过X天」；尚未开始显示「尚未开始」，无效显示「点击查看」，已删除显示「已删除」。
  - 保留起点日期与标题；App 刷新/添加桌面时同步起点，并安排每日零点刷新 + AppWidget 30 分钟更新周期；点击小部件仍进入对应正计时详情。
- **测试**：v7 45/45、v6 42/42、v5 71/71、v4 92/92、v3 68/68、v2 64/64、voice-ui 17/17、API 19/19 通过（年历断言更新为无交集文案；正计时小部件原生编译通过）。
- **文件变更**：修改 `assets/js/life.js`（移除交集/全程卡片文案）、`java/com/voicemate/app/ElapsedWidgetProvider.java`（修复负值、已过年月天、零点刷新）、`res/layout/widget_elapsed.xml`（文本累计值）、`AndroidManifest.xml`（2.4.1 / 16 / 刷新 action）、`assets/js/db.js`（备份 appVersion 2.4.1）、`README-Android.md`。

## v2.4.2（年历改为公历年格，事件按公历年归属，2026-12-26）

- **修复年历年份与事件年份错位**：
  - 原年历格子按生日周年划分（例如 2001-10-01 出生时，第 17 年平均跨 2018-10-01 至 2019-09-30，但格子只显示 2018），导致 2019 年 9 月开始的事件被放进显示 2018 的格子。
  - 现年历网格改为**公历年**（每格 1 月 1 日–12 月 31 日）：格子只显示 `YYYY`（不再显示易被误认为年龄的 0/1/2 序号）；面板标题显示「YYYY 年 · 第 N 年」，日期范围显示「YYYY年1月1日 至 YYYY年12月31日」；事件按与公历年的区间交集归属，跨年事件在覆盖的每个公历年都出现。
  - 示例：2001-10-01 出生、上大学 2019.9–2022.6，不再出现在 2018 格，而是出现在 2019、2020、2021、2022 格；上高中 2016.9–2019.6 仍在 2016–2019 各年出现；当前年份按公历年高亮。
  - `lifecal.js` 新增 `calendarYearRange()`；生日周年/预期寿命/已度过百分比等统计仍按实际生日天数计算，不受公历年格影响。
- **测试**：新增 `test/v8-tests.html` 15/15 通过（截图场景 2001-10-01 出生：2018 不含 2019.9 上大学、2019 含上大学、2026 当前高亮、面板日期范围与格子年份一致）；v7 45/45 通过。
- **文件变更**：修改 `assets/js/lifecal.js`（calendarYearRange）、`assets/js/life.js`（公历年格/面板/网格显示）、`assets/css/modules.css`（格子年份样式）、`AndroidManifest.xml`（2.4.2 / 17）、`assets/js/db.js`（备份 appVersion 2.4.2）、`README-Android.md`。

## v2.4.3（恢复年历格子两行：大字年龄 + 小字公历年，2026-12-26）

- 年历格子保留公历年归属逻辑（每格 1 月 1 日–12 月 31 日，事件按与公历年的区间交集归属，格子年份与下方记录时间段年份一致）。
- 恢复每格两行布局：第一行大字为年龄（从 0 开始，公历年份 − 出生年份，例如 2001→0、2002→1……2080→79）；第二行小字为公历年份（2001、2002…2080）。
- 无障碍标签同步包含年龄与公历年份/日期范围；面板仍显示「YYYY 年 · 第 N 年」与 1 月 1 日至 12 月 31 日。
- **测试**：v8 17/17（含首格 0/2001、末格 79/2080、截图场景格子年龄 17/2018、当前 25/2026）、v7 45/45、v5 71/71、v6 42/42 通过。
- **文件变更**：修改 `assets/js/life.js`（恢复两行格子）、`assets/css/modules.css`（移除仅年份大字样式，恢复年龄大字+年份小字）、`AndroidManifest.xml`（2.4.3 / 18）、`assets/js/db.js`（备份 appVersion 2.4.3）、`README-Android.md`。
