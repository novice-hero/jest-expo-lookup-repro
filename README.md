# jest-expo attemptLookup repeats the same failed stack walk for every requireNativeView('ExpoUI') call

Minimal reproduction for a jest-expo 58 test-speed problem in projects that use `@expo/ui`.

`jest-expo/src/preset/setup.js` finds a native module's mock in `attemptLookup`. It walks the current stack trace and reads the source of every frame that exists on disk with `fs.readFileSync` until one matches `requireNativeModule('<Name>')`. The result is not remembered, so the next lookup of the same name walks and reads the stack again.

`@expo/ui` calls `requireNativeView('ExpoUI', ...)` at import time from most of its modules, so importing `@expo/ui/swift-ui` runs `attemptLookup('ExpoUI')` 76 times. `@expo/ui` has no `mocks/ExpoUI`, so every walk ends without a match. The cost grows with the import chain: in an app, `@expo/ui` loads through screens, layouts and components, and each of those files is read again on every lookup.

The project is a blank SDK 58 app with `@expo/ui`, plus 20 identical test files. Each test file requires a chain of 15 small modules (`src/m01.js` to `src/m15.js`), and the last one requires `@expo/ui/swift-ui`.

## Steps

```sh
npm ci
npm run bench
```

`npm run bench` times three warm in-band runs, then counts the stack walks and file reads in `attemptLookup` in one more run. It does this once on the published package and once with `patches/jest-expo+58.0.16.patch` applied, then restores the published file (`bench.mjs`).

To try the fix by hand: `npx patch-package` applies the patch, and `npx patch-package --reverse` removes it.

## Results

macOS, Node 22.23.4, Apple M1 Pro (10 cores), warm cache, `--runInBand`, two bench runs:

| Setup | Wall time | Stack walks in attemptLookup | Files read by attemptLookup |
| --- | --- | --- | --- |
| jest-expo 58.0.16 | 3.5–3.7 s | 1,640 (1,520 for `ExpoUI`) | 14,944 (54 MB) |
| jest-expo 58.0.16 + patch | 1.8–1.9 s | 100 (20 for `ExpoUI`) | 304 (1 MB) |

## Proposed fix

Remember the result per module name, `null` included. The same name always resolves to the same mock (or to none), so the lookup result does not change. Jest runs the setup file again for each test file, so the cache never outlives one file.

```diff
+const lookupCache = new Map();
 function attemptLookup(moduleName) {
+  if (!lookupCache.has(moduleName)) lookupCache.set(moduleName, attemptLookupUncached(moduleName));
+  return lookupCache.get(moduleName);
+}
+
+function attemptLookupUncached(moduleName) {
   // hack to get the package name from the module name
   const filePath = stackTrace.getSync().find((line) => {
```
