# jest-expo attemptLookup reads every stack frame again for every requireNativeView('ExpoUI') call

Minimal reproduction for a jest-expo 58 test-speed problem in projects that use `@expo/ui`.

`jest-expo/src/preset/setup.js` finds a native module's mock in `attemptLookup`. It walks the current stack trace and reads the source of every frame that exists on disk with `fs.readFileSync` until one matches `requireNativeModule('<Name>')`. Nothing is remembered, so the next lookup reads the same files again.

`@expo/ui` calls `requireNativeView('ExpoUI', ...)` at import time from most of its modules, so importing `@expo/ui/swift-ui` runs `attemptLookup('ExpoUI')` 76 times. `@expo/ui` has no `mocks/ExpoUI`, so every walk reads the whole stack and ends without a match. When `@expo/ui` loads while a screen renders, `react-reconciler.development.js` (814 KB) is on the stack and is read again on every lookup. In our app this happens under expo-router's `renderRouter`, where route files load during the render.

The project is a blank SDK 58 app with `@expo/ui` and `@testing-library/react-native`, plus 20 identical test files. Each test file renders a component that requires a chain of 3 small modules (`src/m01.js` to `src/m03.js`), and the last one requires `@expo/ui/swift-ui`.

## Steps

```sh
npm ci
npm run bench
```

`npm run bench` times three warm in-band runs, then counts the stack walks and file reads in `attemptLookup` in one more run. It does this once on the published package and once with `patches/jest-expo+58.0.16.patch` applied, then restores the published file (`bench.mjs`).

To try the fix by hand: `npx patch-package` applies the patch, and `npx patch-package --reverse` removes it.

## Results

macOS, Node 22.23.4, Apple M1 Pro (10 cores), warm cache, `--runInBand`, four bench runs (median of three runs each):

| Setup | Wall time | Stack walks in attemptLookup | Files read by attemptLookup |
| --- | --- | --- | --- |
| jest-expo 58.0.16 | 14.0–16.0 s | 1,640 (1,520 for `ExpoUI`) | 24,484 (12.5 GB) |
| jest-expo 58.0.16 + patch | 3.3–3.6 s | 1,640 (1,520 for `ExpoUI`) | 244 (18 MB) |

## Proposed fix

Remember whether a file calls `requireNativeModule(name)`, per module name and file. Files do not change during a test run, so every lookup returns the same mock (or none) as before, from any stack. The lookup still runs each time and still calls `jest.requireActual`, so `jest.resetModules()` still gives a fresh mock. Jest runs the setup file again for each test file, so the cache never outlives one file.

```diff
+// Files do not change during a test run, so remember whether a file calls requireNativeModule(name).
+const frameMatchCache = new Map();
+function fileCallsNativeModule(fileName, moduleName) {
+  if (!fs.existsSync(fileName)) {
+    return false;
+  }
+  const fileContents = fs.readFileSync(fileName, { encoding: 'utf8' });
+  // Matches requireNativeModule<OptionalGeneric>("ModuleName")
+  const regexPattern = new RegExp(
+    `require(?:Optional)?NativeModule\\s*(?:<${moduleName}Module>)?\\s*\\(['"]${moduleName}['"]\\)`
+  );
+  return regexPattern.test(fileContents);
+}
+
 function attemptLookup(moduleName) {
   // hack to get the package name from the module name
   const filePath = stackTrace.getSync().find((line) => {
@@
     if (/[\\/]node_modules[\\/](?:@jest[\\/]|jest-[^\\/]+[\\/])/.test(line.fileName)) {
       return false;
     }
-    if (!fs.existsSync(line.fileName)) {
-      return false;
+    const key = `${moduleName}\n${line.fileName}`;
+    if (!frameMatchCache.has(key)) {
+      frameMatchCache.set(key, fileCallsNativeModule(line.fileName, moduleName));
     }
-    const fileContents = fs.readFileSync(line.fileName, { encoding: 'utf8' });
-    // Matches requireNativeModule<OptionalGeneric>("ModuleName")
-    const regexPattern = new RegExp(
-      `require(?:Optional)?NativeModule\\s*(?:<${moduleName}Module>)?\\s*\\(['"]${moduleName}['"]\\)`
-    );
-
-    if (regexPattern.test(fileContents)) {
-      return true;
-    }
-    return false;
+    return frameMatchCache.get(key);
   });
```

Caching the result per module name is not safe: the result depends on which files are on the stack, and a cached module object survives `jest.resetModules()`.
