#!/usr/bin/env bash
# 声伴 VoiceMate · APK 构建脚本（Termux / Linux）
#
# 依赖工具：bash、aapt2、javac、d8、zip、apksigner、keytool
#   Termux: pkg install -y openjdk-17 aapt2 d8 apksigner zip unzip
#   （若 aapt2 报缺少符号，请先 pkg upgrade / 安装最新 libc++）
#   电脑: 安装 JDK 17 与 Android SDK Build-Tools（aapt2、d8、apksigner 在 PATH 中）
#
# 用法：
#   export ANDROID_JAR=/path/to/android.jar   # 必需：Android SDK 平台库，例如
#                                             #   $ANDROID_HOME/platforms/android-35/android.jar
#                                             #   或放到 app/android.jar（已被 .gitignore 忽略）
#   export KEYSTORE_PASS='你的密钥库密码'       # 首次生成或签名时需要
#   export KEYSTORE_PATH="$HOME/.voicemate/voicemate.keystore"  # 可选，默认在仓库外
#   export KEY_ALIAS=voicemate                # 可选
#   bash build.sh
#
# 重要：密钥库与密码绝对不能提交到 Git 仓库！
set -euo pipefail
cd "$(dirname "$0")"

# 可选：读取本机 .env（已在 .gitignore 中忽略；模板见 .env.example）
# 环境变量也可以由 shell 直接 export；.env 仅用于本机开发方便。
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

ANDROID_JAR="${ANDROID_JAR:-$PWD/android.jar}"
if [ ! -f "$ANDROID_JAR" ]; then
  echo "未找到 android.jar：请设置 ANDROID_JAR 环境变量，或把平台库复制到 app/android.jar" >&2
  exit 1
fi

for tool in aapt2 javac d8 zip apksigner keytool; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "缺少工具：$tool（请先安装 JDK 与 Android SDK Build-Tools）" >&2
    exit 1
  fi
done

KEYSTORE_PATH="${KEYSTORE_PATH:-$HOME/.voicemate/voicemate.keystore}"
KEY_ALIAS="${KEY_ALIAS:-voicemate}"
KEYSTORE_PASS="${KEYSTORE_PASS:-}"

if [ -z "$KEYSTORE_PASS" ]; then
  read -r -s -p "签名密钥库密码: " KEYSTORE_PASS; echo
  if [ -z "$KEYSTORE_PASS" ]; then echo "密码不能为空" >&2; exit 1; fi
fi

rm -rf build gen classes dexout
mkdir -p build gen classes dexout

echo "== aapt2 compile =="
aapt2 compile --dir res -o build/res.zip

echo "== aapt2 link =="
aapt2 link -o build/base.apk -I "$ANDROID_JAR" --manifest AndroidManifest.xml --java gen -A assets --min-sdk-version 26 --target-sdk-version 34 build/res.zip

echo "== javac =="
javac -source 8 -target 8 -Xlint:-options -bootclasspath "$ANDROID_JAR" -d classes $(find java gen -name '*.java')

echo "== d8 =="
d8 --lib "$ANDROID_JAR" --min-api 26 --release --output dexout $(find classes -name '*.class')

echo "== add dex =="
( cd dexout && zip -q -u ../build/base.apk classes.dex )

echo "== keystore =="
if [ ! -f "$KEYSTORE_PATH" ]; then
  mkdir -p "$(dirname "$KEYSTORE_PATH")"
  keytool -genkeypair -keystore "$KEYSTORE_PATH" -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KEYSTORE_PASS" -keypass "$KEYSTORE_PASS" -dname "CN=VoiceMate, O=VoiceMate, C=CN"
fi

echo "== sign =="
apksigner sign --ks "$KEYSTORE_PATH" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass pass:"$KEYSTORE_PASS" --key-pass pass:"$KEYSTORE_PASS" --out VoiceMate.apk build/base.apk

echo "== verify =="
apksigner verify --verbose --print-certs VoiceMate.apk 2>&1 | head -12
ls -la VoiceMate.apk
echo
echo "构建完成：$(pwd)/VoiceMate.apk"
echo "请妥善备份密钥库：$KEYSTORE_PATH（升级安装必须使用同一签名）"
