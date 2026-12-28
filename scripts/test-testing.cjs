const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readCatalog } = require('./testing/catalog.cjs');

function configure(t, registrations) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rhine tests '));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const modulePath = path.resolve(__dirname, '../cmake/RhineTesting.cmake').replaceAll('\\', '/');
    fs.writeFileSync(
        path.join(root, 'CMakeLists.txt'),
        `
cmake_minimum_required(VERSION 3.24)
project(Discovery NONE)
enable_testing()
include("${modulePath}")
${registrations}
`,
    );
    execFileSync('cmake', ['-S', root, '-B', root, '-G', 'Ninja'], { stdio: 'pipe' });
    return root;
}

test('新增测试自动执行，设备缺失只跳过声明了设备要求的测试', (t) => {
    const node = process.execPath.replaceAll('\\', '/');
    const root = configure(
        t,
        `
rhine_add_test(new_case COMMAND "${node}" -e "process.exit(0)")
rhine_add_test(device_case REQUIRES gpu COMMAND "${node}" -e "process.exit(77)")
`,
    );
    const tests = readCatalog(root);
    assert.deepEqual(tests.map((entry) => entry.name).sort(), ['device_case', 'new_case']);
    assert.ok(tests.every((entry) => entry.built && !entry.disabled));
    const log = execFileSync('ctest', ['--test-dir', root, '--no-tests=error'], { encoding: 'utf8' });
    assert.match(log, /new_case[^\n]*Passed/);
    assert.match(log, /device_case[^\n]*Skipped/);
});

test('空测试集不能通过发现阶段', (t) => {
    assert.throws(() => readCatalog(configure(t, '')), /未发现测试/);
});
