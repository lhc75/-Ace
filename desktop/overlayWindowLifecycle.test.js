const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const mainFile = path.join(__dirname, 'main.js');
const mainSource = readFileSync(mainFile, 'utf8');

function mockWindow(visible, bounds) {
  const calls = [];
  const messages = [];
  return {
    _overlayReady: true,
    calls,
    messages,
    webContents: { send: (channel, payload) => messages.push({ channel, payload: { ...payload } }) },
    isDestroyed: () => false,
    isVisible: () => visible,
    getBounds: () => bounds,
    setBounds: (nextBounds) => { bounds = { ...bounds, ...nextBounds }; },
    show() { calls.push('show'); visible = true; },
    showInactive() { calls.push('showInactive'); visible = true; },
    hide() { calls.push('hide'); visible = false; },
    focus() { calls.push('focus'); },
    setFocusable() {},
    setMinimumSize() {},
  };
}

function fixture(platform, { mainVisible = true, mainFocused = mainVisible } = {}) {
  const handlers = new Map();
  const display = { workArea: { x: 0, y: 32, width: 1280, height: 720 } };
  const main = mockWindow(mainVisible);
  main.isFocused = () => mainFocused && main.isVisible();
  const overlay = mockWindow(false, { x: 270, y: 130, width: 480, height: 320 });
  const workspacePolicies = [];
  const electron = {
    app: {
      commandLine: { appendSwitch() {}, hasSwitch: () => false },
      getPath: () => __dirname,
      getVersion: () => '0.0.0',
      setPath() {},
      on() {},
      whenReady: () => new Promise(() => {}),
    },
    screen: { getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), on() {} },
  };
  const setup = `
    mainWindow = testMain;
    createOverlayWindow = () => { overlayWindow = testOverlay; };
    loadOverlayWindowState = () => ({ positions: {} });
    applyOverlayMousePassthrough = () => {};
    globalThis.toggle = () => {
      overlayToggleBlockedUntil = 0;
      shortcutCallbacks.toggleInterviewOverlay();
    };
    globalThis.finishLoading = () => {
      overlayWindow._overlayReady = true;
      if (consumePendingOverlayShow(overlayWindow, lastOverlayState.visible)) showOverlayWindow();
    };
  `;
  const context = {
    __dirname,
    console,
    process: { ...process, platform, env: {}, on() {} },
    testMain: main,
    testOverlay: overlay,
    setTimeout() {},
    require(id) {
      switch (id) {
        case 'electron': return electron;
        case './updater': return {};
        case './userDataMigration': return {
          resolveUserDataDir: () => __dirname,
          migrateLegacyUserData: () => ({ errors: [] }),
        };
        case './startupSafety': return {
          resolveStartupSafetyLevel: () => ({ level: 0 }),
          shouldDisableHardwareAcceleration: () => false,
        };
        case './appLogger': return { initFileLogger: () => ({ logStartupContext() {} }) };
        case './captureProtection': return { protectWindowFromCapture() {}, setWindowCaptureProtection() {} };
        case './windowOptions': return {
          ...require('./windowOptions'),
          applyOverlayWorkspacePolicy: (_window, policy) => workspacePolicies.push(policy.preserveAppFocus),
          keepWindowInFront() {},
        };
        default: return require(id);
      }
    },
  };
  runInNewContext(mainSource + setup, context, { filename: mainFile });
  return {
    main,
    overlay,
    workspacePolicies,
    toggle: context.toggle,
    finishLoading: context.finishLoading,
    sync: (payload) => handlers.get('sync-overlay-window')({}, payload),
    syncStealth: (payload) => handlers.get('sync-stealth-mode')({}, payload),
    state: () => handlers.get('get-overlay-state')(),
  };
}

test('macOS preserves Ace focus and keeps the normal Space policy when another app is focused', () => {
  for (const mainFocused of [true, false]) {
    const { toggle, workspacePolicies } = fixture('darwin', { mainFocused });
    toggle();
    assert.deepEqual(workspacePolicies, [mainFocused]);
  }
});

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: appearance updates preserve visible window and main page`, () => {
    const { main, overlay, toggle, sync, state } = fixture(platform);
    sync({ initialize: true, enabled: false, mode: 'prompt' });
    toggle();
    const originalBounds = overlay.getBounds();
    const lastMainMessage = main.messages.length;

    const edits = { opacity: 0.24, fontSize: 21, fontColor: '#abcd78', promptMaxWidth: 600, maxLines: 5 };
    for (const [key, value] of Object.entries(edits)) sync({ [key]: value });
    assert.equal(main.isVisible(), true);
    assert.deepEqual(main.calls, []);
    assert.deepEqual(overlay.calls, ['showInactive']);
    assert.deepEqual(overlay.getBounds(), originalBounds);
    assert.equal(main.messages.length, lastMainMessage);
    for (const [key, value] of Object.entries(edits)) assert.equal(state()[key], value);
    assert.equal(overlay.messages.at(-1).payload.visible, true);

    toggle();
    sync({ fontSize: 26 });
    assert.deepEqual(overlay.calls, ['showInactive', 'hide']);
    assert.equal(state().visible, false);
    assert.equal(state().enabled, true);
    assert.equal(main.isVisible(), true);
  });

  test(`${platform}: early shortcut survives initial settings and can cancel a pending show`, () => {
    const { main, overlay, toggle, finishLoading, sync, state } = fixture(platform);
    overlay._overlayReady = false;
    toggle();
    sync({ initialize: true, enabled: false, mode: 'prompt', opacity: 0.36 });
    assert.equal(state().enabled, true);
    assert.equal(state().visible, true);
    assert.deepEqual(main.messages.filter((item) => item.channel === 'overlay-state').at(-1).payload,
      { enabled: true, visible: true });
    toggle();
    finishLoading();
    assert.deepEqual(overlay.calls, ['hide']);
    assert.equal(state().visible, false);
    assert.equal(main.isVisible(), true);
    assert.deepEqual(main.calls, []);
  });

  for (const [examMode, payload] of [
    ['off', { active: false }],
    ['enabled', { active: false, writtenExamMode: true }],
    ['running', { active: true, writtenExamMode: true }],
  ]) {
    test(`${platform}: shortcut leaves main visibility and focus alone with exam mode ${examMode}`, () => {
      for (const mainVisible of [true, false]) {
        const { main, overlay, toggle, syncStealth } = fixture(platform, { mainVisible });
        syncStealth(payload);

        toggle();
        assert.equal(overlay.isVisible(), true);
        assert.equal(main.isVisible(), mainVisible);
        toggle();
        assert.equal(overlay.isVisible(), false);
        assert.equal(main.isVisible(), mainVisible);
        assert.deepEqual(main.calls, []);
      }
    });
  }

  test(`${platform}: explicit session open and close hide and restore the main window`, () => {
    const { main, overlay, toggle, sync } = fixture(platform);
    sync({ visible: true });
    assert.equal(main.isVisible(), false);
    assert.equal(overlay.isVisible(), true);
    toggle();
    assert.equal(main.isVisible(), false);
    sync({ enabled: false, visible: false });
    assert.equal(main.isVisible(), true);
    assert.equal(overlay.isVisible(), false);
    assert.deepEqual(main.calls, ['hide', 'show', 'focus']);
  });

  test(`${platform}: mode and focus geometry update in place`, () => {
    const { overlay, toggle, sync } = fixture(platform);
    toggle();
    overlay.setBounds({ x: 200, y: 41 });
    sync({ mode: 'prompt', promptMaxWidth: 560 });
    assert.equal(overlay.getBounds().x, 200);
    assert.equal(overlay.getBounds().y, 41);
    assert.equal(overlay.getBounds().width, 560);
    sync({ mode: 'focus' });
    const width = overlay.getBounds().width;
    sync({ focusWidthPct: 70 });
    assert.ok(overlay.getBounds().width < width);
    assert.deepEqual(overlay.calls, ['showInactive']);
  });
}
