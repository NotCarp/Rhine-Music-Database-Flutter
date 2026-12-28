const fs = require('node:fs');
const path = require('node:path');
const { discover, execute, runStages } = require('./testing/stages.cjs');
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

const { tests, hardware } = discover();
const stages = [];
function command(title, binary, ...args) {
    stages.push({ title, run: () => execute(binary, args) });
}

command('项目结构', python, 'scripts/check-qt-project.py');
command('音源依赖锁定', process.execPath, 'scripts/check-music-upstream.cjs');
command('Node 离线回归', process.execPath, '--test', '--test-concurrency=1', ...tests);
for (const file of fs
    .readdirSync('scripts')
    .filter((name) => /^test-.+\.py$/.test(name))
    .sort()) {
    command(file, python, 'scripts/' + file, '-v');
}
stages.push({ title: 'Qt 桌面测试', run: () => runCTest(python) });
for (const { script, requires } of hardware) {
    stages.push({ title: script, skip: '专用设备任务需要 ' + requires });
}
if (win) {
    command('DXC 缓存', process.execPath, 'scripts/check-dxc-cache.cjs');
}
if (fs.existsSync(pluginRoot)) {
    command('插件清单与描述文件', process.execPath, 'scripts/check-packaged-flavor.cjs', bridgeRoot);
    command('插件包与桥接路由', process.execPath, 'scripts/check-packaged-bridge.cjs', bridgeRoot);
} else {
    command('纯核心包边界', process.execPath, 'scripts/check-packaged-core.cjs', bridgeRoot);
}
for (const file of fs
    .readdirSync('Qt/tests')
    .filter((name) => name.endsWith('.bridge.cjs'))
    .sort()) {
    command(file, process.execPath, 'Qt/tests/' + file, bridgeRoot);
}
if (mac) {
    command('macOS 应用签名', 'codesign', '--verify', '--deep', '--strict', app);
}
command('Qt 依赖审计', python, 'scripts/audit-qt.py', app);
command('发行渠道验证', process.execPath, 'scripts/check-distribution.cjs');
command('成品启动与离线自检', process.execPath, 'scripts/check-packaged-app.cjs', app);
runStages(stages);
