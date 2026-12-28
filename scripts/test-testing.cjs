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
rhine_add_test(new_case demo.unit.runs unit "普通测试" COMMAND "${node}" -e "process.exit(0)")
rhine_add_test(device_case demo.device.probes integration "设备探测" REQUIRES gpu COMMAND "${node}" -e "process.exit(77)")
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

const { select, reconcile, summarize } = require('./testing/ctest.cjs');
test('精确复现拒绝未知名称，结果核对拒绝漏跑、重复与未授权跳过', () => {
    const entry = { name: 'qt_sample', id: 'demo.test.runs', title: '示例', module: 'demo' };
    assert.deepEqual(select([entry], entry.id), [entry]);
    assert.throws(() => select([entry], '.*'), /唯一测试/);
    const missing = reconcile([entry], []);
    assert.equal(missing[0].status, 'missing');
    assert.match(summarize(missing, 1), /npm test -- --case demo.test.runs/);
    const skip = { name: entry.name, status: 'skipped', notes: [] };
    assert.throws(() => reconcile([entry], [skip, skip]), /重复/);
    assert.throws(() => reconcile([], [skip]), /计划外/);
    assert.equal(reconcile([entry], [skip])[0].status, 'failed');
    assert.equal(reconcile([{ ...entry, requires: 'gpu' }], [skip])[0].status, 'skipped');
});

test('重复业务 ID 在配置期失败', (t) => {
    assert.throws(
        () =>
            configure(
                t,
                `
rhine_add_test(first demo.test.runs unit "测试" COMMAND cmake -E true)
rhine_add_test(second demo.test.runs unit "重复" COMMAND cmake -E true)
`,
            ),
        /Duplicate test id/,
    );
});
