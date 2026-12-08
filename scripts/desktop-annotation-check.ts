// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off
// Drives a packaged SciOn window through picking a passage on a web page: a fresh home, a subject,
// the built-in browser on a fixed page, the pick, the draft's chip and its details. With --send it
// also sends the pick to the default agent, then quits, reopens in Chinese and reads the sent pick
// back. The built-in browser exists only in the desktop app, so the web scenarios cannot cover it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

const PAGE_TITLE = "Drift recalibration notes";
const SENTENCE = "Signal drift fell by 37 percent after weekly recalibration.";
const OTHER_SENTENCE = "每周重新校准后，对照组的漂移没有变化。";
// A chip shows its comment as the label up to 48 characters, so both stay under that.
const QUESTION = "Quote this passage and give its page address.";
const STEP_TIMEOUT_MS = 60_000;
const TURN_TIMEOUT_MS = 300_000;

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    "artifacts-dir": { type: "string" },
    // Sending starts one short turn of the agent the composer selects, on the user's own account.
    send: { type: "boolean", default: false },
    // On Windows the window runs on a desktop of its own unless this asks to watch it.
    show: { type: "boolean", default: false },
  },
});
if (!values.executable)
  throw new Error(
    "Usage: desktop-annotation-check.ts --executable <SciOn.exe> [--send] [--show] [--artifacts-dir <dir>]",
  );
const executable = NodePath.resolve(values.executable);
const artifactsDir = NodePath.resolve(values["artifacts-dir"] ?? "desktop-annotation-check");
NodeFS.mkdirSync(artifactsDir, { recursive: true });

// Everything the app writes stays in here; the user's own SciOn data and login are not touched.
const profile = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scion-annotation-"));
const home = NodePath.join(profile, "home");
const settingsFile = NodePath.join(home, "userdata/client-settings.json");
NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
// A fresh home's first launch installs the app's command and adds a folder to the user's PATH.
// This marker says that launch already happened, so a check never edits the user's environment.
NodeFS.writeFileSync(NodePath.join(home, "userdata/cli-command-first-launch"), "");

const site = NodeHttp.createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${PAGE_TITLE}</title>
<style>body{font:16px/1.5 Georgia,serif;margin:40px;max-width:560px}</style></head>
<body><h1>Weekly recalibration</h1>
<p id="finding">${SENTENCE}</p>
<p id="control">${OTHER_SENTENCE}</p>
</body></html>`);
});
await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
const address = site.address();
if (address === null || typeof address === "string") throw new Error("The test page has no port.");
const pageUrl = `http://127.0.0.1:${address.port}/notes.html`;

const INHERITED = /^(T3CODE_|SCION_|CLAUDE|MCP_|CODEX_|ELECTRON_)/;

interface Desk {
  /** Ends when the app does. */
  readonly process: NodeChildProcess.ChildProcess;
  /** The app's own process id, once known. */
  readonly pid: () => number | undefined;
  readonly browser: Browser;
  readonly context: BrowserContext;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const bound = probe.address();
      probe.close(() =>
        bound !== null && typeof bound !== "string"
          ? resolve(bound.port)
          : reject(new Error("No free port.")),
      );
    });
  });

/**
 * Starts the app and attaches to its window through Chromium's DevTools port, as
 * smoke-desktop-app.ts does. On Windows the app runs on a desktop of its own: a window on the
 * user's desktop takes their keyboard, and their next key or click would land in the check.
 */
async function launch(): Promise<Desk> {
  const port = await freePort();
  const options = {
    cwd: profile,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !INHERITED.test(key))),
      SCION_HOME: home,
      // The window's own profile; the Windows user folder stays real so agents stay signed in.
      APPDATA: NodePath.join(profile, "appdata"),
      LOCALAPPDATA: NodePath.join(profile, "localappdata"),
      XDG_CONFIG_HOME: NodePath.join(profile, ".config"),
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_DISABLE_AUTO_UPDATE: "true",
    },
  };
  let pid: number | undefined;
  let app: NodeChildProcess.ChildProcess;
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node tooling has no Effect runtime.
  if (process.platform === "win32" && !values.show) {
    app = NodeChildProcess.spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        NodePath.join(import.meta.dirname, "lib/hidden-desktop.ps1"),
        "-Desktop",
        `scion-check-${process.pid}`,
        "-CommandLine",
        `"${executable}" --remote-debugging-port=${port}`,
        "-Cwd",
        profile,
      ],
      { ...options, stdio: ["ignore", "pipe", "inherit"] },
    );
    app.stdout?.on("data", (chunk: Buffer) => {
      const started = /pid (\d+)/.exec(chunk.toString());
      if (started?.[1]) pid = Number(started[1]);
    });
  } else {
    app = NodeChildProcess.spawn(executable, [`--remote-debugging-port=${port}`], {
      ...options,
      stdio: "ignore",
    });
    pid = app.pid;
  }
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
    if (app.exitCode !== null) throw new Error(`The app exited (code ${app.exitCode}) at once.`);
    const browser = await chromium
      .connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 2_000 })
      .catch(() => undefined);
    const context = browser?.contexts()[0];
    if (browser && context) return { process: app, pid: () => pid, browser, context };
    await browser?.close().catch(() => {});
    await NodeTimersPromises.setTimeout(500);
  }
  throw new Error(`DevTools did not open within ${STEP_TIMEOUT_MS}ms.`);
}

/** Asks the app to quit as its user would, so it saves what it has; kills it only if it stays. */
async function quit(desk: Desk) {
  const exited = new Promise((resolve) =>
    desk.process.exitCode === null ? desk.process.once("exit", resolve) : resolve(undefined),
  );
  const session = await desk.browser.newBrowserCDPSession().catch(() => undefined);
  // The answer never comes: the app closes the connection as it quits.
  void session?.send("Browser.close").catch(() => {});
  await Promise.race([exited, NodeTimersPromises.setTimeout(10_000, undefined, { ref: false })]);
  await desk.browser.close().catch(() => {});
  const pid = desk.pid();
  if (desk.process.exitCode !== null || pid === undefined) return;
  try {
    process.kill(pid);
  } catch {
    // It quit between the look and the kill.
  }
  await Promise.race([exited, NodeTimersPromises.setTimeout(5_000, undefined, { ref: false })]);
}

/** The page of the built-in browser showing `url`, once it has opened. */
async function guestAt(desk: Desk, url: string): Promise<Page> {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 250) {
    const found = desk.context.pages().find((page) => !page.isClosed() && page.url() === url);
    if (found) return found;
    await NodeTimersPromises.setTimeout(250);
  }
  throw new Error(`The built-in browser did not open ${url}.`);
}

/**
 * The main window, once its sidebar is up. A fresh home opens straight on it: nothing here gets
 * past a setup page, so one showing up fails the check.
 */
async function mainWindow(desk: Desk): Promise<Page> {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
    for (const page of desk.context.pages()) {
      if (page.isClosed() || !page.url().startsWith("t3code://app/")) continue;
      try {
        if (await page.getByRole("button", { name: /^(Add subject|添加课题)$/ }).count())
          return page;
      } catch {
        // The window closed between the listing and the look.
      }
    }
    await NodeTimersPromises.setTimeout(500);
  }
  throw new Error("The main window did not open.");
}

const UPSTREAM = "T3 Code";
const ATTRIBUTION = "SciOn is an unofficial derivative of T3 Code.";
/** Rows about T3's own services, which SciOn's About page leaves out. */
const UPSTREAM_ROWS = ["Mobile app", "Welcome page", "Privacy policy", "t3 command"];

/**
 * Reads the first screen and the About page for the name of the app SciOn is built on. Only the
 * line saying so may carry it.
 */
async function readBrand(main: Page) {
  const title = await main.title();
  const home = await main.locator("body").innerText();
  expect(title.includes("SciOn") && !title.includes(UPSTREAM), `The window is titled "${title}".`);
  expect(!home.includes(UPSTREAM), `The first screen names ${UPSTREAM}: ${home}`);
  // The desktop window keeps its route in the address's hash.
  await main.evaluate(() => {
    window.location.hash = "#/settings/about";
  });
  await main.getByText(ATTRIBUTION).waitFor({ timeout: STEP_TIMEOUT_MS });
  const about = await main.locator("body").innerText();
  await main.screenshot({ path: NodePath.join(artifactsDir, "about.png") });
  expect(
    about.split(UPSTREAM).length === 2,
    `The About page names ${UPSTREAM} outside the line that credits it: ${about}`,
  );
  for (const row of UPSTREAM_ROWS)
    expect(!about.includes(row), `The About page still has the "${row}" row.`);
  return { title, about };
}

/** Settings pages for writing code, or for reaching this computer from another one. */
const UNLISTED_PAGES = [
  "/settings/diffs",
  "/settings/projects",
  "/settings/source-control",
  "/settings/worktrees",
  "/settings/devices",
  "/settings/connections",
  "/settings/access",
];

/** Reads the list of settings pages beside the open one, then returns to the workbench. */
async function readSettingsList(main: Page) {
  const pages = await main
    .locator("[data-settings-section]")
    .evaluateAll((items) =>
      items.map((item) => [item.getAttribute("data-settings-section"), item.textContent] as const),
    );
  expect(pages.length > 0, "Settings lists no page.");
  for (const [path, label] of pages)
    expect(!UNLISTED_PAGES.includes(path ?? ""), `Settings lists the "${label}" page.`);
  await main.evaluate(() => window.history.back());
  await main.getByRole("button", { name: "Add subject", exact: true }).first().waitFor();
  return pages.map(([, label]) => label);
}

/**
 * Reads the Research settings page in Chinese: its rows, and the folders it shows, which must lie
 * in the check's own home. Then returns to the conversation.
 */
async function readResearchSettings(main: Page) {
  await main.evaluate(() => {
    window.location.hash = "#/settings/research";
  });
  await main.getByText("论文库", { exact: true }).waitFor({ timeout: STEP_TIMEOUT_MS });
  const nav = await main.locator('[data-settings-section="/settings/research"]').innerText();
  expect(nav.trim() === "科研", `The settings list names the Research page "${nav}".`);
  const page = await main.locator("body").innerText();
  for (const row of ["新课题文件夹", "论文库", "对话与记忆", "科研输出语言", "跟随界面语言"])
    expect(page.includes(row), `The Research page lacks "${row}".`);
  const folders = await main.locator("[data-research-folder]").allInnerTexts();
  expect(folders.length === 3, `The Research page shows ${folders.length} folders.`);
  for (const folder of folders)
    expect(
      NodePath.resolve(folder).startsWith(NodePath.resolve(home)),
      `The Research page shows ${folder}, outside the check's home ${home}.`,
    );
  await main.screenshot({ path: NodePath.join(artifactsDir, "research-settings-zh.png") });
  await main.evaluate(() => window.history.back());
  await main.getByRole("button", { name: CHINESE.togglePanel }).waitFor();
  return { nav, folders };
}

/** The address of a conversation that has been saved, as against a draft's or a settings page's. */
const SAVED_CONVERSATION = /#\/(?!draft\/|settings\/)[^/]+\/[^/]+/;

/**
 * Opens a subject's main conversation from the sidebar. Just after launch the window is still
 * settling on its first view and drops an open that this overtakes, so the row is pressed again
 * until the address is a saved conversation's.
 */
async function openSubject(main: Page, name: RegExp) {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 2_000) {
    await main.getByRole("button", { name }).first().click();
    try {
      await main.waitForURL(SAVED_CONVERSATION, { timeout: 2_000 });
      return;
    } catch {
      // Still on the view the window opened with.
    }
  }
  throw new Error(`The subject's main conversation did not open; the window is at ${main.url()}.`);
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

interface Words {
  readonly togglePanel: RegExp;
  readonly browser: RegExp;
  readonly addressBar: string;
  readonly annotate: string;
  readonly chip: (label: string) => RegExp;
  readonly oneElement: string;
  /** What the overlay drawn on the page says: its tools, its comment box, its button. */
  readonly overlay: ReadonlyArray<string>;
  /** The sidebar's button for another conversation in the open subject. */
  readonly newConversation: string;
  /** How a conversation not yet started asks what to do. */
  readonly heading: RegExp;
}
const ENGLISH: Words = {
  togglePanel: /^Toggle right panel/,
  // The surface's button also reads its shortcut letter, so its name only starts with the word.
  browser: /^Browser/,
  addressBar: "Search or enter URL",
  annotate: "Annotate page",
  chip: (label) => new RegExp(`^Web annotation, ${label}`),
  oneElement: "1 element",
  overlay: ["Select", "Region", "Draw", "Erase", "Ask about this, or add a note…", "Attach"],
  newConversation: "New thread",
  heading: /^What should we work on/,
};
const CHINESE: Words = {
  togglePanel: /^切换右侧面板/,
  browser: /^浏览器/,
  addressBar: "搜索或输入 URL",
  annotate: "标注网页",
  // The draft joins kind and label with an ASCII comma, a sent message with the catalog's.
  chip: (label) => new RegExp(`^网页标注(，|, )${label}`),
  oneElement: "1 个元素",
  overlay: ["选取", "框选", "绘制", "擦除", "就这段内容提问，或写点备注…", "加入"],
  newConversation: "新建会话",
  heading: /做些什么？/,
};
/** The overlay's button for restyling the picked element, a tool for changing a page's code. */
const RESTYLE = "Expand annotation editor";

/** Opens the fixed page in the built-in browser and returns the page inside it. */
async function openPage(desk: Desk, main: Page, words: Words): Promise<Page> {
  const bar = main.getByRole("textbox", { name: words.addressBar });
  if ((await bar.count()) === 0) {
    // The panel opens on the browser it held before, or on the list of surfaces to add.
    const surface = main.getByRole("button", { name: words.browser });
    await main.getByRole("button", { name: words.togglePanel }).click();
    await bar.or(surface).first().waitFor({ timeout: STEP_TIMEOUT_MS });
    if ((await bar.count()) === 0) await surface.first().click();
  }
  await bar.fill(pageUrl);
  await bar.press("Enter");
  const guest = await guestAt(desk, pageUrl);
  await guest.locator("#finding").waitFor({ timeout: STEP_TIMEOUT_MS });
  return guest;
}

interface DomNode {
  readonly nodeType: number;
  readonly nodeValue: string;
  readonly attributes?: ReadonlyArray<string>;
  readonly children?: ReadonlyArray<DomNode>;
  readonly shadowRoots?: ReadonlyArray<DomNode>;
  readonly shadowRootType?: string;
}

/**
 * Every word the overlay shows or names a control by. Its shadow root is closed to the page and to
 * locators, so the tree is read through DevTools, which sees inside.
 */
async function overlayWords(guest: Page): Promise<ReadonlyArray<string>> {
  const session = await guest.context().newCDPSession(guest);
  try {
    const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
    const words: string[] = [];
    const visit = (node: DomNode, inOverlay: boolean) => {
      const within = inOverlay || node.shadowRootType === "closed";
      if (within) {
        if (node.nodeType === 3 && node.nodeValue.trim() !== "") words.push(node.nodeValue.trim());
        const attributes = node.attributes ?? [];
        for (let index = 0; index + 1 < attributes.length; index += 2) {
          const value = attributes[index + 1];
          if (value && ["placeholder", "title", "aria-label"].includes(attributes[index] ?? ""))
            words.push(value);
        }
      }
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])])
        visit(child, within);
    };
    visit(root, false);
    return words;
  } finally {
    await session.detach().catch(() => {});
  }
}

/**
 * Opens a new conversation in the open subject, reads how it asks what to do, and goes back. The
 * heading names the subject, and once named what to "build" there.
 */
async function readHeading(main: Page, words: Words) {
  await main.getByRole("button", { name: words.newConversation, exact: true }).click();
  const heading = main.getByRole("heading", { level: 1 }).first();
  await heading.waitFor({ timeout: STEP_TIMEOUT_MS });
  const text = (await heading.innerText()).replace(/\s+/g, " ").trim();
  expect(words.heading.test(text), `A new conversation's heading reads "${text}".`);
  await main.evaluate(() => window.history.back());
  await main.waitForURL(SAVED_CONVERSATION, { timeout: STEP_TIMEOUT_MS });
  await main.getByRole("button", { name: words.togglePanel }).waitFor();
  return text;
}

/**
 * Picks the element `selector` on the page and adds it to the draft with `comment`. The overlay is
 * the app's own, drawn in a closed shadow root, so it is driven the way a user drives it: one
 * click on the element, the comment typed into the box that takes focus, Enter to attach. Returns
 * the overlay's words as they stood with the comment box open; `shot` names a picture of it.
 */
async function pick(
  main: Page,
  guest: Page,
  words: Words,
  selector: string,
  comment: string,
  shot: string,
) {
  await main.getByRole("button", { name: words.annotate, exact: true }).click();
  const box = await guest.locator(selector).boundingBox();
  expect(box, `${selector} is not on the page.`);
  // The overlay takes a moment to cover the page; a click before that would reach the page itself.
  await NodeTimersPromises.setTimeout(1_000);
  await guest.mouse.move(box.x + 30, box.y + box.height / 2);
  await guest.mouse.click(box.x + 30, box.y + box.height / 2);
  await NodeTimersPromises.setTimeout(800);
  const overlay = await overlayWords(guest);
  await guest.screenshot({ path: NodePath.join(artifactsDir, shot) });
  for (const word of words.overlay)
    expect(overlay.includes(word), `The overlay does not say "${word}": ${overlay.join(" | ")}`);
  expect(!overlay.includes(RESTYLE), "The overlay offers to restyle the picked element.");
  await guest.keyboard.type(comment);
  await guest.keyboard.press("Enter");
  await main
    .getByRole("button", { name: words.chip(comment) })
    .first()
    .waitFor({
      timeout: STEP_TIMEOUT_MS,
    });
  return overlay;
}

/** The text of the details a chip opens, with whether they show the picked element's picture. */
async function chipDetails(main: Page, words: Words, label: string, last = false) {
  const chips = main.getByRole("button", { name: words.chip(label) });
  await (last ? chips.last() : chips.first()).click();
  const dialog = main.getByRole("dialog").last();
  await dialog.waitFor({ timeout: STEP_TIMEOUT_MS });
  const details = {
    text: await dialog.innerText(),
    picture: (await dialog.getByRole("img").count()) > 0,
  };
  await main.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: STEP_TIMEOUT_MS });
  return details;
}

/**
 * The agent's last message once its turn is over: nothing is left to stop and the text has stopped
 * changing. A short answer shows no "Worked for" line, so that line cannot mark the end.
 */
async function finishedAnswer(main: Page) {
  const answer = main.locator('[data-message-role="assistant"]').last();
  await answer.waitFor({ timeout: TURN_TIMEOUT_MS });
  const running = main.getByRole("button", { name: /^(Stop generation|Stopping)$/ });
  let seen = "";
  for (let waited = 0; waited < TURN_TIMEOUT_MS; waited += 1_000) {
    const text = await answer.innerText();
    if (text !== "" && text === seen && (await running.count()) === 0) {
      // An agent may write the address out, or make it the target of a link named after the page.
      const targets = await answer
        .locator("a")
        .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
      return { text, targets };
    }
    seen = text;
    await NodeTimersPromises.setTimeout(1_000);
  }
  throw new Error("The agent's turn did not end.");
}

const record: Record<string, unknown> = { executable, pageUrl, send: values.send };
let step = "launching the app";
let desk: Desk | undefined;
let main: Page | undefined;
try {
  desk = await launch();
  step = "opening a fresh home on the workbench";
  main = await mainWindow(desk);

  step = "reading the window for the name of the app SciOn is built on";
  record.brand = await readBrand(main);
  step = "reading the list of settings pages";
  record.settingsPages = await readSettingsList(main);

  step = "creating a subject";
  // With no subject yet the empty home offers the same button; the sidebar's comes first.
  await main.getByRole("button", { name: "Add subject", exact: true }).first().click();
  await main.getByText("New subject", { exact: true }).click();
  await main.getByPlaceholder("Subject name").fill("Drift study");
  await main.getByRole("button", { name: /^Create \(/ }).click();
  await main.getByRole("button", { name: ENGLISH.togglePanel }).waitFor();

  step = "reading how a new conversation asks what to do";
  record.heading = await readHeading(main, ENGLISH);

  step = "opening the page in the built-in browser";
  let guest = await openPage(desk, main, ENGLISH);

  step = "picking the sentence and adding it to the draft";
  record.overlay = await pick(main, guest, ENGLISH, "#finding", QUESTION, "overlay.png");
  await main.screenshot({ path: NodePath.join(artifactsDir, "draft.png") });
  step = "reading the draft's details";
  const draft = await chipDetails(main, ENGLISH, QUESTION);
  record.draft = draft;
  for (const part of [PAGE_TITLE, pageUrl, QUESTION, ENGLISH.oneElement])
    expect(draft.text.includes(part), `The draft's details lack "${part}": ${draft.text}`);
  expect(draft.picture, "The draft's details lack the picture of the picked element.");

  if (values.send) {
    step = "sending the pick to the agent";
    record.model = await main
      .getByRole("button", { name: /Standard|Fast|Medium|High|Low/ })
      .first()
      .getAttribute("aria-label");
    await main.getByRole("button", { name: "Submit message" }).click();
    const answer = await finishedAnswer(main);
    record.answer = answer;
    await main.screenshot({ path: NodePath.join(artifactsDir, "sent.png") });
    expect(
      answer.text.includes(SENTENCE),
      `The agent's answer does not quote the picked sentence: ${answer.text}`,
    );
    expect(
      answer.text.includes(pageUrl) || answer.targets.includes(pageUrl),
      `The agent's answer does not give the page address: ${answer.text}`,
    );

    step = "reading the sent pick";
    const sent = await chipDetails(main, ENGLISH, QUESTION);
    record.sent = sent;
    for (const part of [PAGE_TITLE, pageUrl, SENTENCE])
      expect(sent.text.includes(part), `The sent pick's details lack "${part}": ${sent.text}`);
  }

  step = "quitting and reopening in Chinese";
  await quit(desk);
  desk = undefined;
  // The window writes this file on the first changed setting, so a fresh home may not have it yet.
  const settings = NodeFS.existsSync(settingsFile)
    ? JSON.parse(NodeFS.readFileSync(settingsFile, "utf8"))
    : {};
  NodeFS.writeFileSync(settingsFile, JSON.stringify({ ...settings, language: "zh" }));
  desk = await launch();
  main = await mainWindow(desk);
  await openSubject(main, /^Drift study/);
  await main.getByRole("button", { name: CHINESE.togglePanel }).waitFor();
  const chineseWindow = await main.locator("body").innerText();
  expect(!chineseWindow.includes(UPSTREAM), `The Chinese window names ${UPSTREAM}.`);
  // 项目 is T3's word for what SciOn calls a subject, 课题.
  expect(!chineseWindow.includes("项目"), `The Chinese window says 项目: ${chineseWindow}`);
  step = "reading how a new conversation asks what to do in Chinese";
  record.chineseHeading = await readHeading(main, CHINESE);
  step = "reading the Research settings page in Chinese";
  record.researchSettings = await readResearchSettings(main);

  if (values.send) {
    step = "reading the sent pick after reopening";
    const reopened = await chipDetails(main, CHINESE, QUESTION);
    record.reopened = reopened;
    for (const part of [PAGE_TITLE, pageUrl, SENTENCE])
      expect(
        reopened.text.includes(part),
        `After reopening, the sent pick's details lack "${part}": ${reopened.text}`,
      );
    expect(reopened.picture, "After reopening, the sent pick lost its picture.");
    expect(
      (await main.locator('[data-message-role="assistant"]').last().innerText()).includes(SENTENCE),
      "After reopening, the agent's answer is gone.",
    );
  }

  step = "picking a Chinese sentence in the Chinese interface";
  guest = await openPage(desk, main, CHINESE);
  const comment = "这句话和上一句矛盾吗";
  record.chineseOverlay = await pick(main, guest, CHINESE, "#control", comment, "overlay-zh.png");
  await main.screenshot({ path: NodePath.join(artifactsDir, "draft-zh.png") });
  const chinese = await chipDetails(main, CHINESE, comment, true);
  record.chinese = chinese;
  for (const part of [PAGE_TITLE, pageUrl, comment, CHINESE.oneElement])
    expect(chinese.text.includes(part), `The Chinese draft's details lack "${part}".`);

  console.log(
    values.send
      ? "Desktop annotation check passed: picked, sent, answered with the sentence and its page, and read back after reopening."
      : "Desktop annotation check passed up to the draft; --send also checks what the agent receives and reopening.",
  );
} catch (error) {
  console.error(`Desktop annotation check failed while ${step}.`);
  console.error(error instanceof Error ? error.message : error);
  // A window closed from outside (its close button, a stray key) makes the app quit on its own.
  const quitByItself = desk !== undefined && desk.process.exitCode !== null;
  if (quitByItself) console.error("The app had quit by then; nothing in the check asks it to.");
  record.failed = {
    step,
    quitByItself,
    error: error instanceof Error ? error.message : String(error),
  };
  await main?.screenshot({ path: NodePath.join(artifactsDir, "failed.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (desk) await quit(desk);
  site.close();
  NodeFS.writeFileSync(NodePath.join(artifactsDir, "result.json"), JSON.stringify(record, null, 2));
  const logs = NodePath.join(home, "userdata/logs");
  if (process.exitCode && NodeFS.existsSync(logs))
    NodeFS.cpSync(logs, NodePath.join(artifactsDir, "logs"), { recursive: true });
  NodeFS.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
