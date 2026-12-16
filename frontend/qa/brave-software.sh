#!/bin/sh
# For local QA on headless Linux hosts without a GPU. Use a disposable profile.
exec /usr/bin/brave-browser --use-angle=swiftshader --enable-unsafe-swiftshader "$@"
