#!/usr/bin/env bash
# Builds libkizuna_llm (llama.cpp, MIT) for the "High quality" translator into jniLibs. Needed once per
# checkout and after changing LLAMA_TAG or src-tauri/llm:  scripts/build-llm.sh [arm64-v8a|x86_64 ...]
# Needs `pip install --user cmake ninja`. No 32-bit build: those phones can't run the model.
set -euo pipefail
LLAMA_TAG=v1.2.0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NDK="C:/Android/Sdk/ndk/28.2.13676358"
WORK="$ROOT/src-tauri/target/llm"
SRC="${LLAMA_DIR:-$WORK/llama.cpp-$LLAMA_TAG}"
[ -d "$SRC" ] || git clone -q --depth 1 --branch "$LLAMA_TAG" https://github.com/ggml-org/llama.cpp "$SRC"
NINJA="$(python -c 'import ninja,os;print(os.path.join(ninja.BIN_DIR,"ninja.exe").replace(os.sep,"/"))')"

build() { # ABI, name, compiler flags
  local out="$WORK/$1-$2"
  python -m cmake -S "$(cygpath -m "$ROOT/src-tauri/llm")" -B "$(cygpath -m "$out")" -G Ninja -DCMAKE_MAKE_PROGRAM="$NINJA" \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" -DANDROID_ABI="$1" -DANDROID_PLATFORM=android-26 -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release -DLLAMA_DIR="$(cygpath -m "$SRC")" -DCMAKE_C_FLAGS="$3" -DCMAKE_CXX_FLAGS="$3" > "$out.log" 2>&1 || { tail -20 "$out.log"; exit 1; }
  python -m cmake --build "$(cygpath -m "$out")" -j "${JOBS:-6}" >> "$out.log" 2>&1 || { grep -m5 -A5 "error" "$out.log"; exit 1; }
  mkdir -p "$ROOT/src-tauri/gen/android/app/src/main/jniLibs/$1"
  cp "$out/libkizuna_llm.so" "$ROOT/src-tauri/gen/android/app/src/main/jniLibs/$1/libkizuna_llm_$2.so"
  ls -la "$ROOT/src-tauri/gen/android/app/src/main/jniLibs/$1/libkizuna_llm_$2.so"
}
mkdir -p "$WORK"
for abi in "${@:-arm64-v8a}"; do
  case "$abi" in
    # Two for phones: translate_llm.rs picks the faster one the processor can run.
    arm64-v8a) build "$abi" dot "-march=armv8.2-a+dotprod+fp16"; build "$abi" i8mm "-march=armv8.2-a+dotprod+fp16+i8mm" ;;
    x86_64) build "$abi" avx2 "-mavx2 -mfma -mf16c" ;;
  esac
done
