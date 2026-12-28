'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const ohosDeps = require('../scripts/ohos-deps.cjs');
const nodeOhos = require('../scripts/build-node-ohos.cjs');

function temporaryDirectory(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rhine-ohos-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    return directory;
}

test('OHOS UI dependency patch groups OHOS with Android mobile branches', (t) => {
    const directory = temporaryDirectory(t);
    const lib = path.join(directory, 'lib');
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(
        path.join(lib, 'example.dart'),
        [
            'final label = switch (platform) {',
            '  case TargetPlatform.android:',
            '    yield "android";',
            '  TargetPlatform.android || TargetPlatform.iOS => "mobile",',
            '  _ => "other",',
            '};',
            'final isMobile = TargetPlatform.android || platform == TargetPlatform.fuchsia;',
            '',
        ].join('\n'),
    );

    assert.equal(ohosDeps.addOhosCases(directory), 1);
    const patched = fs.readFileSync(path.join(lib, 'example.dart'), 'utf8');
    assert.match(patched, /case TargetPlatform\.android:\n\s+case TargetPlatform\.ohos:/);
    assert.match(patched, /final isMobile = TargetPlatform\.android \|\| TargetPlatform\.ohos \|\|/);
});

test('OHOS JNI package patch is deterministic and reusable', (t) => {
    const directory = temporaryDirectory(t);
    const lib = path.join(directory, 'lib');
    fs.mkdirSync(lib, { recursive: true });
    const file = path.join(lib, '_internal.dart');
    fs.writeFileSync(
        file,
        [
            '@AbiSpecificIntegerMapping({',
            '  Abi.androidRiscv64: ffi.Int32(),',
            '  Abi.linuxArm64: ffi.Int32(),',
            '})',
            'final class Int32 extends AbiSpecificInteger {',
            '  const Int32();',
            '}',
            '',
        ].join('\n'),
    );

    const once = ohosDeps.patchJniOhosAbi(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, once);
    const twice = ohosDeps.patchJniOhosAbi(once);
    assert.equal(twice, once);
    assert.match(twice, /Abi\.ohosArm: ffi\.Int32\(\)/);
    assert.match(twice, /Abi\.ohosArm64: ffi\.Int32\(\)/);
    assert.match(twice, /Abi\.ohosX64: ffi\.Int32\(\)/);
});

test('OHOS build script exposes HAP verification helpers', () => {
    const source = fs.readFileSync(path.join(root, 'scripts', 'build-flutter-ohos.cjs'), 'utf8');
    assert.match(
        source,
        /if \(debug\) \{\s+required\.push\('resources\/rawfile\/flutter_assets\/kernel_blob\.bin'\);/s,
    );
    assert.match(source, /required\.push\(`libs\/\$\{archDir\}\/libapp\.so`\);/);
    assert.match(source, /HAP unexpectedly contains signing metadata/);
    assert.match(source, /resources\/rawfile\/qml\/Main\.qml/);
    assert.match(source, /RHINE_HOST_QT \|\| process\.env\.QT_ROOT_DIR/);
    assert.match(source, /`-DQT_HOST_PATH=\$\{hostQt\}`/);
});

test('OHOS Qt storage uses Context.filesDir shared with Flutter', () => {
    const appStorage = fs.readFileSync(path.join(root, 'Qt', 'src', 'AppStorage.cpp'), 'utf8');
    const platform = fs.readFileSync(path.join(root, 'Qt', 'src', 'PlatformOhos.cpp'), 'utf8');
    const engine = fs.readFileSync(path.join(root, 'Qt', 'src', 'Engine.cpp'), 'utf8');
    assert.match(
        appStorage,
        /#ifdef Q_OS_HARMONY[\s\S]*qEnvironmentVariable\("HOME"\)[\s\S]*return QDir\(filesDir\)\.absolutePath\(\);/,
    );
    assert.match(
        appStorage,
        /#ifdef Q_OS_HARMONY[\s\S]*return QStandardPaths::writableLocation\(QStandardPaths::AppLocalDataLocation\);/,
    );
    assert.match(platform, /const auto filesDir = AppStorage::dataDirectory\(\);/);
    assert.match(engine, /#if defined\(Q_OS_ANDROID\) \|\| defined\(Q_OS_HARMONY\)\s+case Qt::Key_Back:/);
});

test('OHOS Qt back key is intercepted in ArkUI and dispatched to the Qt window', () => {
    const page = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'pages', 'MainWindowNativeNode.ets'),
        'utf8',
    );
    const patchSource = fs.readFileSync(path.join(root, 'scripts', 'qt-ohos-patches.cjs'), 'utf8');
    assert.match(
        page,
        /onBackPress\(\): boolean[\s\S]*AppStorage\.get<Object>\('qohosAbility'\)[\s\S]*handleAbilityOnBackPressed\(ability\)/,
    );
    assert.match(page, /import qpa from 'libqohos\.so'/);
    assert.match(patchSource, /name: 'ohos-qability-back-key-bridge'/);
    assert.match(patchSource, /handleAbilityOnBackPressed/);
    assert.match(patchSource, /QEvent::KeyPress, Qt::Key_Back/);
    assert.match(patchSource, /QEvent::KeyRelease, Qt::Key_Back/);
    assert.match(patchSource, /QGuiApplication::allWindows\(\)/);
});

test('OHOS entry routes FullMode before starting the Flutter surface', () => {
    const entry = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'entryability', 'EntryAbility.ets'),
        'utf8',
    );
    const module = fs.readFileSync(path.join(root, 'ohos', 'entry', 'src', 'main', 'module.json5'), 'utf8');
    const mode = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'common', 'AppMode.ets'),
        'utf8',
    );
    const platformPlugin = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'plugins', 'RhinePlatformPlugin.ets'),
        'utf8',
    );
    assert.match(entry, /readPersistedMode\(/);
    assert.match(entry, /routeEntryToFullMode\(/);
    assert.match(entry, /onNewWant\(/);
    assert.match(entry, /onCreate\(want: Want, launchParam: AbilityConstant\.LaunchParam\)[\s\S]*super\.onCreate\(want, launchParam\);/);
    assert.match(entry, /onWindowStageCreate\(windowStage: Window\.WindowStage\)[\s\S]*readPersistedMode\(/);
    assert.doesNotMatch(entry, /onCreate[\s\S]*return;\s*\}\s*super\.onCreate/);
    assert.match(entry, /applyRotationPolicy\(/);
    assert.match(mode, /readPersistedMode\(/);
    assert.match(mode, /value === 'full'/);
    assert.match(mode, /startAbility\(/);
    assert.match(mode, /abilityName: FULL_ABILITY/);
    assert.match(mode, /terminateSelf\(/);
    assert.match(mode, /setPreferredOrientation\(/);
    assert.match(module, /"orientation":\s*"auto_rotation_unspecified"/);
    // Qt OHOS QAbilityStage.onAcceptWant() 自己管理 instanceKey，官方模板
    // 使用 specified；singleton 会绕过这层实例协商。
    assert.match(module, /"launchType":\s*"specified"/);
    assert.match(module, /"removeMissionAfterTerminate":\s*true/);
    assert.match(platformPlugin, /terminateSelf\(/);
    assert.match(
        platformPlugin,
        /const pluginDirectory = `\$\{this\.appContext\.filesDir\}\/plugins`;[\s\S]*this\.nodeHost\.ensureStarted\(\)[\s\S]*result\.success\(pluginDirectory\);/,
    );
});

test('OHOS names use the canonical product name', () => {
    const files = [
        path.join(root, 'ohos', 'AppScope', 'resources', 'base', 'element', 'string.json'),
        path.join(root, 'ohos', 'entry', 'src', 'main', 'resources', 'base', 'element', 'string.json'),
        path.join(root, 'ohos', 'entry', 'src', 'main', 'resources', 'en_US', 'element', 'string.json'),
        path.join(root, 'ohos', 'entry', 'src', 'main', 'resources', 'zh_CN', 'element', 'string.json'),
    ];
    for (const file of files) {
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        const values = Object.fromEntries(json.string.map((item) => [item.name, item.value]));
        assert.equal(values.app_name ?? values.EntryAbility_label, 'RHINE MUSIC DATABASE');
        assert.ok(values.module_desc === undefined || /RHINE MUSIC DATABASE/.test(values.module_desc));
        assert.ok(
            values.EntryAbility_desc === undefined || /RHINE MUSIC DATABASE/.test(values.EntryAbility_desc),
        );
        assert.ok(
            values.QAbility_desc === undefined || /RHINE MUSIC DATABASE FullMode/.test(values.QAbility_desc),
        );
    }
});

test('OHOS media session is wired in ArkTS and native Qt', () => {
    const platform = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'plugins', 'RhinePlatformPlugin.ets'),
        'utf8',
    );
    const mediaHost = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'plugins', 'RhineMediaSessionHost.ets'),
        'utf8',
    );
    const ohosWindow = fs.readFileSync(path.join(root, 'Qt', 'src', 'PlatformOhos.cpp'), 'utf8');
    const ohosCmake = fs.readFileSync(path.join(root, 'Qt', 'Ohos.cmake'), 'utf8');
    assert.match(mediaHost, /@ohos\.multimedia\.avsession/);
    assert.match(mediaHost, /@ohos\.multimedia\.image/);
    assert.match(mediaHost, /createAVSession/);
    assert.match(mediaHost, /setAVMetadata/);
    assert.match(mediaHost, /setAVPlaybackState/);
    assert.match(mediaHost, /createImageSource\(path\)/);
    assert.match(mediaHost, /createPixelMap\(/);
    assert.match(mediaHost, /metadata\.mediaImage = cover/);
    assert.match(mediaHost, /releaseCover\(/);
    assert.match(mediaHost, /title: '', artist: '', album: ''/);
    assert.match(platform, /media_session\/events/);
    assert.match(platform, /new RhineMediaSessionHost\(ability\.context, this\.mediaStream\)/);
    assert.match(mediaHost, /private context: common\.UIAbilityContext/);
    assert.match(mediaHost, /constructor\(context: common\.UIAbilityContext/);
    assert.match(mediaHost, /session\.on\('play'/);
    assert.match(mediaHost, /session\.on\('seek'/);
    assert.match(mediaHost, /LOOP_MODE_SEQUENCE[\s\S]*mode:off/);
    assert.match(ohosWindow, /OH_AVSession_Create/);
    assert.match(ohosWindow, /OH_AVSession_SetAVMetadata/);
    assert.match(ohosWindow, /OH_AVSession_SetPlaybackState|OH_AVSession_SetPlaybackPosition/);
    assert.match(ohosWindow, /OH_AVSession_RegisterCommandCallback/);
    assert.match(ohosWindow, /OH_AVSession_RegisterSeekCallback/);
    assert.match(ohosWindow, /OH_AVSession_UnregisterCommandCallback/);
    assert.match(ohosWindow, /OH_AVSession_Destroy/);
    assert.match(ohosWindow, /file:\/\/.*AppIdentity::Id.*coverPath/);
    assert.match(ohosCmake, /target_link_libraries\(RhineCore PRIVATE ohavsession\)/);

    const appMode = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'common', 'AppMode.ets'),
        'utf8',
    );
    const qAbility = fs.readFileSync(
        path.join(root, 'ohos', 'entry', 'src', 'main', 'ets', 'qability', 'QAbility.ets'),
        'utf8',
    );
    assert.match(appMode, /setWindowLayoutFullScreen\(true\)/);
    assert.match(appMode, /setWindowSystemBarProperties/);
    assert.match(appMode, /statusBarColor: '#00000000'/);
    assert.match(qAbility, /applyRotationPolicy\(windowStage, true\)/);
    assert.match(qAbility, /onNewWant[\s\S]*applyRotationPolicy\(this\.windowStage, true\)/);
});

test('OHOS build copy dereferences pub-cache symlinks without touching the source', (t) => {
    const directory = temporaryDirectory(t);
    const source = path.join(directory, 'cache-package');
    const destination = path.join(directory, 'build-package');
    fs.mkdirSync(path.join(source, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(source, 'pubspec.yaml'), 'name: fixture\n');
    fs.writeFileSync(path.join(source, 'lib', '_internal.dart'), 'original\n');
    fs.mkdirSync(destination, { recursive: true });
    fs.rmSync(destination, { recursive: true, force: true });
    fs.symlinkSync(source, destination, 'dir');

    ohosDeps.copyPackage(source, destination);
    assert.equal(fs.lstatSync(destination).isSymbolicLink(), false);
    const copiedInternal = path.join(destination, 'lib', '_internal.dart');
    fs.writeFileSync(copiedInternal, 'patched\n');
    assert.equal(fs.readFileSync(copiedInternal, 'utf8'), 'patched\n');
    assert.equal(fs.readFileSync(path.join(source, 'lib', '_internal.dart'), 'utf8'), 'original\n');
});

test('OHOS test runner snapshots and restores pubspec files in finally', () => {
    const source = fs.readFileSync(path.join(root, 'scripts', 'test-ohos.cjs'), 'utf8');
    assert.match(
        source,
        /const pubspecBackup = fs\.readFileSync\(pubspec\);\s+const pubspecLockBackup = fs\.readFileSync\(pubspecLock\);/,
    );
    assert.match(
        source,
        /finally \{\s+fs\.writeFileSync\(generatedPluginsFile, generatedPluginsBackup\);\s+\/\/ `pub get` may refresh content-hashes[\s\S]*fs\.writeFileSync\(pubspec, pubspecBackup\);\s+fs\.writeFileSync\(pubspecLock, pubspecLockBackup\);/,
    );
    assert.match(source, /const online = process\.argv\.includes\('--online'\);/);
    assert.match(source, /const env = online \? process\.env : ohosEnvironment\(\);/);
    assert.match(
        source,
        /if \(online\) \{[\s\S]*run\(\['pub', 'get'\], env\);[^]*run\(\['test', \.\.\.tests, '-r', 'expanded'\], env\);/,
    );
    const buildSource = fs.readFileSync(path.join(root, 'scripts', 'build-flutter-ohos.cjs'), 'utf8');
    assert.match(buildSource, /contractOnly \? '' : harmonyRoot \? path\.join\(harmonyRoot, 'bin'\) : ''/);
    assert.match(buildSource, /contractOnly \? '' : hdc \? path\.dirname\(hdc\) : ''/);
    assert.match(
        buildSource,
        /if \(process\.argv\.includes\('--online'\)\) \{[\s\S]*prepared\.restorePubspec\(\);[\s\S]*prepared\.writeOverrides\(\{\}\);[\s\S]*run\(flutter, \['--suppress-analytics', 'pub', 'get'\], \{ env \}\);/,
    );
    assert.doesNotMatch(buildSource, /entry\.startsWith\('jni-'\)/);
});

test('HarmonyOS CI workflow covers both modes, both architectures and unsigned artifacts', () => {
    const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'harmonyos.yaml'), 'utf8');
    assert.match(workflow, /arch:\s*\[arm64,\s*x64\]/);
    assert.match(workflow, /mode:\s*\[debug,\s*release\]/);
    assert.match(workflow, /native-deps:[\s\S]*matrix:[\s\S]*arch:\s*\[arm64,\s*x64\]/);
    assert.match(workflow, /needs:\s*\[toolchain,\s*contract,\s*native-deps\]/);
    assert.match(
        workflow,
        /name: Verify cached toolchain[\s\S]*node scripts\/install-ohos-ci-toolchain\.cjs/,
    );
    assert.match(workflow, /26\.0\.1\.450-hms-r4/);
    assert.match(workflow, /npm run test:ohos -- --online/);
    assert.match(workflow, /npm run build:node:ohos --/);
    assert.match(workflow, /npm run build:openssl:ohos --/);
    assert.match(workflow, /npm run build:qt:ohos --/);
    assert.match(workflow, /npm run build:flutter:ohos -- --debug --online/);
    assert.match(workflow, /npm run build:flutter:ohos -- --online/);
    assert.match(workflow, /ohos-arm64-release\/arm64_v8a_release\.har/);
    assert.match(workflow, /ohos-x64-release\/x86_64_release\.har/);
    assert.match(workflow, /git rev-parse HEAD:third_party\/qt\/\$module/);
    assert.doesNotMatch(workflow, /git -C third_party\/qt\/\$module rev-parse HEAD/);
    assert.match(workflow, /git rev-parse HEAD:third_party\/ohos\/\$module/);
    assert.match(workflow, /steps\.flutter-cache-keys\.outputs\.keyable/);
    assert.match(workflow, /perl/);
    assert.match(workflow, /RHINE_HOST_QT:\s*\$\{\{\s*steps\.install-qt\.outputs\.qt-root-dir\s*\}\}/);
    assert.match(workflow, /retry "\$\{module\} checkout" git -c http\.version=HTTP\/1\.1/);
    assert.match(workflow, /submodule update --init --depth 1 "\$module"/);
    assert.match(workflow, /refs\/tags\/3\.50\.0\+ohos-0\.0\.1-pre/);
    assert.match(workflow, /third_party\/ohos\/flutter/);
    assert.match(workflow, /third_party\/ohos\/flutter-packages-ui/);
    assert.match(workflow, /third_party\/qt\/qtbase/);
    assert.match(
        workflow,
        /RMD-harmonyos-\$\{\{\s*matrix\.arch\s*\}\}-\$\{\{\s*matrix\.mode\s*\}\}-unsigned/,
    );
    assert.match(workflow, /hap=build\/ohos\/hap\/entry-default-unsigned\.hap[\s\S]*unzip -Z1 "\$hap"/);
    assert.match(workflow, /META-INF\/.*RSA/);
    assert.match(workflow, /CERT\\.\|SIGNATURE/);
    assert.match(workflow, /libc\+\+_shared\.so/);
    assert.match(workflow, /libqohos\.so/);
    assert.match(workflow, /librhine_node\.so/);
    assert.match(workflow, /resources\/rawfile\/qml\/Main\.qml/);
    assert.doesNotMatch(workflow, /downloads\.example\.invalid/);
});

test('HarmonyOS CI toolchain installer verifies cache and excludes the emulator', () => {
    const installer = fs.readFileSync(path.join(root, 'scripts', 'install-ohos-ci-toolchain.cjs'), 'utf8');
    assert.match(installer, /\.rhine-toolchain-version/);
    assert.match(installer, /'\/\*\/emulator\/\*'|\*\/emulator\/\*/);
    assert.doesNotMatch(installer, /'\/\*\/sdk\/default\/hms\/\*'/);
    assert.doesNotMatch(installer, /sdk\/default\/hms\/previewer\/\*/);
    assert.doesNotMatch(installer, /sdk\/default\/openharmony\/previewer\/\*/);
    assert.match(installer, /command-line-tools/);
    assert.match(installer, /checksum mismatch/);
    assert.match(installer, /sdk', 'default', 'openharmony', 'toolchains', 'hdc'/);
    assert.match(installer, /fs\.rmSync\(unpackDirectory, \{ recursive: true, force: true \}\);/);
});

test('HarmonyOS CI toolchain installer unpacks SDK, strips emulator and is idempotent', (t) => {
    const workspace = temporaryDirectory(t);
    const toolsRoot = path.join(workspace, 'output', 'clt', 'command-line-tools');
    const archive = path.join(workspace, 'commandline-tools-linux-x64-26.0.1.450.zip');
    const staging = path.join(workspace, 'synthetic');
    const write = (relative, contents = '') => {
        const file = path.join(staging, 'command-line-tools', relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, contents);
    };
    write('bin/hvigorw', '#!/bin/sh\n');
    write('bin/ohpm', '#!/bin/sh\n');
    write('tool/node/bin/node', '#!/bin/sh\n');
    write('tool/jre/bin/java', '#!/bin/sh\n');
    write('sdk/default/openharmony/toolchains/hdc', '#!/bin/sh\n');
    write('sdk/default/sdk-pkg.json', '{"apiVersion":"26"}\n');
    write('sdk/default/hms/toolchains/uni-package.json', '{"apiVersion":"26"}\n');
    write('sdk/default/hms/ets/uni-package.json', '{"apiVersion":"26"}\n');
    write('sdk/default/hms/native/uni-package.json', '{"apiVersion":"26"}\n');
    write('sdk/default/hms/js/uni-package.json', '{"apiVersion":"26"}\n');
    write('sdk/default/hms/previewer/uni-package.json', '{"apiVersion":"26"}\n');
    write('sdk/default/openharmony/js/oh-uni-package.json', '{"apiVersion":"26"}\n');
    write('sdk/default/openharmony/previewer/oh-uni-package.json', '{"apiVersion":"26"}\n');
    write('emulator/Emulator', 'excluded\n');
    write('bin/emulator-helper-does-not-exist', 'kept\n');
    fs.mkdirSync(staging, { recursive: true });
    const zipped = spawnSync('zip', ['-qr', archive, 'command-line-tools'], {
        cwd: staging,
        encoding: 'utf8',
    });
    assert.equal(zipped.status, 0, zipped.stderr);

    const digest = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    const env = {
        ...process.env,
        RHINE_HARMONY_ROOT: toolsRoot,
        RHINE_OHOS_COMMAND_LINE_TOOLS_ARCHIVE: archive,
        RHINE_OHOS_COMMAND_LINE_TOOLS_SHA256: digest,
    };
    const installer = path.join(root, 'scripts', 'install-ohos-ci-toolchain.cjs');

    const install = spawnSync(process.execPath, [installer], {
        env,
        encoding: 'utf8',
    });
    assert.equal(install.status, 0, install.stderr || install.stdout);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'bin', 'hvigorw')), true);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'emulator')), false);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'sdk', 'default', 'hms', 'ets')), true);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'sdk', 'default', 'hms', 'native')), true);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'sdk', 'default', 'hms', 'toolchains')), true);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'sdk', 'default', 'hms', 'js')), true);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'sdk', 'default', 'hms', 'previewer')), true);
    assert.equal(fs.existsSync(path.join(toolsRoot, 'sdk', 'default', 'openharmony', 'previewer')), true);
    const toolchainPackage = JSON.parse(fs.readFileSync(path.join(toolsRoot, 'package.json'), 'utf8'));
    assert.equal(toolchainPackage.type, 'commonjs');
    assert.equal(fs.existsSync(path.join(workspace, 'output', 'clt', '.ohos-clt-unpack')), false);
    assert.match(
        fs.readFileSync(path.join(toolsRoot, '.rhine-toolchain-version'), 'utf8'),
        new RegExp(`sha256=${digest}`),
    );

    const cachedEnv = {
        ...env,
        RHINE_OHOS_COMMAND_LINE_TOOLS_ARCHIVE: path.join(workspace, 'missing.zip'),
    };
    const cached = spawnSync(process.execPath, [installer], {
        env: cachedEnv,
        encoding: 'utf8',
    });
    assert.equal(cached.status, 0, cached.stderr || cached.stdout);
    assert.equal(cached.stderr, '');
});

test('OHOS Node builder normalizes matrix architecture names', () => {
    assert.equal(nodeOhos.normalizeArch('arm64'), 'arm64-v8a');
    assert.equal(nodeOhos.normalizeArch('arm64-v8a'), 'arm64-v8a');
    assert.equal(nodeOhos.normalizeArch('x64'), 'x86_64');
    assert.equal(nodeOhos.normalizeArch('x86_64'), 'x86_64');
    assert.throws(() => nodeOhos.normalizeArch('riscv64'), /Unsupported OHOS Node arch/);
    assert.deepEqual(nodeOhos.resolveRequestedArches(), ['arm64-v8a']);
    assert.deepEqual(nodeOhos.resolveRequestedArches('x64'), ['x86_64']);
    assert.deepEqual(nodeOhos.resolveRequestedArches('all'), ['x86_64', 'arm64-v8a']);
});

test('HarmonyOS CI toolchain installer rejects a checksum mismatch', (t) => {
    const workspace = temporaryDirectory(t);
    const archive = path.join(workspace, 'commandline-tools.zip');
    fs.writeFileSync(archive, 'not the pinned HarmonyOS archive\n');
    const installer = path.join(root, 'scripts', 'install-ohos-ci-toolchain.cjs');
    const result = spawnSync(process.execPath, [installer], {
        env: {
            ...process.env,
            RHINE_HARMONY_ROOT: path.join(workspace, 'command-line-tools'),
            RHINE_OHOS_COMMAND_LINE_TOOLS_ARCHIVE: archive,
            RHINE_OHOS_COMMAND_LINE_TOOLS_SHA256: '0'.repeat(64),
        },
        encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /checksum mismatch/);
});

test('HarmonyOS CI toolchain installer hashes multi-gigabyte archives with streaming I/O', () => {
    const installer = fs.readFileSync(path.join(root, 'scripts', 'install-ohos-ci-toolchain.cjs'), 'utf8');
    assert.match(installer, /fs\.openSync\(file, 'r'\)/);
    assert.match(installer, /fs\.readSync\(descriptor, buffer/);
    assert.match(installer, /Buffer\.allocUnsafe\(1024 \* 1024\)/);
    assert.doesNotMatch(installer, /hash\.update\(fs\.readFileSync\(file\)\)/);
});

test('HarmonyOS CI toolchain isolates CommonJS Hvigor from repository ESM package type', () => {
    const installer = fs.readFileSync(path.join(root, 'scripts', 'install-ohos-ci-toolchain.cjs'), 'utf8');
    assert.match(installer, /function ensureToolchainPackageBoundary\(toolsRoot\)/);
    assert.match(installer, /ensureToolchainPackageBoundary\(toolsRoot\);/);
    assert.match(installer, /"private": true,\\n    "type": "commonjs"/);
    const buildSource = fs.readFileSync(path.join(root, 'scripts', 'build-flutter-ohos.cjs'), 'utf8');
    assert.match(
        buildSource,
        /const relativeToolchain = harmonyRoot \? path\.relative\(root, harmonyRoot\) : '';/,
    );
    assert.match(buildSource, /path\.join\(harmonyRoot, 'package\.json'\)/);
});
