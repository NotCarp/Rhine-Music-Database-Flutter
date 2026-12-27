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
const flutter = path.join(root, 'third_party', 'ohos', 'flutter', 'bin', 'flutter');
const pubspec = path.join(root, 'pubspec.yaml');
const pubspecLock = path.join(root, 'pubspec.lock');
const generatedPluginsFile = path.join(root, 'linux', 'flutter', 'generated_plugins.cmake');
const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const online = process.argv.includes('--online');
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

// `--online` is the clean-CI contract path: it only runs the pure Dart OHOS
// platform tests and must not require a HarmonyOS SDK/Hvigor installation.
const env = ohosEnvironment({ contractOnly: online });
const generatedPluginsBackup = fs.readFileSync(generatedPluginsFile);
const pubspecBackup = fs.readFileSync(pubspec);
const pubspecLockBackup = fs.readFileSync(pubspecLock);
ohosDeps.restorePubspec();
try {
    if (online) {
        // A clean CI runner has no populated pub cache yet. Resolve the
        // unmodified pubspec first so buildOverrides() can clone the locked
        // jni and facade packages into the isolated OHOS cache.
        ohosDeps.restorePubspec();
        ohosDeps.writeOverrides({});
        run(['pub', 'get'], env);
    }
    ohosDeps.buildOverrides();
    run(['pub', 'get', ...(online ? [] : ['--offline'])], env);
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
