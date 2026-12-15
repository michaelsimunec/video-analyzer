#!/bin/sh
# Builds the optional vision helper (macOS only; needs the Xcode command line tools).
set -eu
cd "$(dirname "$0")"
swiftc -O main.swift -o video-vision
echo "Built vision/video-vision"
