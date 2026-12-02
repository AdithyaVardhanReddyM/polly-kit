# add-shell: macos

What the `add-shell` workflow does for the macOS shell.

1. Check the tools: `xcodebuild -version` (Xcode 26 or later) and `xcodegen --version`
   (`brew install xcodegen` if missing). macOS only; on other systems offer `shells/desktop`.
2. Ask for the app's bundle id (reverse DNS, e.g. `com.example.myapp`) and, if they will sign, the
   Apple team id. Put them in `shells/macos/project.yml` (`PRODUCT_BUNDLE_IDENTIFIER`,
   `DEVELOPMENT_TEAM`). With no team, builds use `CODE_SIGNING_ALLOWED=NO`.
3. Set the name: `CFBundleDisplayName` in `shells/macos/Support/Info.plist` (from `name` in
   `app.config.ts`). Leave the target name unless they ask.
4. Run `cd shells/macos/KitCore && swift test`.
5. Run `cd shells/macos && xcodegen generate && xcodebuild -scheme PollyKit -configuration Debug CODE_SIGNING_ALLOWED=NO build`.
6. Tell them how to run it: open `shells/macos/PollyKit.xcodeproj` and press Run. Each permission
   (microphone, Screen Recording, Accessibility) is asked the first time a feature needs it.
7. Removing it: delete `shells/macos/` and `powers/macos/`. Nothing else depends on them.
