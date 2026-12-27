'use strict';

// GitHub Actions 冷启动所需的 HarmonyOS Command Line Tools 安装器。
// 运行环境固定为 ubuntu-24.04 x64；下载物必须在调用前通过 SHA-256 校验，
// 解压后把 SDK、hvigor、ohpm 与内置 Node/JRE 暴露给 npm run 构建入口。
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function requirePath(file, hint) {
    if (!fs.existsSync(file)) {
        throw new Error(`${hint}: ${file}`);
    }
}

function sha256(file) {
    const hash = crypto.createHash('sha256');
    const descriptor = fs.openSync(file, 'r');
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    try {
        while (true) {
            const read = fs.readSync(descriptor, buffer, 0, buffer.length, null);
            if (read === 0) {
                break;
            }
            hash.update(buffer.subarray(0, read));
        }
    } finally {
        fs.closeSync(descriptor);
    }
    return hash.digest('hex');
}

function ensureHvigorPackageBoundary(toolsRoot) {
    // The repository root declares "type": "module" for its npm scripts,
    // while Hvigor's launcher is CommonJS. A nearest package.json inside
    // the toolchain keeps Node from inheriting the repository's module type.
    const hvigorPackageFile = path.join(toolsRoot, 'hvigor', 'package.json');
    fs.mkdirSync(path.dirname(hvigorPackageFile), { recursive: true });
    fs.writeFileSync(hvigorPackageFile, '{\n    "private": true,\n    "type": "commonjs"\n}\n');
}

function main() {
    const toolsRoot = process.env.RHINE_HARMONY_ROOT ? path.resolve(process.env.RHINE_HARMONY_ROOT) : '';
    if (!toolsRoot) {
        throw new Error('RHINE_HARMONY_ROOT is required');
    }

    const expected = (
        process.env.RHINE_OHOS_COMMAND_LINE_TOOLS_SHA256 ||
        'a884ba67162d1678a352fbe4eddb233042953429b5bd93802232e0feeb2022c3'
    ).toLowerCase();
    const required = [
        path.join(toolsRoot, 'bin', 'hvigorw'),
        path.join(toolsRoot, 'bin', 'ohpm'),
        path.join(toolsRoot, 'tool', 'node', 'bin', 'node'),
        path.join(toolsRoot, 'tool', 'jre', 'bin', 'java'),
        path.join(toolsRoot, 'sdk', 'default', 'openharmony', 'toolchains', 'hdc'),
    ];
    const manifest = path.join(toolsRoot, '.rhine-toolchain-version');
    if (
        required.every((file) => fs.existsSync(file)) &&
        fs.existsSync(manifest) &&
        fs.readFileSync(manifest, 'utf8').includes(`sha256=${expected}`)
    ) {
        ensureHvigorPackageBoundary(toolsRoot);
        console.log(`HarmonyOS Command Line Tools already installed: ${toolsRoot}`);
        return;
    }

    const localArchive = path.resolve(toolsRoot, '..', 'commandline-tools-linux-x64-26.0.1.450.zip');
    const archive = process.env.RHINE_OHOS_COMMAND_LINE_TOOLS_ARCHIVE || localArchive;
    requirePath(archive, 'HarmonyOS Command Line Tools archive missing');
    const actual = sha256(archive);
    if (actual !== expected) {
        throw new Error(
            `HarmonyOS Command Line Tools checksum mismatch: expected ${expected}, got ${actual}`,
        );
    }

    if (!fs.existsSync(toolsRoot)) {
        fs.mkdirSync(toolsRoot, { recursive: true });
    }

    // The official archive also contains the emulator, previewer and IDE
    // helpers. Keep the HarmonyOS SDK's hms toolchains/ets/native components:
    // Hvigor's HosSdkInfo requires them for products with runtimeOS=HarmonyOS.
    // Exclude only the unrelated emulator/previewer/IDE trees.
    const unpackDirectory = path.join(toolsRoot, '..', '.ohos-clt-unpack');
    fs.rmSync(unpackDirectory, { recursive: true, force: true });
    fs.mkdirSync(unpackDirectory, { recursive: true });
    const result = spawnSync(
        'unzip',
        [
            '-q',
            archive,
            '-x',
            '*/emulator/*',
            'emulator/*',
            '*/sdk/default/hms/previewer/*',
            'sdk/default/hms/previewer/*',
            '*/sdk/default/openharmony/previewer/*',
            'sdk/default/openharmony/previewer/*',
            '*/sdk/default/openharmony/native/docs/*',
            'sdk/default/openharmony/native/docs/*',
            '*/sdk/default/openharmony/native/llvm/bin/clangd',
            'sdk/default/openharmony/native/llvm/bin/clangd',
            '*/sdk/default/openharmony/native/llvm/bin/clang-tidy',
            'sdk/default/openharmony/native/llvm/bin/clang-tidy',
            '*/sdk/default/openharmony/native/llvm/bin/clang-check',
            'sdk/default/openharmony/native/llvm/bin/clang-check',
            '*/sdk/default/openharmony/native/llvm/bin/lldb-server',
            'sdk/default/openharmony/native/llvm/bin/lldb-server',
            '*/sdk/default/openharmony/native/llvm/bin/python',
            'sdk/default/openharmony/native/llvm/bin/python',
            '*/sdk/default/openharmony/native/llvm/lib/liblldb*',
            'sdk/default/openharmony/native/llvm/lib/liblldb*',
            '*/appanalyzer/*',
            'appanalyzer/*',
            '*/codelinter/*',
            'codelinter/*',
            '*/codescanner/*',
            'codescanner/*',
            '*/arkts-lsp/*',
            'arkts-lsp/*',
            '*/arktsdoc/*',
            'arktsdoc/*',
            '*/apicompat/*',
            'apicompat/*',
            '*/hstack/*',
            'hstack/*',
            '-d',
            unpackDirectory,
        ],
        { stdio: 'inherit' },
    );
    if (result.status !== 0) {
        throw new Error(`unzip failed while extracting Command Line Tools: ${result.status}`);
    }

    const source = fs.existsSync(path.join(unpackDirectory, 'command-line-tools'))
        ? path.join(unpackDirectory, 'command-line-tools')
        : unpackDirectory;
    try {
        requirePath(path.join(source, 'bin', 'hvigorw'), 'Command Line Tools archive layout invalid');
        requirePath(path.join(source, 'sdk', 'default', 'openharmony'), 'HarmonyOS SDK missing from archive');
        for (const name of fs.readdirSync(source)) {
            const target = path.join(toolsRoot, name);
            fs.rmSync(target, { recursive: true, force: true });
            fs.renameSync(path.join(source, name), target);
        }
    } finally {
        fs.rmSync(unpackDirectory, { recursive: true, force: true });
    }

    for (const file of required) {
        requirePath(file, 'HarmonyOS Command Line Tools installation incomplete');
    }
    ensureHvigorPackageBoundary(toolsRoot);
    fs.writeFileSync(manifest, `sha256=${expected}\npackage=HarmonyOS Command Line Tools 26.0.1.450\n`);

    console.log(`HarmonyOS Command Line Tools installed: ${toolsRoot}`);
}

main();
