'use strict';

// 本地 OHOS 回归入口。
//
// 临时把 OpenHarmony 插件/UI 补丁应用到构建副本，运行 OHOS Flutter 测试后
// 恢复根 pubspec.yaml / pubspec.lock 与 pubspec_overrides.yaml。
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const ohosDeps = require('./ohos-deps.cjs');
const { ohosEnvironment } = require('./build-flutter-ohos.cjs');

const root = path.resolve(__dirname, '..');
const pubspec = path.join(root, 'pubspec.yaml');
const pubspecLock = path.join(root, 'pubspec.lock');
const generatedPluginsFile = path.join(root, 'linux', 'flutter', 'generated_plugins.cmake');
const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const online = process.argv.includes('--online');
const flutter = online
    ? process.env.RHINE_FLUTTER || 'flutter'
    : path.join(root, 'third_party', 'ohos', 'flutter', 'bin', 'flutter');
const tests = requested.length > 0 ? requested : ['test/platform/ohos_platform_services_test.dart'];

function run(args, env) {
    const result = spawnSync(flutter, ['--suppress-analytics', ...args], {
        cwd: root,
        env,
        stdio: 'inherit',
    });
    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`OHOS Flutter exited with ${result.status}`);
    }
}

// `--online` is the clean-CI contract path: it runs the shared Flutter tests
// against the standard Flutter SDK. OHOS Flutter requires an installed
// HarmonyOS SDK even for `pub get`, so this path must not use it.
const env = online ? process.env : ohosEnvironment();
const generatedPluginsBackup = fs.readFileSync(generatedPluginsFile);
const pubspecBackup = fs.readFileSync(pubspec);
const pubspecLockBackup = fs.readFileSync(pubspecLock);
ohosDeps.restorePubspec();
try {
    if (online) {
        // The contract suite runs on standard Flutter with the unmodified
        // manifest; it must neither require an OHOS SDK nor generate
        // OHOS-only dependency overrides.
        run(['pub', 'get'], env);
    } else {
        ohosDeps.buildOverrides();
        run(['pub', 'get', '--offline'], env);
    }
    run(['test', ...tests, '-r', 'expanded'], env);
} finally {
    fs.writeFileSync(generatedPluginsFile, generatedPluginsBackup);
    // `pub get` may refresh content-hashes in pubspec.lock even when the
    // dependency graph is unchanged. Restore both files from the snapshots so
    // a local OHOS test never leaks changes into Android/Linux builds.
    fs.writeFileSync(pubspec, pubspecBackup);
    fs.writeFileSync(pubspecLock, pubspecLockBackup);
    ohosDeps.restorePubspec();
    ohosDeps.writeOverrides({});
}
