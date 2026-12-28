// 从当前平台实际生成的 CTest 注册表读取，保留同一程序的不同参数化场景。
const { execFileSync } = require('node:child_process');

function readCatalog(directory = 'output/qt-build') {
    const output = execFileSync('ctest', ['--test-dir', directory, '--show-only=json-v1'], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    });
    const { tests } = JSON.parse(output);
    if (!tests.length) {
        throw new Error('CTest 未发现测试，请检查构建配置');
    }
    return tests.map(({ name, command, properties }) => {
        const props = Object.fromEntries(properties.map(({ name, value }) => [name, value]));
        return {
            name,
            labels: props.LABELS ?? [],
            disabled: Boolean(props.DISABLED),
            built: Boolean(command?.length),
        };
    });
}

if (require.main === module) {
    const tests = readCatalog();
    if (process.argv.includes('--json')) {
        console.log(JSON.stringify(tests, null, 2));
    } else {
        for (const test of tests) {
            const status = [test.disabled && '已禁用', !test.built && '缺少程序'].filter(Boolean);
            console.log([test.name, ...test.labels, ...status].join('  '));
        }
        console.log('CTest 注册总数', tests.length);
    }
}

module.exports = { readCatalog };
