const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { app, resourceDirectory } = require('./app-layout.cjs');
process.chdir(path.resolve(__dirname, '..'));
const mac = process.platform === 'darwin';
const win = process.platform === 'win32';
const resources = path.join(app, resourceDirectory);
const bridgeRoot = path.join(resources, 'MusicBridge');
const pluginRoot = path.join(bridgeRoot, 'local-plugins');
// 统一使用 python3：多数发行版不再提供 python 命令。
const python = process.env.PYTHON || (win ? 'python' : 'python3');
const { runCTest } = require('./testing/ctest.cjs');
const args = process.argv.slice(2);
if (args.length) {
    if (args.length !== 2 || args[0] !== '--case' || !args[1]) {
        throw new Error('用法 npm test [-- --case <id>]');
    }
    runCTest(python, args[1], 'output/qt-build', 'output/test-case');
    process.exit(0);
}

function run(command, args, env = {}) {
    const result = spawnSync(command, args, {
        stdio: 'inherit',
        env: {
            ...process.env,
            ...env,
        },
    });
    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        process.exit(result.status || 1);
    }
}
run(python, ['scripts/check-qt-project.py']);
run(process.execPath, ['scripts/check-music-upstream.cjs']);
run(process.execPath, ['--test', 'scripts/test-distribution.cjs']);
run(process.execPath, ['--test', 'scripts/test-testing.cjs']);
run(process.execPath, ['--test', 'scripts/test-startup-voice-loudness.cjs']);
run(process.execPath, ['--test', 'scripts/test-ffmpeg-decoders.cjs']);
run(process.execPath, ['--test', 'scripts/test-ios-bridge-plugin.cjs']);
run(process.execPath, ['--test', 'scripts/test-plugin-registry.cjs']);
run(process.execPath, ['--test', 'scripts/test-system-proxy.cjs']);
run(process.execPath, ['--test', 'scripts/test-plugin-package.cjs']);

runCTest(python);
if (win) {
    run(process.execPath, ['scripts/check-dxc-cache.cjs']);
}
// 验证最终应用包
const bridgeTests = [
    'Qt/tests/local-lyrics.cjs',
    'Qt/tests/local-lyrics-enhanced.cjs',
    'Qt/tests/ios-bridge.cjs',
];
if (fs.existsSync(pluginRoot)) {
    run(process.execPath, ['scripts/check-packaged-flavor.cjs', bridgeRoot]);
    run(process.execPath, ['scripts/check-packaged-bridge.cjs', bridgeRoot]);
} else {
    run(process.execPath, ['scripts/check-packaged-core.cjs', bridgeRoot]);
}
for (const script of bridgeTests) {
    run(process.execPath, [script, bridgeRoot]);
}
if (mac) {
    run('codesign', ['--verify', '--deep', '--strict', app]);
}
run(python, ['scripts/audit-qt.py', app]);
run(process.execPath, ['scripts/check-distribution.cjs']);
run(process.execPath, ['scripts/check-packaged-app.cjs', app]);
console.log('Cross-platform offline regressions and application package audit passed');
