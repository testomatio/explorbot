# Toolchain that builds prima-video against an old glibc (2.31), so the binary runs on most Linux
# distributions. build-linux.sh uses it.
FROM ubuntu:20.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates clang curl git libclang-dev ninja-build pkg-config xz-utils
# FFmpeg 9 does not assemble with the nasm of this release
RUN curl -fsSL https://www.nasm.us/pub/nasm/releasebuilds/2.16.03/nasm-2.16.03.tar.xz | tar xJ -C /tmp \
    && cd /tmp/nasm-2.16.03 && ./configure --prefix=/usr && make -j"$(nproc)" nasm ndisasm && install -m 755 nasm ndisasm /usr/bin/ && rm -rf /tmp/nasm-2.16.03
ENV RUSTUP_HOME=/rustup CARGO_HOME=/rustup PATH=/rustup/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal && chmod -R a+rX /rustup
# a prebuilt FFmpeg asks for a newer glibc than this image has
ENV FFMPEG_FORCE_BUILD=1 CARGO_HOME=/cargo CARGO_TARGET_DIR=/cargo/target
WORKDIR /src
CMD ["cargo", "build", "--release", "--locked"]
